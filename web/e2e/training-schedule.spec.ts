import { test, expect, type Page } from '@playwright/test';
import type { DemoDb } from '../src/demo/db';
import { enterDemo, openWorkoutExercises } from './helpers';

test.use({ timezoneId: 'America/Costa_Rica' });

const SUNDAY = '2026-10-18';
const PREFERRED_ID = 'preferred-plan';
const SUNDAY_ID = 'sunday-strength';

async function seedSchedule(page: Page, time = '2026-10-18T16:00:00Z') {
  await page.clock.install({ time: new Date(time) });
  await enterDemo(page);
  await page.evaluate(({ preferredId, sundayId, date }) => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.profile.preferred_routine_id = preferredId;
    db.routines = [
      {
        id: 'newer-plan', name: 'Newest unused plan', session_count: 0,
        created_at: Date.now(), scheduled_weekdays: [0],
        exercises: [{ name: 'Bench Press', sets: 3, reps: 10, weight_kg: 20 }],
      },
      {
        id: preferredId, name: 'Preferred training plan', session_count: 0,
        created_at: Date.now() - 86_400_000, exercises: [],
        days: [
          {
            id: 'friday-strength', name: 'Friday strength', scheduled_weekdays: [5],
            exercises: [{ name: 'Bench Press', sets: 3, reps: 10, weight_kg: 20 }],
          },
          {
            id: sundayId, name: 'Sunday strength', scheduled_weekdays: [0],
            exercises: [{ name: 'Squat', sets: 3, reps: 8, weight_kg: 30 }],
          },
        ],
      },
    ];
    // Neither another routine nor another day of this routine completes Sunday's plan.
    db.sessions = [
      {
        id: 'unrelated-completion', routine_id: 'newer-plan', routine_name: 'Newest unused plan',
        date, status: 'completed', exercises: [], completed_at: Date.now(),
      },
      {
        id: 'other-day-completion', routine_id: preferredId, routine_name: 'Preferred training plan',
        day_id: 'friday-strength', day_name: 'Friday strength', date,
        status: 'completed', exercises: [], completed_at: Date.now() - 60_000,
      },
    ];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  }, { preferredId: PREFERRED_ID, sundayId: SUNDAY_ID, date: SUNDAY });
  await page.reload();
  await expect(page.getByText('Welcome, Alex!', { exact: true })).toBeVisible();
}

