import { expect, test } from '@playwright/test';
import { enterDemo } from './helpers';

test('visitors can read the policy and request account deletion without signing in', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Privacy Policy' }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('heading', { name: 'Privacy Policy', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'aicoach080@gmail.com' })).toHaveAttribute('href', 'mailto:aicoach080@gmail.com');
  await expect(page.getByText(/OpenAI processes the content/)).toBeVisible();
  await page.getByRole('link', { name: 'Delete account and data' }).click();
  await expect(page).toHaveURL(/\/delete-account$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Delete account and data', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Request deletion by email' })).toHaveAttribute(
    'href', 'mailto:aicoach080@gmail.com?subject=AI%20Coach%20CR%20account%20deletion%20request',
  );
});

test('the signed-in profile links to the public pages in Spanish', async ({ page }) => {
  await enterDemo(page);
  await page.goto('/profile');
  const privacyLinks = page.getByRole('navigation', { name: 'Privacy and account' });
  await expect(privacyLinks.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
  await privacyLinks.getByRole('link', { name: 'Delete account and data' }).click();
  await expect(page.getByRole('heading', { name: 'Delete account and data', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Language', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Español' }).click();
  await expect(page.getByRole('heading', { name: 'Eliminar cuenta y datos', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Política de privacidad' }).click();
  await expect(page.getByRole('heading', { name: 'Política de privacidad', level: 1 })).toBeVisible();
});
