import { expect, test, type Page } from '@playwright/test';
import { enterDemo, waitForDemoWeeklyReport } from './helpers';

test.use({ viewport: { width: 360, height: 800 }, timezoneId: 'America/Costa_Rica' });

const savedAvatar = (page: Page) => page.evaluate(() =>
  JSON.parse(localStorage.getItem('tac_demo_db')!).profile.training_avatar ?? null);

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
      await expect.poll(() => savedAvatar(page)).toEqual({ avatar_id: id });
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
    db.weekly_reports = [];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });

  await page.reload();
  const report = page.getByRole('region', { name: 'Weekly avatar suggestion' });
  const disclosure = page.getByText('More options', { exact: true });
  await disclosure.click();
  await expect(report.getByRole('img')).toHaveAccessibleName('Man, 70+, level 1');
  expect(await savedAvatar(page)).toBeNull();
  await report.getByRole('button', { name: 'Keep current' }).click();
  await expect(report.getByRole('status')).toHaveText('Current avatar kept.');
  expect(await savedAvatar(page)).toBeNull();
  await page.reload();
  await disclosure.click();
  await expect(report.getByRole('status')).toHaveText('Current avatar kept.');

  await page.getByRole('combobox', { name: 'Training avatar' }).selectOption('mujer-20-34');
  await expect.poll(() => savedAvatar(page)).toEqual({ avatar_id: 'mujer-20-34' });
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
  expect(await savedAvatar(page)).toEqual({ avatar_id: 'mujer-20-34', level: 5 });

  await report.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(report.getByRole('status')).toHaveText('Avatar applied.');
  const card = page.getByRole('region', { name: 'Your points', exact: true });
  await expect(card.getByText('Avatar level 6')).toBeVisible();
  await page.reload();
  await expect(card.getByText('Avatar level 6')).toBeVisible();
  await expect(card.getByRole('combobox')).toHaveValue('mujer-20-34');
  expect(await savedAvatar(page)).toEqual({ avatar_id: 'mujer-20-34', level: 6, accepted_through: '2026-12-04' });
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
