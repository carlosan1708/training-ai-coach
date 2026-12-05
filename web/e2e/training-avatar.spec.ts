import { expect, test, type Page } from '@playwright/test';
import type { DemoDb } from '../src/demo/db';
import { enterDemo, waitForDemoWeeklyReport } from './helpers';

test.use({ viewport: { width: 360, height: 800 }, timezoneId: 'America/Costa_Rica' });

const savedAvatar = (page: Page) => page.evaluate(() =>
  JSON.parse(localStorage.getItem('tac_demo_training_avatar:demo-user')
    ?? JSON.stringify(JSON.parse(localStorage.getItem('tac_demo_db')!).profile.training_avatar ?? null)));

const avatarSelector = (page: Page) => page.getByRole('combobox', { name: 'Training avatar' });

async function openProfile(page: Page) {
  await page.getByRole('button', { name: 'Your account', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Your profile', exact: true }).click();
}

test('Your profile changes the avatar without saving the form and Today uses the same preference', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-04T17:00:00Z') });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  const originalForm = await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.profile.training_avatar = { avatar_id: 'hombre-55-69', level: 7, accepted_through: '2026-12-03' };
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
    const form = { ...db.profile };
    delete form.training_avatar;
    return form;
  });
  await page.reload();
  await openProfile(page);
  const selector = avatarSelector(page);
  await expect(selector).toHaveValue('hombre-55-69');
  await expect(selector.locator('option:not(:disabled)')).toHaveCount(8);
  await selector.focus();
  await expect(selector).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await expect(page.getByRole('img', { name: 'Man, 55–69, level 7' })).toBeVisible();
  const name = page.getByLabel('Full Name');
  await name.fill('Alex Avatar Draft');
  await selector.selectOption('mujer-70-mas');
  const updated = { avatar_id: 'mujer-70-mas', level: 7, accepted_through: '2026-12-03' };
  await expect.poll(() => savedAvatar(page)).toMatchObject(updated);
  await expect(name).toHaveValue('Alex Avatar Draft');
  const { training_avatar: legacyAvatar, ...persistedForm } = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('tac_demo_db')!).profile);
  expect(legacyAvatar).toMatchObject({ avatar_id: 'hombre-55-69', level: 7 });
  expect(persistedForm).toEqual(originalForm);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Your profile is up to date.', { exact: true })).toBeVisible();
  expect(await savedAvatar(page)).toMatchObject(updated);

  await page.getByRole('button', { name: 'Today', exact: true }).click();
  const card = page.getByRole('region', { name: 'Your points', exact: true });
  await expect(card.getByRole('img')).toHaveAccessibleName('Woman, 70+, level 7');
  await page.reload();
  await expect(card.getByRole('img')).toHaveAccessibleName('Woman, 70+, level 7');
  await expect(avatarSelector(page)).toHaveCount(0);
  await page.getByText('More options', { exact: true }).click();
  await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Weekly avatar suggestion' }).getByRole('img'))
    .toHaveAccessibleName('Woman, 70+, level 7');
  await openProfile(page);
  await expect(selector).toHaveValue('mujer-70-mas');
  await expect(name).toHaveValue('Alex Avatar Draft');
});

