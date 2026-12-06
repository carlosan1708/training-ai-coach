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