async function expectCalendarDay(page: Page, label: string, spanish = false) {
  await page.getByRole('button', { name: spanish ? 'Progreso' : 'Progress', exact: true }).click();
  await page.getByText(spanish ? 'Calendario de esta semana' : "This week's calendar", { exact: true }).click();
  await expect(page.getByLabel(label, { exact: true })).toBeVisible();
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

test('Sunday shows the preferred routine and its pending scheduled day despite unrelated completions', async ({ page }) => {
  await seedSchedule(page);
  const savedSets = [
    { reps: 11, weight_kg: 42.5 },
    { reps: 9, weight_kg: 40 },
    { reps: 8, weight_kg: 37.5 },
  ];
  await page.evaluate(({ preferredId, sundayId, sets }) => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    const exercise = db.routines.find(routine => routine.id === preferredId)!.days!
      .find(day => day.id === sundayId)!.exercises[0];
    exercise.set_defaults = sets;
    exercise.weight_unit = 'lb';
    exercise.weight_unit_override = true;
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  }, { preferredId: PREFERRED_ID, sundayId: SUNDAY_ID, sets: savedSets });
  await page.reload();
  await expect(page.getByText('Preferred training plan', { exact: true })).toBeVisible();
  await expect(page.getByText('Sunday strength', { exact: true })).toBeVisible();
  await expect(page.getByText('Pending', { exact: true })).toBeVisible();
  await expectCalendarDay(page, `${SUNDAY}: workout pending`);
  await expect(page.getByRole('heading', { name: 'Newest unused plan', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('sunday-pending-mobile.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: test.info().outputPath('sunday-pending-desktop.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 420, height: 850 });
  await page.getByRole('button', { name: 'Start Workout', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/routines/${PREFERRED_ID}/session/[^/?]+$`));
  await expect(page.getByText('Squat', { exact: true })).toBeVisible();
  await expect(page.getByText('Bench Press', { exact: true })).toHaveCount(0);
  const sessionUrl = page.url();
  const started = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb)
    .sessions.filter(session => session.status === 'active'));
  expect(started).toHaveLength(1);
  expect(started[0]).toMatchObject({
    routine_id: PREFERRED_ID, day_id: SUNDAY_ID, day_name: 'Sunday strength', date: SUNDAY,
    exercises: [{
      name: 'Squat', weight_unit: 'lb', weight_unit_override: true,
      target_sets: 3, target_reps: 11, target_weight_kg: 42.5,
      sets: savedSets.map(set => ({ ...set, done: false })),
    }],
  });
  expect(started[0].exercises).toHaveLength(1);
  expect(started[0].ai_insight).toBeUndefined();
  expect(started[0].exercises[0].ai_note).toBeUndefined();
  expect(started[0].exercises[0].change).toBeUndefined();
  await page.goto('/dashboard');
  await expect(page.getByText('Workout in progress', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Continue workout', exact: true }).click();
  await expect(page).toHaveURL(sessionUrl);
  const resumed = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).sessions);
  expect(resumed.filter(session => session.status === 'active').map(session => session.id)).toEqual([started[0].id]);
  expect(resumed).toHaveLength(3);
});

test('changing today to Friday swaps dated assignments and starts directly without rewriting the weekly plan or history', async ({ page }) => {
  await seedSchedule(page);
  // Friday's earlier completion is history, so the chosen workout is still due today.
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.sessions.find(session => session.id === 'other-day-completion')!.date = '2026-10-16';
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb);
  await page.getByRole('button', { name: 'Choose another workout', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose another workout', exact: true });
  await dialog.getByRole('radio', { name: new RegExp('^' + 'Friday strength') }).check();
  await expect(dialog.getByText('Train your choice today. Sunday strength moves to 2026-10-23 for this swap.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('swap-day-mobile.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: 'Change my schedule and start', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/routines/${PREFERRED_ID}/session/[^/?]+$`));
  await expect(page.getByText('Bench Press', { exact: true })).toBeVisible();
  await expect(page.getByText('Squat', { exact: true })).toHaveCount(0);
  const sessionUrl = page.url();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb);
  const routine = after.routines.find(item => item.id === PREFERRED_ID)!;
  expect(routine.schedule_overrides).toEqual({
    [SUNDAY]: ['friday-strength'],
    '2026-10-23': [SUNDAY_ID],
  });
  expect(routine.days).toEqual(before.routines.find(item => item.id === PREFERRED_ID)!.days);
  expect(after.sessions.filter(session => session.status === 'completed')).toEqual(before.sessions);
  const active = after.sessions.filter(session => session.status === 'active');
  expect(active).toHaveLength(1);
  expect(active[0]).toMatchObject({
    routine_id: PREFERRED_ID, day_id: 'friday-strength', day_name: 'Friday strength',
    date: SUNDAY, exercises: [{ name: 'Bench Press' }],
  });
  expect(active[0].exercises).toHaveLength(1);
  expect(active[0].ai_insight).toBeUndefined();
  await page.goto('/dashboard');
  await page.reload();
  await expect(page.getByText('Friday strength', { exact: true })).toBeVisible();
  await expect(page.getByText('Workout in progress', { exact: true })).toBeVisible();
  await expectCalendarDay(page, `${SUNDAY}: workout pending`);
  await expect(page.getByText('Sunday strength', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Language', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Español' }).click();
  await expect(page.getByText('Entrenamiento en curso', { exact: true })).toBeVisible();
  await expectCalendarDay(page, `${SUNDAY}: entrenamiento pendiente`, true);
  await page.screenshot({ path: test.info().outputPath('domingo-intercambiado-mobile.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Continuar entrenamiento', exact: true }).click();
  await expect(page).toHaveURL(sessionUrl);
  const resumed = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).sessions);
  expect(resumed.filter(session => session.status === 'active').map(session => session.id)).toEqual([active[0].id]);
  expect(resumed.filter(session => session.status === 'completed')).toEqual(before.sessions);
});