test('the profile selector opens all eight original sheets and keeps the identity on reload', async ({ page }) => {
  await enterDemo(page);
  await openProfile(page);
  const selector = avatarSelector(page);
  const image = page.getByRole('img', { name: /, level \d+$/ });
  await expect(selector).toBeEnabled();
  await selector.focus();
  await expect(selector).toBeFocused();
  for (const style of ['hombre', 'mujer']) {
    for (const band of ['20-34', '35-54', '55-69', '70-mas']) {
      const id = `${style}-${band}`;
      await selector.selectOption(id);
      await expect(image).toHaveAttribute('src', `/avatars/${id}.jpg`);
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
        .toEqual([1983, 793]);
      await expect.poll(() => savedAvatar(page)).toMatchObject({ avatar_id: id });
    }
  }
  await page.reload();
  await expect(selector).toHaveValue('mujer-70-mas');
  await expect(image).toHaveAccessibleName(/Woman, 70\+, level/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test('the offline weekly report previews compatible readings and only changes the profile on Apply', async ({ page, context }) => {
  await page.clock.install({ time: new Date('2026-12-04T17:00:00Z') });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.profile.age = 72;
    db.profile.biological_sex = 'female';
    const session = db.sessions[0];
    const exercise = session.exercises[0];
    db.sessions = [{ ...session, date: '2020-01-01', exercises: Array.from({ length: 40 }, (_, index) => ({
      ...exercise, name: `Synthetic exercise ${index}`, sets: [{ ...exercise.sets[0], done: true }],
    })) }];
    db.weekly_reports = [];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });

  await page.reload();
  const report = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  const card = page.getByRole('region', { name: 'Your points', exact: true });
  const disclosure = page.getByText('More options', { exact: true });
  await disclosure.click();
  await expect(card.getByRole('img')).toHaveAccessibleName('Man, 70+, level 3');
  await expect(report.getByRole('img')).toHaveAccessibleName('Man, 70+, level 3');
  expect(await savedAvatar(page)).toBeNull();
  await report.getByRole('button', { name: 'Keep current' }).click();
  await expect(report.getByRole('status')).toHaveText('Current avatar kept.');
  expect(await savedAvatar(page)).toBeNull();
  await page.reload();
  await disclosure.click();
  await expect(report.getByRole('status')).toHaveText('Current avatar kept.');

  await openProfile(page);
  await avatarSelector(page).selectOption('mujer-20-34');
  await expect.poll(() => savedAvatar(page)).toMatchObject({ avatar_id: 'mujer-20-34' });
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await disclosure.click();
  await expect(report.getByRole('button', { name: 'Regenerate avatar suggestion' })).toBeVisible();

  await page.evaluate(() => {
    const entry = (day: string, muscle: number, fat: number) => ({
      id: day, measured_at: day, source_name: 'Synthetic scale', method: 'bia', metrics: [
        { key: 'muscle_mass_kg', value: muscle, unit: 'kg', label: 'Muscle' },
        { key: 'body_fat_pct', value: fat, unit: '%', label: 'Fat' },
      ],
    });
    localStorage.setItem('tac_demo_measurements_v1', JSON.stringify({
      entries: [entry('2026-12-02', 30, 24), entry('2026-12-04', 31, 24)],
      removed: [], jobs: [], revision: 1, requests: {},
    }));
    const key = 'tac_demo_training_avatar:demo-user';
    const avatar = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...avatar, level: 5 }));
  });
  await page.reload();
  await disclosure.click();
  await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
  const preview = report.getByRole('img', { name: 'Woman, 20–34, level 6' });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveCSS('top', /^-/);
  await expect(preview).toHaveCSS('left', '0px');
  expect(await savedAvatar(page)).toMatchObject({ avatar_id: 'mujer-20-34', level: 5 });

  await report.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(report.getByRole('status')).toHaveText('Avatar applied.');
  await expect(card.getByText('Avatar level 6')).toBeVisible();
  await page.reload();
  await expect(card.getByText('Avatar level 6')).toBeVisible();
  await expect(card.getByRole('img')).toHaveAccessibleName('Woman, 20–34, level 6');
  const reportId = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!).weekly_reports[0].id);
  expect(await savedAvatar(page)).toMatchObject({ avatar_id: 'mujer-20-34', level: 6,
    accepted_through: '2026-12-04', applied_report_id: reportId });

  const reopened = await context.newPage();
  await reopened.clock.install({ time: new Date('2026-12-04T17:00:00Z') });
  await reopened.goto('/dashboard');
  await reopened.getByText('More options', { exact: true }).click();
  const reopenedReport = reopened.getByRole('region', { name: 'Weekly avatar suggestion' });
  await expect(reopenedReport.getByRole('status')).toHaveText('Avatar applied.');
  await expect(reopenedReport.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
});

