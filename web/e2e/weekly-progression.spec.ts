import { expect, test } from '@playwright/test';
import type { DemoDb } from '../src/demo/db';
import type { SessionExercise } from '../src/types/routine';
import { enterDemo } from './helpers';

test.use({ timezoneId: 'America/Costa_Rica' });

test('weekly recap appears after seven days and lists the recorded and unfinished work', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-02T17:00:00Z') });
  await enterDemo(page);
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
      summary: 'Recorded workout', workout_recap: 'You logged squats and push-ups.', wins: [], focus_next_week: [],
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
  const done = review.getByRole('region', { name: 'What you did' });
  const pending = review.getByRole('region', { name: 'What was left unfinished' });
  await expect(review.getByText('You logged squats and push-ups.', { exact: true })).toBeVisible();
  await expect(done.getByText('Old squat name', { exact: true })).toBeVisible();
  await expect(done.getByText('Push-ups', { exact: true })).toBeVisible();
  await expect(done.getByText('Removed exercise', { exact: true })).toBeVisible();
  await expect(pending.getByText('Row', { exact: true })).toBeVisible();
  await expect(review.getByText('Added exercise', { exact: true })).toHaveCount(0);
  const after = await stored();
  expect(after.routines).toEqual(before.routines);
  expect(after.sessions).toEqual(before.sessions);
  expect(after.logs).toEqual(before.logs);
});