test('Today only offers days from the preferred routine and keeps history intact when starting one', async ({ page }) => {
  await seedSchedule(page);
  const getDb = () => page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb);
  const before = await getDb();
  await page.getByRole('button', { name: 'Choose another workout', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose another workout', exact: true });
  await expect(dialog.getByRole('radio')).toHaveCount(2);
  await expect(dialog.getByRole('radio', { name: /^Sunday strength/, checked: true })).toBeVisible();
  await dialog.getByRole('radio', { name: /^Friday strength/ }).check();
  await dialog.getByRole('button', { name: 'Do this workout today' }).click();
  await expect(page).toHaveURL(new RegExp(`/routines/${PREFERRED_ID}/session/`));
  const after = await getDb();
  expect(after.routines).toEqual(before.routines);
  expect(after.sessions.filter(session => session.status === 'completed')).toEqual(before.sessions);
  expect(after.logs).toEqual(before.logs);
  expect(after.sessions.find(session => session.status === 'active')).toMatchObject({
    routine_id: PREFERRED_ID, day_id: 'friday-strength', date: SUNDAY,
  });
});

test('Today offers the only routine without requiring a preference', async ({ page }) => {
  await seedSchedule(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.profile.preferred_routine_id = null;
    db.routines = [db.routines[1]];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  await page.getByRole('button', { name: 'Choose another workout', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose another workout', exact: true });
  await expect(dialog.getByRole('radio')).toHaveCount(2);
  await expect(dialog.getByRole('radio', { name: /^Friday strength/ })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /^Sunday strength/, checked: true })).toBeVisible();
});

test('Today keeps scheduled quick start and hides alternate choices when multiple routines have no preference', async ({ page }) => {
  await seedSchedule(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.profile.preferred_routine_id = null;
    db.sessions = [];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  const start = page.getByRole('button', { name: 'Start Workout', exact: true });
  await expect(start).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Choose another workout', exact: true })).toHaveCount(0);
  await start.click();
  await expect(page).toHaveURL(/\/routines\/newer-plan\/session\//);
});

test('a matching Sunday completion fulfills the scheduled workout', async ({ page }) => {
  await seedSchedule(page);
  await page.evaluate(({ preferredId, sundayId, date }) => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.sessions.push({
      id: 'sunday-completed', routine_id: preferredId, routine_name: 'Preferred training plan',
      day_id: sundayId, day_name: 'Sunday strength', date,
      status: 'completed', exercises: [], completed_at: Date.now(),
    });
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  }, { preferredId: PREFERRED_ID, sundayId: SUNDAY_ID, date: SUNDAY });
  await page.reload();
  await expect(page.getByText('Completed', { exact: true })).toBeVisible();
  await expectCalendarDay(page, `${SUNDAY}: workout completed`);
  await expect(page.getByText('Pending', { exact: true })).toHaveCount(0);
});

test("today's unfinished workout takes precedence and resumes its exact session", async ({ page }) => {
  await seedSchedule(page);
  await page.evaluate(date => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.sessions.unshift({
      id: 'active-workout', routine_id: 'newer-plan', routine_name: 'Newest unused plan',
      date, status: 'active', started_at: Date.now() - 60_000,
      exercises: [{
        name: 'Bench Press', target_sets: 1, target_reps: 10, target_weight_kg: 20,
        sets: [{ reps: 10, weight_kg: 20, done: false }],
      }],
    });
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  }, SUNDAY);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Newest unused plan', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Continue workout', exact: true }).click();
  await expect(page).toHaveURL('/routines/newer-plan/session/active-workout');
  await expect(page.getByText('Bench Press', { exact: true })).toBeVisible();
});

