import { type Locator, type Page, expect } from '@playwright/test';

/** Enter demo mode from the landing page, landing on the dashboard. */
export async function enterDemo(page: Page) {
  await page.goto('/');
  await page.getByText('Try the demo').click();
  await page.waitForURL('**/dashboard');
  await expect(page.getByText('Welcome, Alex!')).toBeVisible();
}

/** Wait for the dashboard's automatic write before taking a demo database snapshot. */
export async function waitForDemoWeeklyReport(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db') ?? '{}');
    return db.weekly_reports?.length ?? 0;
  })).toBeGreaterThan(0);
}

/** Existing recording/correction cases explicitly enter the secondary controls they exercise. */
export async function revealTrainingOptions(page: Page) {
  if (await page.getByRole('dialog').count()) return;
  if (new URL(page.url()).pathname.includes('/session/')) {
    await expect(page.getByTestId('workout-options')).toBeVisible();
    await openWorkoutExercises(page);
  }
  for (const testId of ['workout-options', 'exercise-options']) {
    for (const disclosure of await page.getByTestId(testId).all()) {
      if (await disclosure.getAttribute('open') === null) await disclosure.locator('summary').first().click();
    }
  }
}

export async function openWorkoutExercises(page: Page) {
  await expect(page.getByTestId('workout-options')).toBeVisible();
  for (const exercise of await page.getByTestId('workout-exercise-toggle').all()) {
    if (await exercise.getAttribute('aria-expanded') === 'false') await exercise.click();
  }
}

export async function completeWorkoutSets(scope: Page | Locator, count = Infinity) {
  const sets = scope.getByTestId('workout-set');
  await expect(sets.first()).toBeAttached();
  for (const row of (await sets.all()).slice(0, count)) {
    const toggle = row.locator('xpath=ancestor::section[1]').getByTestId('workout-exercise-toggle');
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    await row.getByRole('checkbox').check();
  }
}

export async function confirmWorkoutFinish(page: Page) {
  const confirmation = page.getByRole('button', { name: /^(Finish and save|Terminar y guardar)$/ });
  if (await confirmation.isVisible()) await confirmation.click();
}

export async function viewSavedWorkoutFromToday(page: Page) {
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole('link', { name: /^(View sets and details|Ver series y detalles)$/ }).click();
}

/** 1×1 red PNG for file-upload flows. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
