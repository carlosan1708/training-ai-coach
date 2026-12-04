import { expect, test } from '@playwright/test';
import { enterDemo } from './helpers';
import type { MeasurementEntry } from '../src/types/measurement';

test.use({ timezoneId: 'America/Costa_Rica' });

test('a plan opened from Progress includes the saved PDF and free-text readings', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-03T18:00:00Z') });
  await enterDemo(page);
  await page.goto('/progress');
  const progress = page.getByTestId('measurement-workspace');
  const savedEntries = () => page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_measurements_v1') ?? '{}').entries ?? []) as MeasurementEntry[]);

  await progress.getByRole('button', { name: 'Upload PDF or image' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'synthetic-readings.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await dialog.getByRole('button', { name: 'Save report', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const old = (await savedEntries())[0];
  expect(old.source_import_kind).toBe('pdf');
  expect(old.source_storage_path).toContain('synthetic-readings.pdf');

  await progress.getByRole('button', { name: 'Write or paste measurements' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Report text' }).fill('El 2026-12-02 mi peso es 81,5 kg, cintura mide 89 cm.\nNotas: Medición después de entrenar.');
  await dialog.getByRole('button', { name: 'Extract measurements' }).click();
  await expect(dialog.getByTestId('measurement-draft-0').getByRole('textbox', { name: 'Value', exact: true }).nth(1)).toHaveValue('89');
  expect(await savedEntries()).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Save measurements', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const [written, pdf] = await savedEntries();
  expect(written).toMatchObject({ source_import_kind: 'text', measured_at: '2026-12-02', notes: 'Medición después de entrenar' });
  expect(pdf).toEqual(old);

  await progress.getByRole('link', { name: 'Generate a routine with my measurements' }).click();
  const settings = page.getByRole('dialog', { name: 'Generate with AI' });
  await settings.getByRole('spinbutton', { name: 'Minutes per session' }).fill('30');
  await settings.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review your training plan' });
  await expect(review.getByText(/30 min per session/)).toBeVisible();
  const reportEvidence = review.locator('details').filter({ hasText: 'PDF report' });
  await expect(reportEvidence.locator('summary')).toContainText('Reference only');
  await reportEvidence.locator('summary').click();
  await expect(reportEvidence.getByText(/78\.2 kg/)).toBeVisible();
  const textEvidence = review.locator('details').filter({ hasText: 'Free-text measurements' });
  await textEvidence.locator('summary').click();
  await expect(textEvidence.getByText(/89 cm/)).toBeVisible();
  await expect(textEvidence.getByText('Medición después de entrenar', { exact: true })).toBeVisible();
  expect(await savedEntries()).toEqual([written, pdf]);
});
