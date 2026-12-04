import { expect, test } from '@playwright/test';
import type { DemoDb } from '../src/demo/db';
import type { SessionExercise } from '../src/types/routine';
import { enterDemo } from './helpers';

test.use({ timezoneId: 'America/Costa_Rica' });

test('weekly review unlocks after seven days and reads only the current, completed exercises', async ({ page }) => {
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
    localStorage.setItem('tac_demo_db', JSON.stringify(data));
  });
  const before = await stored();
  await page.reload();
  const review = page.getByRole('region', { name: 'Weekly progression' });
  await expect(review.getByText(/Your first review appears seven days/)).toBeVisible();
  await expect(review.getByText('Increase weight', { exact: true })).toHaveCount(0);
  await page.clock.setSystemTime(new Date('2026-12-03T17:00:00Z'));
  await page.reload();
  await expect(review.getByText('New squat name', { exact: true })).toBeVisible();
  await expect(review.getByText('Increase weight', { exact: true })).toBeVisible();
  await expect(review.getByText('Increase reps', { exact: true })).toBeVisible();
  await expect(review.getByText('Hold steady', { exact: true })).toBeVisible();
  await expect(review.getByText('More data needed', { exact: true })).toBeVisible();
  await expect(review.getByText('Removed exercise')).toHaveCount(0);
  const after = await stored();
  expect(after.routines).toEqual(before.routines);
  expect(after.sessions).toEqual(before.sessions);
  expect(after.logs).toEqual(before.logs);
});
