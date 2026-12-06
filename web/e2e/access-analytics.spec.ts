import { expect, test, type Page } from '@playwright/test';

async function openOwnerSpace(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await page.waitForURL('**/dashboard');
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'A stronger community' })).toBeVisible();
}
async function invite(page: Page, email: string, language = 'English') {
  await page.getByRole('button', { name: 'Invite someone', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email address', { exact: true }).fill(email);
  const picker = dialog.getByRole('combobox', { name: 'Invitation language' });
  await expect(picker).toHaveText('Español');
  if (language === 'English') {
    await picker.click();
    await page.getByRole('option', { name: language }).click();
  }
  await dialog.getByRole('button', { name: 'Create & send invitation' }).click();
  const field = dialog.getByLabel('Private invitation link');
  await expect(field).toBeVisible();
  const link = await field.inputValue();
  await expect(dialog.getByText('Test invitation captured.', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  return link;
}

test('owner overview shows metadata and pending access decisions persist', async ({ page }) => {
  await openOwnerSpace(page);
  await expect(page.getByText('Active today', { exact: true })).toBeVisible();
  await expect(page.getByText('Personal health details and chat content stay private.', { exact: false })).toBeVisible();
  await page.getByRole('tab', { name: 'People', exact: true }).click();
  await page.getByLabel('Find a person').fill('Jordan');
  await page.getByRole('button', { name: 'Approve access', exact: true }).click();
  await expect(page.getByText('Approved', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'People', exact: true }).click();
  await page.getByLabel('Find a person').fill('Jordan');
  await expect(page.getByText('Approved', { exact: true })).toBeVisible();
});

test('invitation resend replaces the link and revocation persists', async ({ page }) => {
  await openOwnerSpace(page);
  const first = await invite(page, 'friend@example.test');
  await page.getByRole('tab', { name: 'Invitations', exact: true }).click();
  await page.getByRole('button', { name: 'Resend & get link', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Private invitation link')).toBeVisible();
  expect(await dialog.getByLabel('Private invitation link').inputValue()).not.toEqual(first);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(page.getByText('Revoked', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Invitations', exact: true }).click();
  await expect(page.getByText('Revoked', { exact: true })).toBeVisible();
});

test('the administrator opens the selected person’s profile without switching accounts', async ({ page }) => {
  await openOwnerSpace(page);
  await page.getByRole('tab', { name: 'People', exact: true }).click();
  await page.getByLabel('Find a person').fill('Sam');
  await page.getByRole('button', { name: 'View profile', exact: true }).click();
  const profile = page.getByRole('dialog', { name: 'Sam Rivera' });
  await expect(profile.getByText('sam@example.test', { exact: true })).toBeVisible();
  await expect(profile.getByText('Training goal', { exact: true })).toBeVisible();
  await profile.getByRole('combobox', { name: 'Person’s records' }).click();
  await page.getByRole('option', { name: 'Workouts and sets', exact: true }).click();
  await expect(profile.getByText('There are no records in this section.')).toBeVisible();
  await profile.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole('button', { name: 'Create profile without email', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Create profile without email' });
  await expect(create.getByLabel('Person’s name')).toBeVisible();
  await expect(create.getByLabel('Email address')).toHaveCount(0);
  await create.getByLabel('Person’s name').fill('Sample member');
  await create.getByLabel(/^Username/).fill('sample-member');
  await create.getByLabel(/^New PIN or password/).fill('7');
  const confirmation = create.getByLabel(/^Confirm new PIN or password(?:\s*\*)?$/);
  await confirmation.fill('Mismatching-99');
  await expect(create.getByRole('button', { name: 'Save access' })).toBeDisabled();
  await confirmation.fill('7');
  await expect(create.getByRole('button', { name: 'Save access' })).toBeEnabled();
});

test('the administrator confirms account deletion and the person stays off the people list', async ({ page }) => {
  await openOwnerSpace(page);
  await page.getByRole('tab', { name: 'People', exact: true }).click();
  await page.getByLabel('Find a person').fill('Jordan');
  await page.getByRole('button', { name: 'Delete account', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete Jordan Taylor’s account?' });
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('Jordan Taylor', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete account', exact: true }).click();
  await expect(confirm.getByText(/Saved training records are kept/)).toBeVisible();
  await confirm.getByRole('button', { name: 'Delete account', exact: true }).click();
  await expect(page.getByText('The account for Jordan Taylor was deleted.')).toBeVisible();
  await expect(page.getByText('Jordan Taylor', { exact: true })).toHaveCount(0);
  await page.reload();
  await page.getByRole('tab', { name: 'People', exact: true }).click();
  await page.getByLabel('Find a person').fill('Jordan');
  await expect(page.getByText('No people match your search.')).toBeVisible();
});

test('PIN sign-in submits from a phone without an invitation and reports rejected credentials', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const requests: unknown[] = [];
  const tokenExchanges: string[] = [];
  await page.route(/accounts:signInWithCustomToken/, route => {
    tokenExchanges.push(route.request().url());
    return route.abort();
  });
  await page.route('**/sign_in_with_pin', route => {
    requests.push(route.request().postDataJSON().data);
    return route.fulfill({ status: 401, json: { error: { status: 'UNAUTHENTICATED', message: 'Synthetic refusal' } } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in with username and PIN' }).click();
  const username = page.getByLabel('Username', { exact: true });
  await expect(username).toBeFocused();
  await username.fill('7272');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await page.getByLabel('PIN or password', { exact: true }).fill('004185639702');
  await page.getByLabel('PIN or password', { exact: true }).press('Enter');
  await expect(page.getByRole('alert')).toContainText('Check your username and PIN');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
  expect(requests).toEqual([{ username: '7272', pin: '004185639702' }]);
  expect(tokenExchanges).toEqual([]);
});

for (const remember of [true, false]) {
  test(remember ? 'PIN sign-in remembers this device by default' : 'PIN sign-in can use only the current browser session', async ({ page }) => {
    const uid = 'existing-pin-participant';
    const customToken = 'synthetic-custom-token';
    const issuedAt = Math.floor(Date.now() / 1000);
    const claims = Buffer.from(JSON.stringify({
      sub: uid, iat: issuedAt, exp: issuedAt + 3600, firebase: { sign_in_provider: 'custom' },
    })).toString('base64url');
    const idToken = `eyJhbGciOiJub25lIn0.${claims}.synthetic-signature`;
    const signIns: unknown[] = [];
    const exchanges: unknown[] = [];
    await page.route(/firestore\.googleapis\.com|securetoken\.googleapis\.com/, route => route.abort());
    await page.route('**/sign_in_with_pin', route => {
      signIns.push(route.request().postDataJSON().data);
      return route.fulfill({ json: { result: { token: customToken } } });
    });
    await page.route(/accounts:signInWithCustomToken/, route => {
      exchanges.push(route.request().postDataJSON());
      return route.fulfill({ json: { localId: uid, idToken, refreshToken: 'synthetic-refresh-token', expiresIn: '3600' } });
    });
    await page.route(/accounts:lookup/, route => route.fulfill({
      json: { users: [{ localId: uid, displayName: 'Existing participant' }] },
    }));

    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in with username and PIN' }).click();
    await page.getByLabel('Username', { exact: true }).fill('  Existing.Participant  ');
    await page.getByLabel('PIN or password', { exact: true }).fill('0');
    const rememberDevice = page.getByRole('checkbox', { name: 'Remember on this device' });
    await expect(rememberDevice).toBeChecked();
    if (!remember) await rememberDevice.uncheck();
    await Promise.all([
      page.waitForURL('**/dashboard'),
      page.getByRole('button', { name: 'Sign in', exact: true }).click(),
    ]);

    expect(signIns).toEqual([{ username: 'existing.participant', pin: '0' }]);
    expect(exchanges).toEqual([{ token: customToken, returnSecureToken: true }]);
    await expect.poll(() => page.evaluate(() => ({
      saved: JSON.parse(localStorage.getItem('tac_pin_sign_in') ?? 'null'),
      localSession: Object.keys(localStorage).some(key => key.startsWith('firebase:authUser:')),
      tabSession: Object.keys(sessionStorage).some(key => key.startsWith('firebase:authUser:')),
    }))).toEqual({
      saved: remember ? { remember, username: 'existing.participant' } : { remember },
      localSession: remember, tabSession: !remember,
    });
  });
}

test('a remembered username is prefilled and can be forgotten from the PIN sign-in form', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('tac_pin_sign_in')) {
      localStorage.setItem('tac_pin_sign_in', JSON.stringify({ remember: true, username: 'sample-member' }));
    }
  });
  await page.goto('/');
  await expect(page.getByLabel('Username', { exact: true })).toHaveValue('sample-member');
  await expect(page.getByLabel('PIN or password', { exact: true })).toHaveValue('');
  await page.getByRole('checkbox', { name: 'Remember on this device' }).uncheck();
  await page.reload();
  await page.getByRole('button', { name: 'Sign in with username and PIN' }).click();
  await expect(page.getByLabel('Username', { exact: true })).toHaveValue('');
  await expect(page.getByRole('checkbox', { name: 'Remember on this device' })).not.toBeChecked();
});

test('a matching signed-in account can accept its invitation', async ({ page }) => {
  await openOwnerSpace(page);
  const link = await invite(page, 'demo@training-ai-coach.app');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: "You're in. Let's make progress." })).toBeVisible();
  await expect(page).toHaveURL(/\/invite$/);
  await page.getByRole('button', { name: "Let's get started" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('a Spanish invitation opens its welcome in Spanish for an English browser', async ({ page }) => {
  await openOwnerSpace(page);
  const link = await invite(page, 'demo@training-ai-coach.app', 'Español');
  expect(new URLSearchParams(new URL(link).hash.slice(1)).get('lang')).toBe('es');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Ya estás dentro. Vamos paso a paso.' })).toBeVisible();
  await expect(page).toHaveURL(/\/invite$/);
});

test('wrong-email invitation explains how to switch accounts', async ({ page }) => {
  await openOwnerSpace(page);
  const link = await invite(page, 'other@example.test');
  await page.goto(link);
  await expect(page.getByText('This invitation belongs to another email.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use a different account' })).toBeVisible();
});