test('a same-day report in a stale tab cannot overwrite the first acceptance', async ({ page, context }) => {
  const date = new Date('2026-12-04T17:00:00Z');
  await page.clock.install({ time: date });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);

  const otherTab = await context.newPage();
  await otherTab.clock.install({ time: date });
  await otherTab.goto('/dashboard');
  for (const tab of [page, otherTab]) {
    await tab.getByText('More options', { exact: true }).click();
  }
  const first = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  const second = otherTab.getByRole('region', { name: 'Weekly avatar suggestion' });
  await otherTab.getByRole('button', { name: 'Regenerate', exact: true }).click();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('tac_demo_db')!).weekly_reports.length)).toBe(2);

  await page.evaluate(() => new Promise<void>(acquired => {
    void navigator.locks.request('tac_demo_db', () => new Promise<void>(release => {
      (window as Window & { releaseAvatarLock?: () => void }).releaseAvatarLock = release;
      acquired();
    }));
  }));
  const firstApply = first.getByRole('button', { name: 'Apply', exact: true });
  const secondApply = second.getByRole('button', { name: 'Apply', exact: true });
  await firstApply.click();
  await expect(firstApply).toBeDisabled();
  await secondApply.click();
  await expect(secondApply).toBeDisabled();
  await page.evaluate(() => (window as Window & { releaseAvatarLock?: () => void }).releaseAvatarLock?.());

  await expect(first.getByRole('status')).toHaveText('Avatar applied.');
  const accepted = await savedAvatar(page);
  await expect(secondApply).toBeDisabled();
  await expect(second.getByRole('alert')).toHaveText('Regenerate the report to apply an avatar suggestion.');
  await expect(second.getByRole('button', { name: 'Regenerate avatar suggestion' })).toBeEnabled();
  expect(await savedAvatar(otherTab)).toEqual(accepted);

  await openProfile(otherTab);
  await avatarSelector(otherTab).selectOption('mujer-70-mas');
  await expect.poll(() => savedAvatar(otherTab)).toMatchObject({
    avatar_id: 'mujer-70-mas', level: accepted.level, accepted_through: '2026-12-04',
  });
  await otherTab.reload();
  await expect(avatarSelector(otherTab)).toHaveValue('mujer-70-mas');
  await otherTab.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(otherTab.getByRole('region', { name: 'Your points', exact: true })
    .getByText(`Avatar level ${accepted.level}`)).toBeVisible();
});

