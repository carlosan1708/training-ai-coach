import { expect, test, type Page } from '@playwright/test';
import { enterDemo, waitForDemoWeeklyReport } from './helpers';

test.use({ viewport: { width: 360, height: 800 }, timezoneId: 'America/Costa_Rica' });

const savedAvatar = (page: Page) => page.evaluate(() =>
  JSON.parse(localStorage.getItem('tac_demo_db')!).profile.training_avatar ?? null);

test('Your profile changes the avatar without saving the form and Today uses the same preference', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-04T17:00:00Z') });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  const originalForm = await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.profile.training_avatar = { avatar_id: 'hombre-55-69', level: 7, accepted_through: '2026-12-03' };
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
    const form = { ...db.profile };
    delete form.training_avatar;
    return form;
  });
  await page.reload();
  await page.getByRole('button', { name: 'Your account', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Your profile', exact: true }).click();
  const selector = page.getByRole('combobox', { name: 'Training avatar' });
  await expect(selector).toHaveValue('hombre-55-69');
  await expect(selector.locator('option:not(:disabled)')).toHaveCount(8);
  await selector.focus();
  await expect(selector).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await expect(page.getByRole('img', { name: 'Man, 55–69, level 7' })).toBeVisible();
  const name = page.getByLabel('Full Name');
  await name.fill('Alex Avatar Draft');
  await selector.selectOption('mujer-70-mas');
  const updated = { avatar_id: 'mujer-70-mas', level: 7, accepted_through: '2026-12-03' };
  await expect.poll(() => savedAvatar(page)).toMatchObject(updated);
  await expect(name).toHaveValue('Alex Avatar Draft');
  const { training_avatar: persistedAvatar, ...persistedForm } = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('tac_demo_db')!).profile);
  expect(persistedAvatar).toMatchObject(updated);
  expect(persistedForm).toEqual(originalForm);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Your profile is up to date.', { exact: true })).toBeVisible();
  expect(await savedAvatar(page)).toMatchObject(updated);

  await page.getByRole('button', { name: 'Today', exact: true }).click();
  const card = page.getByRole('region', { name: 'Your points', exact: true });
  await expect(card.getByRole('img')).toHaveAccessibleName('Woman, 70+, level 7');
  await page.reload();
  await expect(card.getByRole('combobox', { name: 'Training avatar' })).toHaveValue('mujer-70-mas');
  await page.getByText('More options', { exact: true }).click();
  await page.getByRole('button', { name: 'Regenerate' }).click();
  await expect(page.getByRole('region', { name: 'Weekly avatar suggestion' }).getByRole('img'))
    .toHaveAccessibleName('Woman, 70+, level 7');
  await page.getByRole('button', { name: 'Your account', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Your profile', exact: true }).click();
  await expect(selector).toHaveValue('mujer-70-mas');
  await expect(name).toHaveValue('Alex Avatar Draft');
});

