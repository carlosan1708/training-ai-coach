const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

// Use the application modules without Vite or an emulator.
require.extensions['.ts'] = (module, filename) => {
  const source = filename.endsWith('/firebase/config.ts') ? 'export const db = null;' : fs.readFileSync(filename, 'utf8');
  module._compile(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, filename);
};

const data = new Map([['tac_demo_mode', '1']]);
const profilePath = ['users', 'synthetic', 'profile', 'data'];
let firestoreProfile;
require.cache[require.resolve('firebase/firestore')] = {
  exports: {
    doc: (_db, ...path) => path,
    async runTransaction(_db, action) {
      let patch;
      const result = await action({
        async get(path) {
          assert.deepEqual(path, profilePath);
          return { data: () => structuredClone(firestoreProfile) };
        },
        update(path, value) {
          assert.deepEqual(path, profilePath);
          patch = value;
        },
      });
      Object.assign(firestoreProfile, patch);
      return result;
    },
  },
};
globalThis.localStorage = {
  getItem: key => data.get(key) ?? null,
  setItem: (key, value) => data.set(key, value),
};
Object.defineProperty(globalThis, 'navigator', {
  configurable: true, value: { locks: { request: async (_name, action) => action() } },
});
const { generateWeeklyReport } = require('../src/demo/ai.ts');
const { getProfile, setProfile } = require('../src/demo/db.ts');
const { getWorkoutPoints, saveTrainingAvatar } = require('../src/firebase/firestore.ts');
const { effectiveAvatarLevel } = require('../src/lib/trainingAvatar.ts');

function seed(count, preference) {
  data.set('tac_demo_db', JSON.stringify({
    profile: { age: 60, training_avatar: preference },
    sessions: [{ id: 'old', date: '2020-01-01', status: 'completed',
      exercises: Array.from({ length: count }, () => ({ sets: [{ done: true }] })) }],
  }));
  data.delete('tac_demo_measurements_v1');
}

test('demo weekly preview preserves the effective points or accepted level', () => {
  for (const [count, preference, expected] of [[0, undefined, 1], [40, undefined, 3], [400, undefined, 10],
    [40, { avatar_id: 'mujer-55-69', level: 7 }, 7], [40, { avatar_id: 'mujer-55-69', level: 7.5 }, 3]]) {
    seed(count, preference);
    const start = generateWeeklyReport().report;
    assert.equal(start.avatar_suggestion.level, expected);

    const reading = (day, source, muscle) => ({
      id: day, measured_at: day, method: 'bia', source_name: source, metrics: [
        { key: 'muscle_mass_kg', unit: 'kg', value: muscle },
        { key: 'body_fat_pct', unit: '%', value: 24 },
      ],
    });
    data.set('tac_demo_measurements_v1', JSON.stringify({
      entries: [reading(start.week_start, 'Scale A', 30), reading(start.week_end, 'Scale B', 32)],
      removed: [], revision: 0, jobs: [], requests: {},
    }));
    assert.equal(generateWeeklyReport().report.avatar_suggestion.level, expected);
  }
  assert.equal(effectiveAvatarLevel(-100), 1);
  assert.equal(effectiveAvatarLevel(Infinity), 1);
});

test('the shared profile and dashboard total includes old history and counts active drafts once', async () => {
  seed(40);
  const db = JSON.parse(data.get('tac_demo_db'));
  const earned = { sets: [{ done: true }] };
  db.sessions.push({ id: 'active', status: 'active', date: '2026-12-03', exercises: [earned] });
  for (let index = 0; index < 105; index++) {
    db.sessions.push({ id: `other-${index}`, status: 'completed', date: '2026-12-02',
      exercises: [{ ...earned, exercise_substitution: { role: 'retained' } }] });
  }
  data.set('tac_demo_db', JSON.stringify(db));
  const points = await getWorkoutPoints('demo-user');
  assert.equal(points, 205);
  assert.equal(effectiveAvatarLevel(points), generateWeeklyReport().report.avatar_suggestion.level);
});

test('a sheet change uses the accepted level and cutoff saved by another tab', async () => {
  seed(40, { avatar_id: 'hombre-55-69', level: 3 });
  await setProfile({ training_avatar: { avatar_id: 'hombre-55-69', level: 6, accepted_through: '2026-12-04' } });
  await Promise.all([setProfile({ name: 'Updated profile' }), saveTrainingAvatar('demo-user', 'mujer-70-mas')]);
  const preference = getProfile().training_avatar;
  assert.equal(getProfile().name, 'Updated profile');
  assert.equal(preference.avatar_id, 'mujer-70-mas');
  assert.equal(preference.level, 6);
  assert.equal(preference.accepted_through, '2026-12-04');
});

test('applying one report invalidates another with the same date and base', async () => {
  seed(40, { avatar_id: 'hombre-55-69', level: 5 });
  const first = generateWeeklyReport().report;
  const second = generateWeeklyReport().report;
  const apply = report => saveTrainingAvatar('demo-user',
    { suggestion: report.avatar_suggestion, weekEnd: report.week_end, base: report.avatar_base });
  assert.equal(first.week_end, second.week_end);
  await assert.rejects(() => apply({ ...first, avatar_base: undefined }));
  assert.deepEqual(getProfile().training_avatar, { avatar_id: 'hombre-55-69', level: 5 });
  await apply(first);
  const saved = getProfile().training_avatar;
  await assert.rejects(() => apply(second));
  assert.deepEqual(getProfile().training_avatar, saved);
  const third = generateWeeklyReport().report;
  await saveTrainingAvatar('demo-user', 'mujer-55-69');
  await saveTrainingAvatar('demo-user', 'hombre-55-69');
  await assert.rejects(() => apply(third));
});

test('Firebase reads current state inside the transaction for both Apply and sheet selection', async () => {
  data.set('tac_demo_mode', '0');
  firestoreProfile = { age: 60, training_avatar: { avatar_id: 'hombre-55-69', level: 3 } };
  try {
    const base = ['hombre-55-69', 3, null, null];
    const weekEnd = '2026-12-04';
    const first = { suggestion: { avatar_id: 'hombre-55-69', level: 4 }, weekEnd, base };
    const second = { suggestion: { avatar_id: 'hombre-55-69', level: 3 }, weekEnd, base };
    await saveTrainingAvatar('synthetic', first);
    const accepted = structuredClone(firestoreProfile);
    await assert.rejects(() => saveTrainingAvatar('synthetic', second));
    assert.deepEqual(firestoreProfile, accepted);
    const selected = await saveTrainingAvatar('synthetic', 'mujer-55-69');
    assert.equal(selected.avatar_id, 'mujer-55-69');
    assert.equal(selected.level, 4);
    assert.equal(selected.accepted_through, weekEnd);
    assert.equal(firestoreProfile.age, 60);
    assert.deepEqual(firestoreProfile.training_avatar, selected);
  } finally {
    data.set('tac_demo_mode', '1');
  }
});