test('a legacy Domingo day is scheduled without rewriting the saved routine', async ({ page }) => {
  await seedSchedule(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    const day = db.routines[1].days![1];
    day.name = 'Domingo';
    delete day.scheduled_weekdays;
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  await expect(page.getByText('Domingo', { exact: true })).toBeVisible();
  await expect(page.getByText('Pending', { exact: true })).toBeVisible();
  await expectCalendarDay(page, `${SUNDAY}: workout pending`);
  const day = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).routines[1].days![1]);
  expect(day.scheduled_weekdays).toBeUndefined();
  await page.getByRole('button', { name: 'Language', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Español' }).click();
  await expect(page.getByText('Pendiente', { exact: true })).toBeVisible();
  await expectCalendarDay(page, `${SUNDAY}: entrenamiento pendiente`, true);
  await page.screenshot({ path: test.info().outputPath('domingo-pendiente-mobile.png'), fullPage: true, animations: 'disabled' });
});

test('Sunday stays pending in the local evening and becomes a rest day after local midnight', async ({ page }) => {
  // UTC is already Monday; Costa Rica remains Sunday until 06:00 UTC.
  await seedSchedule(page, '2026-10-19T05:59:30Z');
  await expect(page.getByText('Sunday strength', { exact: true })).toBeVisible();
  await expectCalendarDay(page, `${SUNDAY}: workout pending`);
  await page.clock.fastForward(60_000);
  await expect(page.getByText('Rest day', { exact: true })).toBeVisible();
  await expectCalendarDay(page, '2026-10-19: rest day');
  await expect(page.getByText('Pending', { exact: true })).toHaveCount(0);
});

test('choosing a preferred routine persists through reload and changes Today', async ({ page }) => {
  await seedSchedule(page);
  await page.goto('/routines/newer-plan');
  await page.getByRole('button', { name: 'Make preferred', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Preferred routine', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).profile.preferred_routine_id)).toBe('newer-plan');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Preferred routine', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Newest unused plan', exact: true })).toBeVisible();
  await page.goto('/routines/newer-plan');
  await page.getByRole('button', { name: 'Preferred routine', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Make preferred', exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).profile.preferred_routine_id)).toBeNull();
});

test('explicit Sunday scheduling is saved per day, including an empty schedule override', async ({ page }) => {
  await seedSchedule(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.sessions = [];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.goto(`/routines/${PREFERRED_ID}?day=${SUNDAY_ID}`);
  await page.getByRole('button', { name: /^Training days/ }).click();
  const sunday = page.getByRole('button', { name: 'Sunday', exact: true });
  const save = page.getByRole('button', { name: 'Save days', exact: true });
  await expect(sunday).toHaveAttribute('aria-pressed', 'true');
  await sunday.click();
  await expect(sunday).toHaveAttribute('aria-pressed', 'false');
  await save.click();
  await expect(save).toBeDisabled();
  await page.reload();
  await page.getByRole('button', { name: /^Training days/ }).click();
  await expect(sunday).toHaveAttribute('aria-pressed', 'false');
  const disabled = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).routines[1]);
  expect(disabled.days![1].scheduled_weekdays).toEqual([]);
  expect(disabled.days![0].scheduled_weekdays).toEqual([5]);
  await page.goto('/dashboard');
  await expect(page.getByText('Rest day', { exact: true })).toBeVisible();
  await expectCalendarDay(page, `${SUNDAY}: rest day`);
  await page.goto(`/routines/${PREFERRED_ID}?day=${SUNDAY_ID}`);
  await page.getByRole('button', { name: /^Training days/ }).click();
  await page.getByRole('button', { name: 'Monday', exact: true }).click();
  await save.click();
  await expect(save).toBeDisabled();
  const reassigned = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).routines[1]);
  expect(reassigned.days![1].scheduled_weekdays).toEqual([1]);
  await page.goto('/dashboard');
  await expectCalendarDay(page, `${SUNDAY}: rest day`);
  await page.goto(`/routines/${PREFERRED_ID}?day=${SUNDAY_ID}`);
  await page.getByRole('button', { name: /^Training days/ }).click();
  await sunday.click();
  await expect(sunday).toHaveAttribute('aria-pressed', 'true');
  await save.click();
  await expect(save).toBeDisabled();
  await page.reload();
  await page.getByRole('button', { name: /^Training days/ }).click();
  await expect(sunday).toHaveAttribute('aria-pressed', 'true');
  const enabled = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).routines[1]);
  expect(enabled.days![1].scheduled_weekdays).toEqual([1, 0]);
  expect(enabled.days![0]).toEqual(disabled.days![0]);
  await page.goto('/dashboard');
  await expectCalendarDay(page, `${SUNDAY}: workout pending`);
});

