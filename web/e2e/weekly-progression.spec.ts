import { expect, test } from '@playwright/test';
import type { DemoDb } from '../src/demo/db';
import type { SessionExercise } from '../src/types/routine';
import { enterDemo, waitForDemoWeeklyReport } from './helpers';

test.use({ timezoneId: 'America/Costa_Rica' });

test('routine cards recommend progression only with two comparable logged workouts', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-02T17:00:00Z') });
  await enterDemo(page);
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    const routine = { id: 'weekly-advice', name: 'Weekly advice', exercises: [
      { id: 'press', name: 'Practice press', sets: 2, reps: 8, load_basis: 'total' as const },
      { id: 'push-ups', name: 'Push-ups', sets: 2, reps: 8 },
      { id: 'row', name: 'Practice row', sets: 2, reps: 8, load_basis: 'total' as const },
      { id: 'pull', name: 'Assisted pull-up', sets: 2, reps: 8, load_basis: 'total' as const },
      { id: 'plank', name: 'Plank', sets: 2, reps: 0, duration_sec: 30 },
      { id: 'new', name: 'New exercise', sets: 2, reps: 8 },
    ] };
    data.routines = [routine];
    data.sessions = ['2026-11-23', '2026-11-30'].map((date, index) => ({
      id: date, date, routine_id: routine.id, routine_name: routine.name, status: 'completed',
      exercises: routine.exercises.slice(0, -1).map(exercise => ({
        name: exercise.name, routine_exercise_id: exercise.id, target_sets: 2, target_reps: exercise.reps,
        ...(exercise.load_basis ? { load_basis: exercise.load_basis, load_basis_confirmed: true } : {}),
        sets: Array.from({ length: 2 }, () => ({ reps: exercise.reps, weight_kg: exercise.load_basis ? 40 : 0,
          done: exercise.id !== 'row' || index === 0, ...(exercise.duration_sec ? { duration_sec: exercise.duration_sec } : {}) })),
      })),
    }));
    localStorage.setItem('tac_demo_db', JSON.stringify(data));
  });
  await page.goto('/routines/weekly-advice');
  const card = (name: string) => page.locator('.MuiCard-root')
    .filter({ has: page.getByRole('button', { name: `Replace ${name}`, exact: true }) });
  const weight = 'Try a little more weight';
  const reps = 'Try one more rep per set';
  await expect(card('Practice press').getByText(weight, { exact: true })).toBeVisible();
  await expect(card('Push-ups').getByText(reps, { exact: true })).toBeVisible();
  await expect(page.getByText(weight, { exact: true })).toHaveCount(1);
  await expect(page.getByText(reps, { exact: true })).toHaveCount(1);

  await page.clock.setSystemTime(new Date('2026-12-08T17:00:00Z'));
  await page.reload();
  await expect(card('Practice press')).toBeVisible();
  await expect(page.getByText(weight, { exact: true })).toHaveCount(0);
  await expect(page.getByText(reps, { exact: true })).toHaveCount(0);
});

test('weekly recap stays short after seven days and keeps workout details one tap away', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.clock.install({ time: new Date('2026-12-02T17:00:00Z') });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb);
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    const exercise = (id: string, name: string, weight: number, done = true): SessionExercise => ({
      routine_exercise_id: id, name, target_sets: 2, target_reps: 8, target_weight_kg: weight,
      ...(weight > 0 ? { load_basis: 'total', load_basis_confirmed: true } : {}),
      sets: [{ reps: 8, done, weight_kg: weight }, { reps: 8, done, weight_kg: weight }],
    });
    const routine = { id: 'weekly-sample', name: 'Weekly sample', exercises: [
      { id: 'squat', name: 'New squat name', previous_names: ['Old squat name'], sets: 2, reps: 8, load_basis: 'total' as const },
      { id: 'pushups', name: 'Push-ups', sets: 2, reps: 8 },
      { id: 'row', name: 'Row', sets: 2, reps: 8, load_basis: 'total' as const },
      { id: 'new', name: 'Added exercise', sets: 2, reps: 8 },
    ] };
    data.profile.preferred_routine_id = routine.id;
    data.routines = [routine];
    data.sessions = ['2026-11-26', '2026-11-29', '2026-12-02'].map((date, index) => ({
      id: `sample-${index}`, routine_id: routine.id, routine_name: routine.name, date,
      status: index === 2 ? 'active' : 'completed',
      exercises: [exercise('squat', 'Old squat name', 40), exercise('pushups', 'Push-ups', 0),
        exercise('row', 'Row', 35, index !== 1), exercise('removed', 'Removed exercise', 30)],
    }));
    data.weekly_reports = [{ week_start: '2026-11-27', week_end: '2026-12-03', headline: 'Workout report',
      summary: 'Recorded workout', workout_recap: 'Previous technical recap.', wins: [], focus_next_week: [],
      stats: { week_start: '2026-11-27', week_end: '2026-12-03', sessions: 1, routines_done: [routine.name],
        total_volume_kg: 0, prev_volume_kg: 0 } }];
    localStorage.setItem('tac_demo_db', JSON.stringify(data));
  });
  const before = await stored();
  await page.reload();
  const review = page.getByRole('region', { name: 'Weekly recap' });
  await expect(page.getByRole('heading', { name: 'Weekly sample' })).toBeVisible();
  await expect(review).toHaveCount(0);
  await page.clock.setSystemTime(new Date('2026-12-03T17:00:00Z'));
  await page.reload();
  await expect(review.getByText('You logged one workout and had some exercises left. Every workout counts!', { exact: true })).toBeVisible();
  await expect(review.getByText('Previous technical recap.', { exact: true })).toHaveCount(0);
  await expect(review.getByText('Row', { exact: true })).toBeHidden();
  await review.getByText('See exercises', { exact: true }).click();
  const done = review.getByRole('region', { name: 'What you did' });
  const pending = review.getByRole('region', { name: 'What was left unfinished' });
  await expect(done.getByText('Old squat name', { exact: true })).toBeVisible();
  await expect(done.getByText('Push-ups', { exact: true })).toBeVisible();
  await expect(done.getByText('Removed exercise', { exact: true })).toBeVisible();
  await expect(pending.getByText('Row', { exact: true })).toBeVisible();
  await expect(review.getByText('Added exercise', { exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    data.weekly_reports![0].workout_recap = 'You got your push-ups in this week. Keep it up!';
    data.weekly_reports![0].workout_recap_language = 'en';
    localStorage.setItem('tac_demo_db', JSON.stringify(data));
  });
  await page.reload();
  await expect(review.getByText('You got your push-ups in this week. Keep it up!', { exact: true })).toBeVisible();
  await expect(review.getByText('Row', { exact: true })).toBeHidden();
  await page.clock.setSystemTime(new Date('2026-12-04T17:00:00Z'));
  await page.reload();
  await expect(review.getByText('You got your push-ups in this week. Keep it up!', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    data.profile.ui_language = 'es';
    localStorage.setItem('tac_demo_db', JSON.stringify(data));
    localStorage.setItem('ui_language', 'es');
  });
  await page.reload();
  const spanishReview = page.getByRole('region', { name: 'Resumen semanal' });
  await expect(spanishReview.getByText('Registraste un entreno y quedaron ejercicios pendientes. ¡Cada entreno cuenta!', { exact: true })).toBeVisible();
  await expect(spanishReview.getByText('Ver ejercicios', { exact: true })).toBeVisible();
  const after = await stored();
  expect(after.routines).toEqual(before.routines);
  expect(after.sessions).toEqual(before.sessions);
  expect(after.logs).toEqual(before.logs);
});
