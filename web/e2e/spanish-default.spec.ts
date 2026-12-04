import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] }, locale: 'en-US' });

test('a fresh browser opens in Spanish and remembers an explicit language change', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Probar la demo' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await page.getByRole('button', { name: 'Idioma', exact: true }).click();
  await page.getByRole('menuitem', { name: 'English' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