test('choosing another workout already scheduled today preserves both assignments', async ({ page }) => {
  await seedSchedule(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.sessions = [];
    db.routines[1].days![0].scheduled_weekdays = [0];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  const before = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).routines[1]);
  await page.getByRole('button', { name: 'Choose another workout', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Choose another workout', exact: true });
  await dialog.getByRole('radio', { name: new RegExp('^' + 'Sunday strength') }).check();
  await expect(dialog.getByRole('button', { name: 'Change my schedule and start', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Do this workout today', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/routines/${PREFERRED_ID}/session/[^/?]+$`));
  await expect(page.getByText('Squat', { exact: true })).toBeVisible();
  const after = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).routines[1]);
  expect(after).toEqual(before);
});

test('Today asks about unfinished sets only for the preferred routine', async ({ page }) => {
  await seedSchedule(page);
  const original = await page.evaluate(({ routineId, dayId }) => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    const exercise = { name: 'Squat', target_sets: 2, target_reps: 8,
      sets: [{ reps: 8, weight_kg: 30, done: true }, { reps: 8, weight_kg: 30, done: false }] };
    db.sessions.push({
      id: 'other-draft', routine_id: 'newer-plan', routine_name: 'Newest unused plan',
      date: '2026-10-17', status: 'active', exercises: [exercise],
    }, {
      id: 'preferred-draft', routine_id: routineId, routine_name: 'Preferred training plan',
      day_id: dayId, day_name: 'Sunday strength', date: '2026-10-16', status: 'active', exercises: [exercise],
    });
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
    return db;
  }, { routineId: PREFERRED_ID, dayId: SUNDAY_ID });

  await page.reload();
  const question = page.getByRole('region', { name: 'Unfinished workout' });
  await expect(question).toContainText('Preferred training plan');
  await question.getByRole('radio', { name: 'No', exact: true }).check();
  await question.getByRole('spinbutton').fill('42');
  await question.getByRole('button', { name: 'Log workout' }).click();
  await expect(question).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Preferred training plan' })).toBeVisible();
  await expect(question).toHaveCount(0);
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb);
  expect(after.routines[0]).toEqual(original.routines[0]);
  expect(after.routines[1].days).toEqual(original.routines[1].days);
  expect(after.sessions.filter(session => session.id !== 'preferred-draft'))
    .toEqual(original.sessions.filter(session => session.id !== 'preferred-draft'));
  expect(after.sessions.find(session => session.id === 'preferred-draft')).toMatchObject({
    status: 'completed', date: '2026-10-16', exercises: original.sessions.find(session => session.id === 'preferred-draft')!.exercises,
  });

  await page.goto('/routines/newer-plan');
  await page.getByRole('button', { name: 'Resume workout in progress', exact: true }).click();
  await expect(page).toHaveURL('/routines/newer-plan/session/other-draft');
});

