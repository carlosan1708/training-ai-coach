import { test, expect } from '@playwright/test';
import { enterDemo, revealTrainingOptions, openWorkoutExercises, confirmWorkoutFinish, viewSavedWorkoutFromToday, completeWorkoutSets } from './helpers';

test.describe('workout routines', () => {
  test('routines list shows the seeded routines', async ({ page }) => {
    await enterDemo(page);
    await page.goto('/routines');
    await expect(page.getByText('Upper Body Strength')).toBeVisible();
    await expect(page.getByText('Lower Body Power')).toBeVisible();
    await expect(page.getByText('6 exercises').first()).toBeVisible();
  });

  test('create a routine, add a custom exercise, then delete the routine', async ({ page }) => {
    await enterDemo(page);
    await page.goto('/routines');

    // create
    await page.getByRole('button', { name: 'New Routine' }).click();
    await page.getByLabel('Routine name').fill('E2E Test Day');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.waitForURL('**/routines/**');
    await expect(page.getByText('E2E Test Day')).toBeVisible();

    // add a custom exercise (no network needed)
    await revealTrainingOptions(page);
    await page.getByRole('button', { name: 'Add exercise' }).click();
    await page.getByRole('button', { name: 'Add custom exercise' }).click();
    await page.getByLabel('Exercise name').fill('Farmer Carry');
    await page.getByLabel('Weight (kg)').fill('24');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Farmer Carry')).toBeVisible();
    await expect(page.getByText('3×10 · 24 kg')).toBeVisible();

    // Confirm deletion in the accessible in-app dialog.
    await page.goto('/routines');
    const card = page.locator('.MuiCard-root', { hasText: 'E2E Test Day' });
    await card.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText('E2E Test Day')).toHaveCount(0);
  });

  test('AI generates a legs routine with matched exercises', async ({ page }) => {
    await enterDemo(page);
    await page.goto('/routines');
    await page.getByRole('button', { name: 'Generate with AI' }).click();
    await page.getByLabel('Focus').fill('legs, 45 minutes');
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    await page.getByRole('button', { name: 'Approve and save', exact: true }).click();
    await page.waitForURL('**/routines/**', { timeout: 15_000 });
    await expect(page.getByText('AI Leg Day')).toBeVisible();
    await expect(page.getByText('Barbell Squat')).toBeVisible();
    await expect(page.getByText('Romanian Deadlift')).toBeVisible();
  });

  test('start an AI-adjusted session, log sets, add a set, finish', async ({ page }) => {
    await enterDemo(page);
    await page.goto('/routines');
    await page.getByText('Upper Body Strength').first().click();

    // progressive-overload history is seeded → progress + history visible
    await expect(page.getByText('Progress', { exact: true })).toBeVisible();
    await expect(page.getByText('Session history')).toBeVisible();

    await page.getByRole('checkbox', { name: 'Adjust this workout with AI', exact: true }).check();
    await page.getByRole('button', { name: /Start Workout/ }).click();
    await page.waitForURL('**/session/**', { timeout: 15_000 });
    const firstExercise = page.getByTestId('workout-exercise-toggle').first();
    await firstExercise.click();

    // AI plan applied: insight banner + per-exercise adjustment note
    await expect(page.getByText(/progressive overload/)).toBeVisible();
    await expect(page.getByText('All sets completed — load up').first()).toBeVisible();
    await expect(page.getByText(/Last time:/).first()).toBeVisible();

    // log the first three sets
    const sets = page.getByTestId('workout-set');
    await completeWorkoutSets(page, 3);
    await expect(page.getByText(`3 of ${await sets.count()} sets completed`, { exact: true })).toBeVisible();

    // add a set to the first exercise
    const before = await sets.count();
    if (await firstExercise.getAttribute('aria-expanded') === 'false') await firstExercise.click();
    await page.getByRole('button', { name: 'Add set' }).first().click();
    await expect(sets).toHaveCount(before + 1);

    // Finish opens the exact saved workout, expanded in global history.
    await page.getByRole('button', { name: 'Finish workout' }).click();
    await confirmWorkoutFinish(page);
    await viewSavedWorkoutFromToday(page);
    await page.waitForURL(/\/workout-history\?session=.+&saved=1$/, { timeout: 15_000 });
    await expect(page.getByText('Workout completed and saved. Your recorded sets are shown below.', { exact: true })).toBeVisible();
    const today = await page.evaluate(() => {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    });
    await expect(page.locator(`time[datetime="${today}"]`).first()).toBeVisible();
  });

  test('resume an in-progress session instead of starting a new one', async ({ page }) => {
    await enterDemo(page);
    await page.goto('/routines');
    await page.getByText('Lower Body Power').first().click();
    await page.getByRole('button', { name: /Start Workout/ }).click();
    await page.waitForURL('**/session/**', { timeout: 15_000 });
    await openWorkoutExercises(page);

    // leave mid-session, come back → the button offers to resume
    await page.goto('/routines');
    await page.getByText('Lower Body Power').first().click();
    await expect(page.getByRole('button', { name: /Resume workout/ })).toBeVisible();
  });
});