test('an invalid saved suggestion leaves the weekly narrative and profile available', async ({ page }) => {
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.weekly_reports[0].avatar_suggestion = { avatar_id: 'mujer-70-mas', level: 11 };
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  await page.getByText('More options', { exact: true }).click();
  await expect(page.getByText('Weekly AI Report', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Weekly avatar suggestion' })).toHaveCount(0);
  expect(await savedAvatar(page)).toBeNull();
});

test('an older report keeps its preview and requires regeneration before Apply', async ({ page }) => {
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    delete db.weekly_reports[0].avatar_base;
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  await page.getByText('More options', { exact: true }).click();
  const report = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  await expect(report.getByRole('img')).toBeVisible();
  await expect(report.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await report.getByRole('button', { name: 'Keep current' }).click();
  await expect(report.getByRole('status')).toHaveText('Current avatar kept.');
  expect(await savedAvatar(page)).toBeNull();
});

const crossingDate = new Date('2026-12-04T17:00:00Z');
const workoutUrl = '/routines/avatar-plan/session/threshold-draft';

async function seedThreshold(page: Page, clearReports = false) {
  await page.clock.install({ time: crossingDate });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  await page.evaluate(clear => {
    const key = 'tac_demo_db';
    const db = JSON.parse(localStorage.getItem(key)!) as DemoDb;
    const exercise = { name: 'Bench Press', target_sets: 1, target_reps: 10,
      sets: [{ done: false, reps: 10, weight_kg: 10 }] };
    const draft = { id: 'threshold-draft', routine_id: 'avatar-plan', routine_name: 'Avatar workout',
      date: '2026-12-04', status: 'active' as const, exercises: [exercise] };
    db.routines = [{ id: 'avatar-plan', name: 'Avatar workout', exercises: [{ name: 'Bench Press', sets: 1, reps: 10 }] }];
    db.sessions = [draft, { ...draft, id: 'archive', date: '2020-01-01', status: 'completed',
      exercises: Array.from({ length: 19 }, (_, index) => ({ ...exercise, name: 'Saved exercise ' + index,
        sets: [{ ...exercise.sets[0], done: true }] })) }];
    if (clear) db.weekly_reports = [];
    localStorage.setItem(key, JSON.stringify(db));
  }, clearReports);
}

const latestDemoReport = (page: Page) => page.evaluate(() =>
  (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).weekly_reports?.[0]);

for (const path of ['automatic', 'manual'] as const) {
  test(`the ${path} weekly report waits for the autosave that crosses 100 points`, async ({ page }) => {
    await page.route(/\/src\/firebase\/firestore\.ts(?:\?t=\d+)?$/, route => route.fulfill({
      contentType: 'application/javascript',
      body: `
        export * from '/src/firebase/firestore.ts?avatarAutosaveActual';
        import { updateWorkoutSession as update } from '/src/firebase/firestore.ts?avatarAutosaveActual';
        export async function updateWorkoutSession(...args) {
          await new Promise(resolve => { window.releaseAvatarAutosave = resolve; });
          return update(...args);
        }
      `,
    }));
    await page.route(/\/src\/firebase\/callables\.ts(?:\?t=\d+)?$/, route => route.fulfill({
      contentType: 'application/javascript',
      body: `
        export * from '/src/firebase/callables.ts?avatarReportActual';
        import { generateWeeklyReportFn as generate } from '/src/firebase/callables.ts?avatarReportActual';
        export function generateWeeklyReportFn(data) {
          window.avatarReportStarted = true;
          return generate(data);
        }
      `,
    }));

    await seedThreshold(page, path === 'automatic');
    const initial = await latestDemoReport(page);
    await page.goto(workoutUrl);
    await page.getByRole('button', { name: 'Bench Press', exact: true }).click();
    await page.getByTestId('workout-set').getByRole('checkbox').check();
    const autosavePending = () => page.evaluate(() =>
      typeof (window as Window & { releaseAvatarAutosave?: () => void }).releaseAvatarAutosave === 'function');
    await expect.poll(autosavePending).toBe(true);
    await page.getByRole('navigation', { name: 'Main navigation', exact: true })
      .getByRole('button', { name: 'Today', exact: true }).click();
    await page.getByText('More options', { exact: true }).click();

    if (path === 'manual') {
      const regenerate = page.getByRole('button', { name: 'Regenerate', exact: true });
      await regenerate.click();
      await expect(regenerate).toBeDisabled();
    } else {
      await expect(page.getByRole('button', { name: 'Analyzing your week...' })).toBeDisabled();
    }
    expect(await page.evaluate(() => (window as Window & { avatarReportStarted?: boolean }).avatarReportStarted)).toBeUndefined();
    expect((await latestDemoReport(page))?.id).toBe(initial?.id);
    await page.evaluate(() => (window as Window & { releaseAvatarAutosave?: () => void }).releaseAvatarAutosave?.());
    await expect.poll(async () => (await latestDemoReport(page))?.avatar_base_level).toBe(2);
    expect((await latestDemoReport(page))?.id).not.toBe(initial?.id);
    await expect(page.getByRole('region', { name: 'Weekly avatar suggestion' })
      .getByText('Avatar level 2', { exact: true })).toBeVisible();
  });
}

test('a workout saved in another tab obsoletes the same character suggestion at 100 points', async ({ page, context }) => {
  await seedThreshold(page, true);
  await page.reload();
  await page.getByText('More options', { exact: true }).click();
  const suggestion = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  const apply = suggestion.getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toBeEnabled();
  const before = await latestDemoReport(page);
  expect(before?.avatar_base_level).toBe(1);
  const workout = await context.newPage();
  await workout.clock.install({ time: crossingDate });
  await workout.goto(workoutUrl);
  await workout.getByRole('button', { name: 'Bench Press', exact: true }).click();
  await workout.getByTestId('workout-set').getByRole('checkbox').check();
  await expect(workout.getByText('All changes saved', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your points', exact: true })
    .getByRole('heading', { name: '100 points', exact: true })).toBeVisible();
  await expect(apply).toBeDisabled();
  expect(await savedAvatar(page)).toBeNull();
  await suggestion.getByRole('button', { name: 'Regenerate avatar suggestion' }).click();
  await expect(apply).toBeEnabled();
  expect(await latestDemoReport(page)).toMatchObject({
    avatar_base_level: 2, avatar_suggestion: { avatar_id: before?.avatar_suggestion?.avatar_id, level: 2 },
  });
});

test('workout and chat writes in another tab preserve the avatar in both save orders', async ({ page, context }) => {
  await seedThreshold(page);
  await page.reload();
  await openProfile(page);
  const avatar = avatarSelector(page);
  const other = await context.newPage();
  await other.clock.install({ time: crossingDate });

  const saveTrainingAndChat = async (done: boolean, message: string) => {
    await other.goto(workoutUrl);
    await other.getByRole('button', { name: 'Bench Press', exact: true }).click();
    await other.getByTestId('workout-set').getByRole('checkbox').setChecked(done);
    await expect(other.getByText('All changes saved', { exact: true })).toBeVisible();
    await other.getByRole('navigation', { name: 'Main navigation', exact: true })
      .getByRole('button', { name: 'Coach', exact: true }).click();
    await other.getByRole('textbox').fill(message);
    await other.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(other.getByTestId('assistant-markdown')).toBeVisible();
  };
  const stored = () => page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    return {
      done: db.sessions.find(session => session.id === 'threshold-draft')?.exercises[0].sets[0].done,
      messages: db.chat_sessions?.flatMap(chat => chat.messages.filter(message => message.role === 'user')
        .map(message => message.content)),
    };
  });

  const first = 'How should I warm up today?';
  const second = 'What is a good rest between sets?';
  await saveTrainingAndChat(true, first);
  await avatar.selectOption('mujer-70-mas');
  await expect.poll(() => savedAvatar(page)).toMatchObject({ avatar_id: 'mujer-70-mas' });
  expect(await stored()).toEqual({ done: true, messages: [first] });
  const preference = await savedAvatar(page);
  await saveTrainingAndChat(false, second);
  expect(await stored()).toEqual({ done: false, messages: [first, second] });
  expect(await savedAvatar(other)).toEqual(preference);
  await expect(avatar).toHaveValue('mujer-70-mas');
});

test('demo without Web Locks saves a choice and rejects a stale Apply across tabs', async ({ page, context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { value: undefined });
    // Model a background tab whose preference notification has not arrived yet.
    window.addEventListener('storage', event => {
      if (event.key === 'tac_demo_training_avatar:demo-user' && sessionStorage.getItem('delay-avatar-notice')) {
        event.stopImmediatePropagation();
      }
    });
  });
  await page.clock.install({ time: crossingDate });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  const other = await context.newPage();
  await other.clock.install({ time: crossingDate });
  await other.goto('/dashboard');
  await Promise.all([openProfile(page), openProfile(other)]);
  await expect(avatarSelector(page)).toHaveValue('');
  await avatarSelector(page).selectOption('mujer-70-mas');
  await expect(avatarSelector(other)).toHaveValue('mujer-70-mas');
  await page.reload();
  await expect(avatarSelector(page)).toHaveValue('mujer-70-mas');

  for (const tab of [page, other]) {
    await tab.getByRole('button', { name: 'Today', exact: true }).click();
    await tab.getByText('More options', { exact: true }).click();
    await tab.getByRole('button', { name: 'Regenerate', exact: true }).click();
    await expect(tab.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
  }

  await other.evaluate(() => sessionStorage.setItem('delay-avatar-notice', '1'));
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Weekly avatar suggestion' }).getByRole('status'))
    .toHaveText('Avatar applied.');
  const accepted = await savedAvatar(page);
  expect(accepted).toMatchObject({ avatar_id: 'mujer-70-mas', accepted_through: '2026-12-04' });

  await other.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(other.getByRole('region', { name: 'Weekly avatar suggestion' }).getByRole('alert'))
    .toHaveText('Regenerate the report to apply an avatar suggestion.');
  expect(await savedAvatar(other)).toEqual(accepted);
  await other.reload();
  await expect(other.getByRole('region', { name: 'Your points', exact: true }).getByRole('img'))
    .toHaveAccessibleName(`Woman, 70+, level ${accepted.level}`);
  await other.getByText('More options', { exact: true }).click();
  await expect(other.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
});

async function firebaseDashboard(page: Page, environment: 'production' | 'qa', search = '') {
  await page.clock.install({ time: crossingDate });
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.route('**/src/firebase/config.ts', route => route.fulfill({ contentType: 'application/javascript',
    body: `export const appEnvironment = "${environment}", isQaAuthenticationEnabled = false;
      export const auth = {}, db = {}, functions = {}, storage = {};` }));
  await page.route(url => url.pathname.endsWith('/firebase_firestore.js') && !url.searchParams.has('actual'), route => {
    const actual = new URL(route.request().url());
    actual.searchParams.set('actual', '1');
    return route.fulfill({ contentType: 'application/javascript', body: `
      export * from ${JSON.stringify(actual.href)};
      export {
        collection, doc, getDoc, getDocs, getDocsFromServer, onSnapshot,
        query, where, orderBy, limit, startAfter, documentId
      } from '/e2e/fixtures/avatar-firestore.ts';
    ` });
  });
  await page.route('**/src/firebase/callables.ts', route => route.fulfill({ contentType: 'application/javascript',
    body: `export { generateWeeklyReportFn } from '/e2e/fixtures/avatar-firestore.ts';
      export async function substituteExerciseFn() { throw new Error('Unexpected exercise substitution'); }` }));
  await page.route('**/src/firebase/measurements.ts', route => route.fulfill({ contentType: 'application/javascript',
    body: 'export async function getMeasurementWorkspace() { return { entries: [] }; }' }));
  await page.route(url => url.pathname.endsWith('/firebase_functions.js'), route => route.fulfill({
    contentType: 'application/javascript', body: `
      export const httpsCallable = (_, name) => async data => {
        if (name !== 'generate_weekly_report' || data.action !== 'apply_training_avatar') {
          throw new Error('Unexpected callable action: ' + name + '/' + data.action);
        }
        const { apply } = await import('/e2e/fixtures/avatar-firestore.ts');
        return apply(data.reportId);
      };
    `,
  }));
  await page.route(url => url.origin === origin && url.pathname === '/__avatar-dashboard', route => route.fulfill({ contentType: 'text/html', body: `
    <html><body><div id="root"></div><script type="module">
    import RefreshRuntime from '/@react-refresh';
    RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {};
    window.$RefreshSig$ = () => type => type;
    window.__vite_plugin_react_preamble_installed__ = true;
    await import('/e2e/fixtures/avatar-dashboard.tsx');
    </script></body></html>` }));
  await page.route(url => url.origin !== origin, route => route.abort('blockedbyclient'));
  await page.goto('/__avatar-dashboard' + search);
  await page.getByText('More options', { exact: true }).click();
}

test('Firebase Today updates across a remote points threshold and can apply the regenerated report', async ({ page }) => {
  await firebaseDashboard(page, 'production');
  const points = page.getByRole('region', { name: 'Your points', exact: true });
  const suggestion = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  const apply = suggestion.getByRole('button', { name: 'Apply', exact: true });
  await expect(points.getByText('95 points', { exact: true })).toBeVisible();
  await expect(apply).toBeEnabled();

  // The only change is to a completed session beyond the first history page.
  await page.evaluate(() => window.dispatchEvent(new Event('complete-archived-exercise')));
  await expect(points.getByText('100 points', { exact: true })).toBeVisible();
  await expect(apply).toBeDisabled();

  // The server now has another set before the dashboard receives its snapshot.
  await page.evaluate(() => window.dispatchEvent(new Event('complete-draft-without-notification')));
  await suggestion.getByRole('button', { name: 'Regenerate avatar suggestion', exact: true }).click();
  await expect(points.getByText('105 points', { exact: true })).toBeVisible();
  await expect(suggestion.getByText('Avatar level 2', { exact: true })).toBeVisible();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(suggestion.getByRole('status')).toHaveText('Avatar applied.');
  await page.evaluate(() => window.dispatchEvent(new Event('complete-undated-draft')));
  await expect(points.getByText('110 points', { exact: true })).toBeVisible();
});

test('Firebase QA shows avatars and keeps weekly report regeneration manual', async ({ page }) => {
  await firebaseDashboard(page, 'qa');
  await expect(page.getByText('Saved synthetic report', { exact: true })).toBeVisible();
  await expect(avatarSelector(page)).toHaveCount(0);
  const suggestion = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  await expect(suggestion.getByRole('img', { name: 'Man, 35–54, level 1' })).toBeVisible();
  await expect(page.getByText('QA reports run only when you ask.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Regenerate', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
  await expect(page.getByText('Regenerated synthetic report', { exact: true })).toBeVisible();
  await expect(suggestion.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
});

const pointsUnavailable = (page: Page) => page.getByRole('region', { name: 'Your points', exact: true })
  .getByText("We couldn't load your points.", { exact: true });

test('Firebase waits for the server to confirm cached points before allowing an avatar suggestion', async ({ page }) => {
  await firebaseDashboard(page, 'production', '?archiveFromCache');
  await expect(page.getByText('Saved synthetic report', { exact: true })).toBeVisible();
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toBeDisabled();
  await expect(page.getByText('95 points', { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('confirm-archive-from-server')));
  await expect(page.getByText('95 points', { exact: true })).toBeVisible();
  await expect(apply).toBeEnabled();
});

test('Firebase Today can resume a draft delivered after the first history listener fails', async ({ page }) => {
  await firebaseDashboard(page, 'production', '?initialFailure=history');
  await expect(pointsUnavailable(page)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('publish-active-draft')));
  await expect(page.getByRole('heading', { name: 'Synthetic draft', exact: true })).toBeVisible();
  await expect(pointsUnavailable(page)).toBeVisible();
  await page.getByRole('button', { name: 'Continue workout', exact: true }).click();
  await expect(page).toHaveURL(/\/routines\/synthetic-plan\/session\/resumable-draft$/);
  await expect(page.getByRole('button', { name: 'Synthetic press', exact: true })).toBeVisible();
});

test('Firebase Today shows recent history after the initial draft listener fails', async ({ page }) => {
  await firebaseDashboard(page, 'production', '?initialFailure=active');
  await expect(pointsUnavailable(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recently completed plan', exact: true })).toBeVisible();
});

test('Firebase Today keeps both recent activity feeds after an archive listener fails', async ({ page }) => {
  await firebaseDashboard(page, 'production', '?archiveFailure');
  await expect(page.getByText('95 points', { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('fail-archived-history')));
  await expect(pointsUnavailable(page)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('publish-recent-workout')));
  await expect(page.getByRole('heading', { name: 'Recently completed plan', exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('publish-active-draft')));
  await expect(page.getByRole('button', { name: 'Continue workout', exact: true })).toBeEnabled();
  await expect(pointsUnavailable(page)).toBeVisible();
});

for (const mode of ['automatic', 'manual QA'] as const) {
  test(`Firebase ${mode} shows the generated report when the points refresh fails`, async ({ page }) => {
    const manual = mode === 'manual QA';
    await firebaseDashboard(page, manual ? 'qa' : 'production', '?staleReport&failPointsRefresh');
    const regenerate = page.getByRole('button', { name: 'Regenerate', exact: true });
    if (manual) {
      await expect(page.getByText('Saved synthetic report', { exact: true })).toBeVisible();
      await expect(page.getByText('95 points', { exact: true })).toBeVisible();
      expect(await page.locator('body').getAttribute('data-report-generations')).toBeNull();
      await regenerate.click();
    }
    await expect(page.locator('body')).toHaveAttribute('data-points-refresh-failed', 'true');
    await expect(regenerate).toBeEnabled();
    await expect(page.getByText('Regenerated synthetic report', { exact: true })).toBeVisible();
    await expect(pointsUnavailable(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
    await expect(page.getByText('Could not generate the report. Please try again.', { exact: true })).toHaveCount(0);
    await expect(page.locator('body')).toHaveAttribute('data-report-generations', '1');
  });
}

test('Firebase keeps Apply disabled when a live total arrives during a failed report refresh', async ({ page }) => {
  await firebaseDashboard(page, 'production', '?failPointsRefresh&publishDuringRefresh');
  const regenerate = page.getByRole('button', { name: 'Regenerate', exact: true });
  await expect(page.getByText('95 points', { exact: true })).toBeVisible();
  await regenerate.click();
  await expect(page.getByText('Regenerated synthetic report', { exact: true })).toBeVisible();
  await expect(page.getByText('90 points', { exact: true })).toBeVisible();
  await expect(regenerate).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
});