test('archiving both plans keeps history and drafts accessible and restores the same routine', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seedSchedule(page);
  const before = await page.evaluate(({ date, routineId, dayId }) => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.sessions.unshift({
      id: 'current-draft', routine_id: routineId, routine_name: 'Preferred training plan',
      date, day_id: dayId, day_name: 'Sunday strength', status: 'active',
      exercises: [{ name: 'Squat', target_sets: 2, target_reps: 8,
        sets: [{ reps: 7, weight_kg: 32, done: true }, { reps: 8, weight_kg: 30, done: false }] }],
    });
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
    return db;
  }, { date: SUNDAY, routineId: PREFERRED_ID, dayId: SUNDAY_ID });
  await page.goto('/routines');
  const preferred = page.locator('.MuiCard-root').filter({ has: page.getByRole('heading', { name: 'Preferred training plan' }) });
  await preferred.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByText('Archived routines (1)')).toBeVisible();
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Newest unused plan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue workout' })).toHaveCount(0);
  await page.goto('/routines/newer-plan');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Workout', exact: true })).toHaveCount(0);
  await page.goto('/dashboard');
  await expect(page.getByRole('button', { name: 'Choose a routine', exact: true })).toBeEnabled();
  await expect(page.getByText('Sunday strength', { exact: true })).toHaveCount(0);
  await page.goto('/routines');
  await expect(page.getByRole('button', { name: 'Generate with AI' })).toBeVisible();
  await page.getByText('Archived routines (2)').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: 'Preferred training plan', exact: true }).click();
  await page.getByRole('tab', { name: 'Sunday strength' }).click();
  await page.getByRole('button', { name: 'Resume workout in progress' }).click();
  await expect(page).toHaveURL('/routines/preferred-plan/session/current-draft');
  await openWorkoutExercises(page);
  await expect(page.getByTestId('workout-set').first().getByRole('checkbox')).toBeChecked();
  await page.goto('/routines');
  await page.getByText('Archived routines (2)').click();
  await page.getByRole('button', { name: 'Restore', exact: true }).last().click();
  await expect(preferred.getByRole('button', { name: 'Make preferred' })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Archived routines (1)')).toBeVisible();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb);
  expect(after.routines).toEqual(before.routines.map(routine => ({ ...routine, archived: routine.id !== PREFERRED_ID })));
  expect(after.sessions).toEqual(before.sessions);
  expect(after.logs).toEqual(before.logs);
  expect(after.profile).toEqual({ ...before.profile, preferred_routine_id: null });
});

test('Today finds a pending draft older than paginated history and can start a separate workout', async ({ page }) => {
  await seedSchedule(page);
  await page.evaluate(({ routineId, dayId, date }) => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.sessions = Array.from({ length: 120 }, (_, index) => ({
      id: `newer-${index}`, routine_id: routineId, routine_name: 'Preferred training plan',
      date, day_id: 'friday-strength', day_name: 'Friday strength', status: 'completed', exercises: [],
    }));
    db.sessions.push({
      id: 'older-active', routine_id: routineId, routine_name: 'Preferred training plan',
      date: '2026-08-01', day_id: dayId, day_name: 'Sunday strength', status: 'active',
      exercises: [{ name: 'Squat', target_sets: 1, target_reps: 8,
        sets: [{ reps: 8, weight_kg: 30, done: false }] }],
    });
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  }, { routineId: PREFERRED_ID, dayId: SUNDAY_ID, date: SUNDAY });
  await page.reload();
  const oldWorkout = page.getByRole('region', { name: 'Unfinished workout' });
  await expect(oldWorkout).toContainText('Aug 1, 2026');
  await expectCalendarDay(page, `${SUNDAY}: workout pending`);
  await page.getByRole('button', { name: 'Start Workout', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/routines/${PREFERRED_ID}/session/(?!older-active$).+`));
  const sessions = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).sessions);
  expect(sessions).toHaveLength(122);
  expect(sessions.filter(session => session.status === 'active')).toEqual([
    expect.objectContaining({ date: SUNDAY, routine_id: PREFERRED_ID }),
    expect.objectContaining({ id: 'older-active', date: '2026-08-01' }),
  ]);
});