test('the dashboard selector opens all eight original sheets and keeps the identity on reload', async ({ page }) => {
  await enterDemo(page);
  const card = page.getByRole('region', { name: 'Your points', exact: true });
  const selector = card.getByRole('combobox', { name: 'Training avatar' });
  await expect(selector).toBeEnabled();
  await selector.focus();
  await expect(selector).toBeFocused();
  for (const style of ['hombre', 'mujer']) {
    for (const band of ['20-34', '35-54', '55-69', '70-mas']) {
      const id = `${style}-${band}`;
      await selector.selectOption(id);
      const image = card.getByRole('img');
      await expect(image).toHaveAttribute('src', `/avatars/${id}.jpg`);
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
        .toEqual([1983, 793]);
      await expect.poll(() => savedAvatar(page)).toMatchObject({ avatar_id: id });
    }
  }
  await page.reload();
  await expect(selector).toHaveValue('mujer-70-mas');
  await expect(card.getByRole('img')).toHaveAccessibleName(/Woman, 70\+, level/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test('the offline weekly report previews compatible readings and only changes the profile on Apply', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-04T17:00:00Z') });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.profile.age = 72;
    db.profile.biological_sex = 'female';
    const session = db.sessions[0];
    const exercise = session.exercises[0];
    db.sessions = [{ ...session, date: '2020-01-01', exercises: Array.from({ length: 40 }, (_, index) => ({
      ...exercise, name: `Synthetic exercise ${index}`, sets: [{ ...exercise.sets[0], done: true }],
    })) }];
    db.weekly_reports = [];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });

  await page.reload();
  const report = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  const card = page.getByRole('region', { name: 'Your points', exact: true });
  const disclosure = page.getByText('More options', { exact: true });
  await disclosure.click();
  await expect(card.getByRole('img')).toHaveAccessibleName('Man, 70+, level 3');
  await expect(report.getByRole('img')).toHaveAccessibleName('Man, 70+, level 3');
  expect(await savedAvatar(page)).toBeNull();
  await report.getByRole('button', { name: 'Keep current' }).click();
  await expect(report.getByRole('status')).toHaveText('Current avatar kept.');
  expect(await savedAvatar(page)).toBeNull();
  await page.reload();
  await disclosure.click();
  await expect(report.getByRole('status')).toHaveText('Current avatar kept.');

  await page.getByRole('combobox', { name: 'Training avatar' }).selectOption('mujer-20-34');
  await expect.poll(() => savedAvatar(page)).toMatchObject({ avatar_id: 'mujer-20-34' });
  await expect(report).toHaveCount(0);

  await page.evaluate(() => {
    const entry = (day: string, muscle: number, fat: number) => ({
      id: day, measured_at: day, source_name: 'Synthetic scale', method: 'bia', metrics: [
        { key: 'muscle_mass_kg', value: muscle, unit: 'kg', label: 'Muscle' },
        { key: 'body_fat_pct', value: fat, unit: '%', label: 'Fat' },
      ],
    });
    localStorage.setItem('tac_demo_measurements_v1', JSON.stringify({
      entries: [entry('2026-12-02', 30, 24), entry('2026-12-04', 31, 24)],
      removed: [], jobs: [], revision: 1, requests: {},
    }));
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.profile.training_avatar.level = 5;
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  await disclosure.click();
  await page.getByRole('button', { name: 'Regenerate' }).click();
  const preview = report.getByRole('img', { name: 'Woman, 20–34, level 6' });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveCSS('top', /^-/);
  await expect(preview).toHaveCSS('left', '0px');
  expect(await savedAvatar(page)).toMatchObject({ avatar_id: 'mujer-20-34', level: 5 });

  await report.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(report.getByRole('status')).toHaveText('Avatar applied.');
  await expect(card.getByText('Avatar level 6')).toBeVisible();
  await page.reload();
  await expect(card.getByText('Avatar level 6')).toBeVisible();
  await expect(card.getByRole('combobox')).toHaveValue('mujer-20-34');
  expect(await savedAvatar(page)).toMatchObject({ avatar_id: 'mujer-20-34', level: 6, accepted_through: '2026-12-04' });
});

test('a same-day report in a stale tab cannot overwrite the first acceptance', async ({ page, context }) => {
  const date = new Date('2026-12-04T17:00:00Z');
  await page.clock.install({ time: date });
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);

  const otherTab = await context.newPage();
  await otherTab.clock.install({ time: date });
  await otherTab.goto('/dashboard');
  for (const tab of [page, otherTab]) {
    await tab.getByText('More options', { exact: true }).click();
  }
  const first = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  const second = otherTab.getByRole('region', { name: 'Weekly avatar suggestion' });
  await otherTab.getByRole('button', { name: 'Regenerate' }).click();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('tac_demo_db')!).weekly_reports.length)).toBe(2);

  await first.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(first.getByRole('status')).toHaveText('Avatar applied.');
  const accepted = await savedAvatar(page);
  await second.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(second.getByRole('alert')).toHaveText('Could not save your avatar. Try again.');
  expect(await savedAvatar(otherTab)).toEqual(accepted);

  await otherTab.getByRole('combobox', { name: 'Training avatar' }).selectOption('mujer-70-mas');
  await expect.poll(() => savedAvatar(otherTab)).toMatchObject({
    avatar_id: 'mujer-70-mas', level: accepted.level, accepted_through: '2026-12-04',
  });
  await otherTab.reload();
  await expect(otherTab.getByRole('combobox', { name: 'Training avatar' })).toHaveValue('mujer-70-mas');
  await expect(otherTab.getByRole('region', { name: 'Your points', exact: true })
    .getByText(`Avatar level ${accepted.level}`)).toBeVisible();
});

test('an invalid saved suggestion leaves the weekly narrative and profile available', async ({ page }) => {
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.weekly_reports[0].avatar_suggestion = { avatar_id: 'mujer-70-mas', level: 11 };
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  await page.getByText('More options', { exact: true }).click();
  await expect(page.getByText('Weekly AI Report', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Weekly avatar suggestion' })).toHaveCount(0);
  expect(await savedAvatar(page)).toBeNull();
});

test('an older report keeps its preview and requires regeneration before Apply', async ({ page }) => {
  await enterDemo(page);
  await waitForDemoWeeklyReport(page);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    delete db.weekly_reports[0].avatar_base;
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.reload();
  await page.getByText('More options', { exact: true }).click();
  const report = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  await expect(report.getByRole('img')).toBeVisible();
  await expect(report.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await report.getByRole('button', { name: 'Keep current' }).click();
  await expect(report.getByRole('status')).toHaveText('Current avatar kept.');
  expect(await savedAvatar(page)).toBeNull();
});
