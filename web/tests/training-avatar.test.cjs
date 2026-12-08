const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

// Use the application modules without Vite or an emulator.
require.extensions['.ts'] = (module, filename) => {
  const source = /[\\/]firebase[\\/]config\.ts$/.test(filename) ? 'export const db = null;' : fs.readFileSync(filename, 'utf8');
  module._compile(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, filename);
};

const data = new Map([['tac_demo_mode', '1']]);
const profilePath = ['users', 'synthetic', 'profile', 'data'];
let firestoreProfile;
let callableRequest;
require.cache[require.resolve('firebase/functions')] = {
  exports: {
    httpsCallable: (_functions, name) => async data => {
      callableRequest = { name, data };
      if (data.reportId !== 'valid-report') throw new Error('Avatar report base changed.');
      const preference = { avatar_id: 'hombre-55-69', level: 4, accepted_through: '2026-12-04',
        applied_report_id: data.reportId };
      firestoreProfile.training_avatar = preference;
      return { data: { preference } };
    },
  },
};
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
const locks = new Map();
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { locks: { request(name, action) {
    const result = (locks.get(name) ?? Promise.resolve()).then(action);
    locks.set(name, result.catch(() => {}));
    return result;
  } } },
});
const { generateWeeklyReport } = require('../src/demo/ai.ts');
const { getProfile, setProfile } = require('../src/demo/db.ts');
const { appendMessage, createChatSession, getChatSession, getWorkoutPoints,
  getWorkoutSession, saveTrainingAvatar, updateWorkoutSession } = require('../src/firebase/firestore.ts');
const { effectiveAvatarLevel } = require('../src/lib/trainingAvatar.ts');

function seed(count, preference) {
  data.set('tac_demo_db', JSON.stringify({
    profile: { age: 60, training_avatar: preference },
    sessions: [{ id: 'old', date: '2020-01-01', status: 'completed',
      exercises: Array.from({ length: count }, () => ({ sets: [{ done: true }] })) }],
  }));
  data.delete('tac_demo_measurements_v1');
  data.delete('tac_demo_training_avatar:demo-user');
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
    { reportId: report.id });
  assert.equal(first.week_end, second.week_end);
  await assert.rejects(() => apply({ ...first, id: 'missing' }));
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

test('Firebase applies by saved report ID and the sheet transaction retains accepted metadata', async () => {
  data.set('tac_demo_mode', '0');
  firestoreProfile = { age: 60, training_avatar: { avatar_id: 'hombre-55-69', level: 3 } };
  try {
    const weekEnd = '2026-12-04';
    const first = { reportId: 'valid-report' };
    const second = { reportId: 'stale-report' };
    await saveTrainingAvatar('synthetic', first);
    assert.deepEqual(callableRequest, {
      name: 'generate_weekly_report',
      data: { action: 'apply_training_avatar', reportId: first.reportId },
    });
    const accepted = structuredClone(firestoreProfile);
    await assert.rejects(() => saveTrainingAvatar('synthetic', second));
    assert.deepEqual(firestoreProfile, accepted);
    const selected = await saveTrainingAvatar('synthetic', 'mujer-55-69');
    assert.equal(selected.avatar_id, 'mujer-55-69');
    assert.equal(selected.level, 4);
    assert.equal(selected.accepted_through, weekEnd);
    assert.equal(selected.applied_report_id, first.reportId);
    assert.equal(firestoreProfile.age, 60);
    assert.deepEqual(firestoreProfile.training_avatar, selected);
  } finally {
    data.set('tac_demo_mode', '1');
  }
});

test("a report generated at 95 points cannot apply after a saved workout crosses 100", async () => {
  seed(19);
  const report = generateWeeklyReport().report;
  assert.equal(report.avatar_suggestion.level, 1);
  const db = JSON.parse(data.get("tac_demo_db"));
  db.sessions[0].exercises.push({ sets: [{ done: true }] });
  data.set("tac_demo_db", JSON.stringify(db));
  assert.equal(await getWorkoutPoints("demo-user"), 100);
  await assert.rejects(() => saveTrainingAvatar("demo-user", {
    reportId: report.id,
  }), /changed/);
  assert.equal(getProfile().training_avatar, undefined);
});

test("a stale demo database write cannot roll back a saved avatar", async () => {
  seed(19);
  const stale = data.get("tac_demo_db");
  const preference = await saveTrainingAvatar("demo-user", "mujer-70-mas");
  data.set("tac_demo_db", stale);
  assert.deepEqual(getProfile().training_avatar, preference);
});

test('concurrent acceptance attempts with the same base save exactly one applied report', async () => {
  seed(19, { avatar_id: 'hombre-55-69' });
  const first = generateWeeklyReport().report;
  const second = generateWeeklyReport().report;
  const results = await Promise.allSettled([first, second].map(report =>
    saveTrainingAvatar('demo-user', { reportId: report.id })));
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected']);
  const profile = getProfile();
  assert.equal(profile.training_avatar.applied_report_id, first.id);
  assert.equal(profile.training_avatar.level, 1);
});

test('queued workout and chat saves preserve the avatar and serialize the threshold check in both orders', async () => {
  const uid = 'demo-user';
  for (const workoutFirst of [true, false]) {
    seed(19);
    const db = JSON.parse(data.get('tac_demo_db'));
    const pending = { name: 'Synthetic press', sets: [{ done: false }] };
    db.sessions.push({ id: 'draft', status: 'active', date: '2026-12-04', exercises: [pending] });
    data.set('tac_demo_db', JSON.stringify(db));
    const chat = await createChatSession(uid);
    const report = generateWeeklyReport().report;
    assert.equal(report.avatar_base_level, 1);
    const update = () => updateWorkoutSession(uid, 'draft', { exercises: [{ ...pending, sets: [{ done: true }] }] });
    const apply = () => saveTrainingAvatar(uid, { reportId: report.id });
    const message = { id: 'synthetic-chat', role: 'user', content: 'How should I warm up?' };
    const writeChat = () => appendMessage(uid, chat, message);
    const results = await Promise.allSettled(workoutFirst ? [update(), writeChat(), apply()] : [apply(), writeChat(), update()]);
    assert.equal(results[0].status, 'fulfilled');
    assert.equal(results[1].status, 'fulfilled');
    assert.equal(results[2].status, workoutFirst ? 'rejected' : 'fulfilled');
    assert.equal(await getWorkoutPoints(uid), 100);
    assert.equal((await getWorkoutSession(uid, 'draft')).exercises[0].sets[0].done, true);
    assert.deepEqual((await getChatSession(uid, chat)).messages, [message]);
    assert.equal(getProfile().training_avatar?.applied_report_id, workoutFirst ? undefined : report.id);
  }
});

test('a stored report lacking its effective level cannot replace a legacy preference', async () => {
  const legacy = { avatar_id: 'hombre-55-69', level: 3 };
  seed(19, legacy);
  const report = generateWeeklyReport().report;
  const db = JSON.parse(data.get('tac_demo_db'));
  delete db.weekly_reports[0].avatar_base_level;
  data.set('tac_demo_db', JSON.stringify(db));
  await assert.rejects(() => saveTrainingAvatar('demo-user', { reportId: report.id }), /changed/);
  assert.deepEqual(getProfile().training_avatar, legacy);
});
