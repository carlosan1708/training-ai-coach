import { expect, test } from '@playwright/test';
import type { DemoDb } from '../src/demo/db';
import type { SessionExercise, WorkoutSession } from '../src/types/routine';
import { enterDemo, waitForDemoWeeklyReport } from './helpers';

test.use({ timezoneId: 'America/Costa_Rica', viewport: { width: 360, height: 800 } });

test('points follow saved exercises across the full history, changes and workout completion', async ({ page }) => {
  await page.route(/\/src\/firebase\/firestore\.ts(?:\?t=\d+)?$/, route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/firestore.ts?pointsActual';
    import { updateWorkoutSession as update } from '/src/firebase/firestore.ts?pointsActual';
    export async function updateWorkoutSession(...args) {
      if (window.delayPointsSave) await new Promise(resolve => setTimeout(resolve, 1200));
      return update(...args);
    }` }));
  await page.clock.install({ time: new Date('2026-12-04T17:00:00Z') });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    const routine = { id: 'points-plan', name: 'Points workout', exercises: [
      { id: 'press', name: 'Bench Press', sets: 2, reps: 10 },
    ] };
    const logged = (name: string, done = true): SessionExercise => ({
      name, target_sets: 1, target_reps: 10, sets: [{ reps: 10, done, weight_kg: 0 }],
    });
    const workout = (id: string, date: string, exercises: SessionExercise[], status: WorkoutSession['status'] = 'completed'): WorkoutSession => ({
      id, date, exercises, status, routine_id: routine.id, routine_name: routine.name,
    });
    const retained: SessionExercise = { ...logged('Original exercise'), target_sets: 2, exercise_substitution: {
      request_id: 'synthetic-substitution', role: 'retained', permanent: false, source: { name: 'Original exercise', target_sets: 2 },
    } };
    const press = { ...logged('Bench Press', false), target_sets: 2,
      sets: Array.from({ length: 2 }, () => ({ reps: 10, weight_kg: 0, done: false })) };
    db.profile.preferred_routine_id = routine.id;
    db.routines = [routine];
    db.sessions = [
      workout('archive', '2024-01-01', [
        ...Array.from({ length: 18 }, (_, index) => logged(`Completed exercise ${index}`)),
        logged('Pending exercise', false), retained,
      ]),
      workout('old-draft', '2024-01-02', [logged('Old draft exercise')], 'active'),
      ...Array.from({ length: 101 }, (_, index) => workout(`archived-${index}`, '2025-01-01', [])),
      workout('current', '2026-12-04', [press], 'active'),
    ];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });

  const total = page.getByRole('region', { name: 'Your points', exact: true });
  const progress = total.getByRole('progressbar');
  const session = '/routines/points-plan/session/current';
  const notice = page.getByText('+5 points', { exact: true });
  const viewPoints = async (count: number, level: number, value: number) => {
    await page.goto('/dashboard');
    await expect(total.getByText(`${count} points`, { exact: true })).toBeVisible();
    await expect(total.getByText(`Level ${level}`, { exact: true })).toBeVisible();
    await expect(progress).toHaveAttribute('aria-valuenow', String(value));
  };

  await viewPoints(95, 1, 95);
  const recap = page.getByRole('region', { name: 'Weekly recap', exact: true });
  await expect(recap).toBeVisible();
  expect(await recap.evaluate(element => element.nextElementSibling?.textContent)).toContain('Your points');

  const openSets = async () => {
    await page.goto(session);
    await page.getByRole('button', { name: 'Bench Press', exact: true }).click();
    return page.getByTestId('workout-set').getByRole('checkbox');
  };
  let sets = await openSets();
  await sets.nth(0).check();
  await expect(notice).toHaveCount(0);
  await page.getByRole('button', { name: 'Bench Press', exact: true }).click();
  await sets.nth(1).check();
  await expect(notice).toBeVisible();
  await expect(notice).toBeHidden();
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await viewPoints(100, 2, 0);

  sets = await openSets();
  await expect(notice).toHaveCount(0);
  await sets.nth(1).uncheck();
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await viewPoints(95, 1, 95);

  sets = await openSets();
  await page.evaluate(() => { (window as Window & { delayPointsSave?: boolean }).delayPointsSave = true; });
  await sets.nth(1).check();
  await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('button', { name: 'Today', exact: true }).click();
  await expect(total.getByText('100 points', { exact: true })).toBeVisible();

  sets = await openSets();
  await expect(sets.nth(1)).toBeChecked();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await viewPoints(100, 2, 0);
});
