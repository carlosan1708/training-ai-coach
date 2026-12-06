import { expect, test, type Page } from '@playwright/test';

async function openAccessHarness(page: Page, query = '') {
  const cloudRequests: string[] = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (/\.cloudfunctions\.net$|\.run\.app$|^(?:firestore|identitytoolkit|securetoken|firebasestorage)\.googleapis\.com$|^api\.openai\.com$/.test(url.hostname)) {
      cloudRequests.push(url.hostname);
      await route.abort('blockedbyclient');
    } else await route.continue();
  });
  await page.route('**/__access-routing-harness?*', route => route.fulfill({ contentType: 'text/html', body: `<html><body><div id="root"></div>
    <script type="module">import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;
    await import('/e2e/fixtures/access-routing-harness.tsx');</script></body></html>` }));
  await page.goto('/__access-routing-harness?' + query);
  return cloudRequests;
}

for (const status of ['pending', 'rejected']) {
  test(`a live owner grant leaves the ${status} screen without changing approval status`, async ({ page }) => {
    const cloudRequests = await openAccessHarness(page, 'status=' + status);
    const route = page.getByRole('status', { name: 'Current route', exact: true });
    await expect(route).toHaveText(status === 'rejected' ? '/rejected' : '/pending-approval');
    await page.getByRole('button', { name: 'Deliver owner role', exact: true }).click();
    await expect(route).toHaveText('/dashboard');
    await expect(page.getByRole('navigation', { name: 'Main navigation', exact: true })).toBeVisible();
    expect(cloudRequests).toEqual([]);
  });
}

test('a live approval unlocks the dashboard and revocation returns to pending', async ({ page }) => {
  await openAccessHarness(page);
  const route = page.getByRole('status', { name: 'Current route', exact: true });
  await expect(route).toHaveText('/pending-approval');
  await page.getByRole('button', { name: 'Deliver approval', exact: true }).click();
  await expect(route).toHaveText('/dashboard');
  await page.getByRole('button', { name: 'Deliver pending', exact: true }).click();
  await expect(route).toHaveText('/pending-approval');
});

test('pending and rejected screens follow live status changes', async ({ page }) => {
  await openAccessHarness(page);
  const route = page.getByRole('status', { name: 'Current route', exact: true });
  await expect(route).toHaveText('/pending-approval');
  await page.getByRole('button', { name: 'Deliver rejection', exact: true }).click();
  await expect(route).toHaveText('/rejected');
  await page.getByRole('button', { name: 'Deliver pending', exact: true }).click();
  await expect(route).toHaveText('/pending-approval');
});

test('new owners without a profile continue to onboarding', async ({ page }) => {
  await openAccessHarness(page, 'missingProfile=1');
  await page.getByRole('button', { name: 'Deliver owner role', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Current route', exact: true })).toHaveText('/onboarding');
});

test('an account switch waits for access belonging to the new user', async ({ page }) => {
  await openAccessHarness(page);
  await expect(page.getByRole('status', { name: 'Current route', exact: true })).toHaveText('/pending-approval');
  await page.getByRole('button', { name: 'Switch account', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Loading', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Deliver current account access', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Current route', exact: true })).toHaveText('/pending-approval');
});

test('a member can reveal the new PIN through the Spanish confirmation and close it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ui_language', 'es'));
  await openAccessHarness(page, 'pinProfile=1');
  await page.route('**/change_account_pin', route => route.fulfill({ json: { result: { changed: true } } }));
  const change = page.getByRole('button', { name: 'Cambiar PIN o contraseña', exact: true });
  await change.click();
  const dialog = page.getByRole('dialog', { name: 'Cambiar PIN o contraseña' });
  const newPin = dialog.getByLabel(/^PIN o contraseña nueva(?:\s*\*)?$/);
  await dialog.getByLabel('PIN o contraseña actual', { exact: true }).fill('5');
  await newPin.fill('7');
  await dialog.getByLabel(/^Confirma el PIN o la contraseña(?:\s*\*)?$/).fill('7');
  const show = dialog.getByRole('button', { name: 'Mostrar PIN o contraseña nueva' });
  await show.click();
  await expect(newPin).toHaveAttribute('type', 'text');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog.getByText('Se guardó tu nuevo PIN o contraseña.')).toBeVisible();
  await expect(newPin).toHaveAttribute('type', 'password');
  await show.click();
  await expect(newPin).toHaveValue('7');
  await expect(newPin).toHaveAttribute('type', 'text');
  await dialog.getByRole('button', { name: 'Ocultar PIN o contraseña nueva' }).click();
  await expect(newPin).toHaveAttribute('type', 'password');
  await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await change.click();
  await expect(newPin).toHaveValue('');
});
