import { expect, test } from '@playwright/test';
import type { DemoDb } from '../src/demo/db';
import { enterDemo } from './helpers';

test('plan uses the selected goal and time and waits for approval after an exercise replacement', async ({ page }) => {
  await enterDemo(page);
  await page.goto('/routines');
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb);
  const before = await stored();
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  await page.getByRole('combobox', { name: 'Training Goal' }).click();
  await page.getByRole('option', { name: /endurance/i }).click();
  await page.getByRole('combobox', { name: 'Training Days Per Week' }).click();
  await page.getByRole('option', { name: '2', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Minutes per session' }).fill('20');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review your training plan' });
  await expect(review.getByText('This is a draft.', { exact: false })).toBeVisible();
  await expect(review.getByText('2 days per week · 20 min per session', { exact: true }).first()).toBeVisible();
  await expect(review.getByText(/Weight · .* kg · \d{4}-\d{2}-\d{2}/)).toBeVisible();
  expect((await stored()).routines).toEqual(before.routines);

  await review.getByRole('region', { name: 'Day 1', exact: true }).getByRole('button', { name: 'Replace Barbell Squat', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Replace exercise' });
  await picker.getByRole('combobox').fill('Synthetic step-up');
  await picker.getByRole('button', { name: /Add custom/ }).click();
  await page.getByRole('dialog', { name: 'Custom exercise' }).getByRole('button', { name: 'Save', exact: true }).click();
  const firstDay = review.getByRole('region', { name: 'Day 1', exact: true });
  const replacement = firstDay.locator('.MuiCard-root').filter({ hasText: 'Synthetic step-up' });
  await expect(replacement.getByText('2×12', { exact: true })).toBeVisible();
  await replacement.getByRole('button', { name: 'Move down', exact: true }).click();
  await expect(firstDay.locator('.MuiCard-root').nth(1)).toContainText('Synthetic step-up');
  expect((await stored()).routines).toEqual(before.routines);

  await review.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page).toHaveURL(/\/routines\/[^/]+$/);
  await expect(page.getByText('Synthetic step-up', { exact: true })).toBeVisible();
  const after = await stored();
  expect(after.routines).toHaveLength(before.routines.length + 1);
  expect(after.routines[0].training_plan).toEqual({ goal: 'endurance', days_per_week: 2, minutes_per_session: 20 });
  expect(after.routines[0].days).toHaveLength(2);
  expect(after.routines[0].days?.[0].exercises[1].name).toBe('Synthetic step-up');
  expect(after.routines.slice(1)).toEqual(before.routines);
  expect(after.sessions).toEqual(before.sessions);
  expect(after.logs).toEqual(before.logs);
});

test('a focused plan and its blank replacement search both keep the upper-chest emphasis on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 660 });
  await page.route('https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json', route =>
    route.fulfill({ json: [
      { id: 'Dumbbell_Bench_Press', name: 'Dumbbell Bench Press', primaryMuscles: ['chest'],
        instructions: [], images: ['Dumbbell_Bench_Press/0.jpg'] },
      { id: 'Incline_Dumbbell_Press', name: 'Incline Dumbbell Press', primaryMuscles: ['chest'],
        instructions: [], images: ['Incline_Dumbbell_Press/0.jpg'] },
    ] }));
  await page.route('https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/**', route =>
    route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' }));
  await enterDemo(page);
  await page.goto('/routines');
  const original = await page.evaluate(() => localStorage.getItem('tac_demo_db'));
  await page.getByRole('button', { name: 'Generate with AI', exact: true }).click();
  await page.getByRole('textbox', { name: 'Focus', exact: true }).fill('Upper chest');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review your training plan' });
  const day = review.getByRole('region', { name: 'Day 1', exact: true });
  const target = day.locator('.MuiCard-root').first();
  await expect(target.getByText('Incline Dumbbell Bench Press', { exact: true })).toBeVisible();
  await expect(target.locator('img')).toHaveAttribute('src', /Incline_Dumbbell_Press\/0\.jpg$/);
  await expect(target.getByText('upper chest', { exact: true })).toBeVisible();
  await target.getByRole('button', { name: 'Replace Incline Dumbbell Bench Press', exact: true }).click();
  await page.getByRole('dialog', { name: 'Replace exercise', exact: true })
    .getByRole('button', { name: 'Find an alternative with AI', exact: true }).click();
  const alternatives = page.getByRole('dialog', { name: 'Exercise alternatives', exact: true });
  await expect(alternatives.getByRole('textbox')).toHaveValue('');
  await alternatives.getByRole('button', { name: 'Suggest alternative', exact: true }).click();
  await expect(alternatives.getByRole('heading', { name: 'Incline Machine Chest Press', exact: true })).toBeVisible();
  await expect(alternatives.getByRole('radio', { name: 'Low-to-High Cable Fly', exact: true })).toBeVisible();
  await expect(alternatives.getByRole('button', { name: 'Review exercise', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => localStorage.getItem('tac_demo_db'))).toBe(original);
});
