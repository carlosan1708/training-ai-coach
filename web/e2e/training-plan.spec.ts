import { readFileSync } from 'node:fs';
import { demoId, matchExercise, searchExercises, type LibraryExercise } from '../src/lib/exerciseLibrary';
import { sessionEstimate } from '../src/lib/sessionEstimate';
import { planGenerationError } from '../src/lib/aiErrors';
import { expect, test } from '@playwright/test';
import type { DemoDb } from '../src/demo/db';
import { enterDemo } from './helpers';

test('stalled plan requests and duplicate snapshots cannot renew the mobile wait or resubmit', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.clock.install();
  await page.route('**/src/firebase/planDelivery.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/planDelivery.ts?deadline';
    export function watchPlan(uid, receive) {
      const update = () => receive({ ...JSON.parse(sessionStorage.getItem('lastRequest')),
        status: 'processing', expires_at: { toMillis: () => Date.now() + 600000 } });
      window.addEventListener('pending', update);
      return () => window.removeEventListener('pending', update);
    }
  ` }));
  await page.route('**/src/firebase/callables.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/callables.ts?deadline';
    export async function generateRoutineFn(data) {
      sessionStorage.setItem('lastRequest', JSON.stringify(data));
      sessionStorage.setItem('calls', String(Number(sessionStorage.getItem('calls')) + 1));
      return new Promise(() => {});
    }
  ` }));
  await enterDemo(page);
  await page.goto('/routines?plan=new');
  const dialog = page.getByRole('dialog');
  const generate = dialog.getByRole('button', { name: 'Generate', exact: true });
  const pending = () => page.evaluate(() => window.dispatchEvent(new Event('pending')));
  const calls = () => page.evaluate(() => sessionStorage.getItem('calls'));
  await generate.click();
  await expect.poll(calls).toBe('1');
  await page.clock.fastForward(630_001);
  await expect(dialog.getByRole('alert')).toContainText('connection was interrupted');
  await expect(generate).toBeEnabled();
  await generate.click();
  await expect.poll(calls).toBe('2');
  await pending();
  await page.clock.fastForward(550_000);
  await pending();
  await expect(dialog.getByText(/Your plan is in progress/)).toBeVisible();
  await page.clock.fastForward(65_001);
  await expect(generate).toBeEnabled();
  await pending();
  await page.clock.fastForward(1_800_000);
  await expect(generate).toBeEnabled();
  await expect(dialog.getByRole('alert')).toContainText('connection was interrupted');
  expect(await calls()).toBe('2');
});

test('a stalled weight lookup unlocks preview and ignores late results without spending another request', async ({ page }) => {
  await page.clock.install();
  await page.route('https://raw.githubusercontent.com/**', route => route.abort());
  await page.route('**/src/lib/inheritWeights.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export async function inheritWeights(uid, exercises, signal) {
      sessionStorage.setItem('reading', 'true');
      signal.addEventListener('abort', () => sessionStorage.setItem('aborted', 'true'));
      await new Promise(resolve => window.addEventListener('late-weights', resolve, {once:true}));
      return exercises;
    }
  ` }));
  await page.route('**/src/firebase/callables.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/callables.ts?preview';
    import { generateRoutineFn as demo } from '/src/firebase/callables.ts?preview';
    export async function generateRoutineFn(data) {
      sessionStorage.setItem('calls', String(Number(sessionStorage.getItem('calls')) + 1));
      return demo(data);
    }
  ` }));
  await enterDemo(page);
  await page.goto('/routines?plan=new');
  const dialog = page.getByRole('dialog');
  const generate = dialog.getByRole('button', { name: 'Generate', exact: true });
  await generate.click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('reading'))).toBe('true');
  await page.clock.fastForward(30_001);
  await expect(dialog.getByRole('alert')).toContainText('preview could not open');
  expect(await page.evaluate(() => sessionStorage.getItem('aborted'))).toBe('true');
  await page.evaluate(() => window.dispatchEvent(new Event('late-weights')));
  await expect(generate).toBeEnabled();
  expect(await page.evaluate(() => sessionStorage.getItem('calls'))).toBe('1');
});

test('a repeating history cursor stops draft load inheritance without truncating normal history', async ({ page }) => {
  await page.route('**/src/firebase/firestore.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/firestore.ts?historyGuard';
    import { getWorkoutSessionsPage as original } from '/src/firebase/firestore.ts?historyGuard';
    let calls = 0;
    export function getWorkoutSessionsPage(uid, ...args) {
      if (uid !== 'repeating-cursor') return original(uid, ...args);
      if (++calls > 3) throw new Error('Unbounded reads');
      return { sessions: [], cursor: { date: '2026-10-07', id: calls % 2 ? 'a' : 'b' }, hasMore: true };
    }
  ` }));
  await enterDemo(page);
  const message = await page.evaluate(async () => {
    const path = '/src/lib/inheritWeights.ts';
    const { inheritWeights } = await import(path);
    return inheritWeights('repeating-cursor', [{ name: 'Bench Press', load_basis: 'total', sets: 3 }])
      .catch((error: Error) => error.message);
  });
  expect(message).toBe('Workout history cursor repeated');
});

test('mobile cancellation keeps inputs editable and ignores late HTTP and draft results', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.route('https://raw.githubusercontent.com/**', route => route.abort());
  await page.route('**/src/firebase/planDelivery.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/planDelivery.ts?cancel';
    export function watchPlan(uid, receive) {
      const publish = e => receive(e.detail);
      window.addEventListener('draft-update', publish);
      return () => window.removeEventListener('draft-update', publish);
    }
  ` }));
  await page.route('**/src/firebase/callables.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/callables.ts?cancel';
    import { generateRoutineFn as demo } from '/src/firebase/callables.ts?cancel';
    let first, attempts = 0;
    export async function cancelPlanFn(data) {
      if (!data.cancel_generation || data.request_id !== first.request_id) throw Error('Wrong request');
      if (++attempts === 1) throw Error('Offline');
      return { data: { cancelled: true } };
    }
    export async function generateRoutineFn(data) {
      if (first) {
        if (first.request_id === data.request_id) throw Error('Reused request');
        return demo(data);
      }
      first = data;
      const publish = detail => window.dispatchEvent(new CustomEvent('draft-update', { detail }));
      publish({ ...data, status: 'processing', expires_at: { toMillis: () => Date.now() + 600000 } });
      await new Promise(resolve => window.addEventListener('deliver-cancelled', resolve, { once: true }));
      const result = await demo(data);
      publish({ ...data, status: 'ready', result: result.data });
      sessionStorage.setItem('late', 'delivered');
      return result;
    }
  ` }));
  await enterDemo(page);
  await page.evaluate(() => {
    localStorage.setItem('ui_language', 'es');
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    Object.assign(db.profile, { training_goal: 'general', training_days_per_week: 6 });
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.goto('/routines?plan=new');
  const dialog = page.getByRole('dialog');
  const minutes = dialog.getByRole('spinbutton');
  const focus = dialog.getByRole('textbox', { name: 'Énfasis', exact: true });
  const notes = dialog.getByRole('textbox', { name: 'Notas', exact: true });
  const generate = dialog.getByRole('button', { name: 'Generar', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancelar generación' });
  await minutes.fill('80');
  await focus.fill('Pecho y hombros');
  await notes.fill('Solo mancuernas');
  await generate.click();
  await expect(dialog.getByRole('button', { name: 'Cerrar' })).toBeInViewport();
  await expect(cancel).toBeInViewport();
  await expect(minutes).toBeDisabled();
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: testInfo.outputPath('cancelar.png') });
  await cancel.click();
  await expect(dialog.getByRole('alert')).toContainText('No pudimos confirmar');
  await cancel.click();
  await expect(generate).toBeEnabled();
  await expect(minutes).toHaveValue('80');
  await expect(focus).toHaveValue('Pecho y hombros');
  await expect(notes).toHaveValue('Solo mancuernas');
  await dialog.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Ganancia Muscular' }).click();
  await minutes.fill('90');
  await dialog.getByRole('radio', { name: 'Acercarme a 90 min si el volumen lo permite' }).check();
  await page.evaluate(() => window.dispatchEvent(new Event('deliver-cancelled')));
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('late'))).toBe('delivered');
  await expect(minutes).toHaveValue('90');
  await generate.click();
  await expect(dialog.getByText(/90 min por sesión/).first()).toBeVisible();
  await expect(dialog.getByText(/Tiempo estimado/)).toHaveCount(6);
});

test('a mobile user can reopen a draft after losing the HTTP response without generating or saving twice', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.route('https://raw.githubusercontent.com/**', route => route.abort());
  await page.route('**/src/firebase/planDelivery.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export { newPlanId } from '/src/firebase/planDelivery.ts?realIds';
    export function watchPlan(uid, receive) {
      const publish = () => {
        const job = JSON.parse(sessionStorage.getItem('syntheticJob'));
        if (job) receive({ ...job, expires_at: { toMillis: () => Date.now() + 600000 } });
      };
      window.addEventListener('plan-update', publish);
      publish();
      return () => window.removeEventListener('plan-update', publish);
    }
    export function dismissPlan(uid, id) {
      if (id === JSON.parse(sessionStorage.getItem('syntheticJob')).request_id) sessionStorage.removeItem('syntheticJob');
    }
  ` }));
  await page.route('**/src/firebase/callables.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/callables.ts?offlinePlan';
    import { generateRoutineFn as demo } from '/src/firebase/callables.ts?offlinePlan';
    export async function generateRoutineFn(data) {
      sessionStorage.setItem('calls', String(Number(sessionStorage.getItem('calls')) + 1));
      const result = (await demo(data)).data;
      result.routine.research = { checked: '2026-12-22', status: 'found', studies: [
        { pmid: '12345678', title: 'Synthetic review of exercise prescription and weekly training frequency', published: '2026-05-01' },
      ] };
      sessionStorage.setItem('syntheticJob', JSON.stringify({ request_id: data.request_id, plan: data.plan, focus: data.focus, status: 'processing', result }));
      window.dispatchEvent(new Event('plan-update'));
      throw { code: 'functions/internal' };
    }
  ` }));
  await enterDemo(page);
  await page.goto('/routines?plan=new');
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb);
  const before = await stored();
  await page.getByRole('textbox', { name: 'Focus', exact: true }).fill('Chest and shoulders');
  await page.getByRole('spinbutton', { name: 'Minutes per session' }).fill('80');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByText(/Your plan is in progress/)).toBeInViewport();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  await expect(page.getByRole('textbox', { name: 'Focus', exact: true })).toHaveValue('Chest and shoulders');
  await expect(page.getByRole('spinbutton')).toHaveValue('80');
  await expect(page.getByRole('radio', { name: 'Between 60 and 80 min each day' })).toBeChecked();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const requestId = await page.evaluate(() => {
    const job = JSON.parse(sessionStorage.getItem('syntheticJob')!);
    sessionStorage.setItem('syntheticJob', JSON.stringify({ ...job, status: 'ready' }));
    return job.request_id;
  });
  await page.reload();
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  const review = page.getByRole('dialog', { name: 'Review your training plan' });
  await expect(review.getByText(/80 min per session/).first()).toBeVisible();
  await review.getByText('Research consulted (1)').click();
  const study = page.getByRole('link', { name: /Synthetic review/ });
  await expect(study).toHaveAttribute('href', 'https://pubmed.ncbi.nlm.nih.gov/12345678/');
  await expect(study).toHaveAttribute('target', '_blank');
  expect(await review.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await review.getByLabel('Plan name').fill('Edited after reconnect');
  await review.getByRole('button', { name: /^Help with / }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(review.getByLabel('Plan name')).toHaveValue('Edited after reconnect');
  await page.evaluate(() => window.dispatchEvent(new Event('plan-update')));
  await expect(review.getByLabel('Plan name')).toHaveValue('Edited after reconnect');
  expect((await stored()).routines).toEqual(before.routines);
  await review.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page).toHaveURL('/routines/' + requestId);
  await page.getByText('Research consulted (1)').click();
  await expect(study).toHaveAttribute('href', 'https://pubmed.ncbi.nlm.nih.gov/12345678/');
  const after = await stored();
  expect(after.routines[0].name).toBe('Edited after reconnect');
  expect(after.routines.slice(1)).toEqual(before.routines);
  expect(after.sessions).toEqual(before.sessions);
  expect(after.logs).toEqual(before.logs);
  expect(await page.evaluate(() => sessionStorage.getItem('calls'))).toBe('1');
  expect(await page.evaluate(() => sessionStorage.getItem('syntheticJob'))).toBeNull();
});

test('a legacy draft retains the original unavailable search result', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.route('https://raw.githubusercontent.com/**', route => route.abort());
  await page.route('**/src/firebase/callables.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/callables.ts?noStudies';
    import { generateRoutineFn as demo } from '/src/firebase/callables.ts?noStudies';
    export async function generateRoutineFn(data) {
      const result = await demo(data);
      result.data.routine.research = { checked: '2026-12-22', status: 'unavailable', studies: [] };
      return result;
    }
  ` }));
  await enterDemo(page);
  await page.evaluate(() => localStorage.setItem('ui_language', 'es'));
  await page.goto('/routines?plan=new');
  await page.getByRole('button', { name: 'Generar', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Revisa tu plan de entrenamiento' });
  await expect(review.getByText(/No se pudo consultar Europe PMC/)).toBeVisible();
  await expect(review.getByText(/Estudios consultados/)).toHaveCount(0);
  await expect(review.getByRole('button', { name: 'Aprobar y guardar' })).toBeEnabled();
});

for (const frequency of [3, 5, 6]) {
  test(`mobile hypertrophy keeps the 60–80 minute range on all ${frequency} days and after saving`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 720 });
    await page.route('https://raw.githubusercontent.com/**', route => route.abort());
    await enterDemo(page);
    await page.evaluate(frequency => {
      localStorage.setItem('ui_language', 'es');
      const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
      Object.assign(db.profile, { training_days_per_week: frequency, training_goal: 'muscle_gain', session_length_min: 80 });
      localStorage.setItem('tac_demo_db', JSON.stringify(db));
    }, frequency);
    await page.goto('/routines?plan=new');
    const dialog = page.getByRole('dialog');
    const range = dialog.getByRole('radio', { name: 'Entre 60 y 80 min cada día' });
    await expect(range).toBeChecked();
    await dialog.getByRole('spinbutton').fill('75');
    await expect(range).toHaveCount(0);
    await dialog.getByRole('spinbutton').fill('90');
    await range.check();
    await dialog.getByLabel('Énfasis', { exact: true }).fill('Pecho y hombros');
    await expect(dialog.getByLabel('Notas', { exact: true })).toHaveValue('');
    await dialog.getByRole('button', { name: 'Generar', exact: true }).click();
    const label = frequency + ' días · 60–80 min por sesión';
    await expect(dialog.getByText(label)).toBeVisible();
    await expect(dialog.getByText(/Tiempo estimado · (?:[67]\d:\d{2}|80:00) min/)).toHaveCount(frequency);
    await expect(dialog.getByText(/por debajo del tiempo|supera el tiempo/)).toHaveCount(0);
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.screenshot({ path: testInfo.outputPath('range-' + frequency + '.png') });
    await dialog.getByRole('button', { name: 'Aprobar y guardar' }).click();
    await expect(page).toHaveURL(/\/routines\/[^/]+$/);
    await page.reload();
    await expect(page.getByText(label)).toBeVisible();
    const routine = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).routines[0]);
    expect(routine.training_plan).toEqual({ goal: 'muscle_gain', days_per_week: frequency, minimum_minutes: 60, minutes_per_session: 80 });
    for (const day of routine.days!) {
      expect(sessionEstimate(day.exercises, undefined, 80, 60)).toMatchObject({ short: false, over: false });
    }
  });
}

for (const [frequency, suggested, flexible] of [[3, 70, true], [5, 65, true], [6, 60, true], [6, 60, false]] as const) {
  test(`mobile hypertrophy for ${frequency} days can choose a 90 minute limit with flexible target ${flexible}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 720 });
    await page.route('https://raw.githubusercontent.com/**', route => route.abort());
    await enterDemo(page);
    await page.evaluate(frequency => {
      localStorage.setItem('ui_language', 'es');
      const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
      Object.assign(db.profile, { training_days_per_week: frequency, training_goal: 'muscle_gain', session_length_min: 90 });
      localStorage.setItem('tac_demo_db', JSON.stringify(db));
    }, frequency);
    await page.goto('/routines?plan=new');
    const dialog = page.getByRole('dialog');
    const full = dialog.getByRole('radio', { name: 'Acercarme a 90 min si el volumen lo permite' });
    await expect(dialog.getByText('Hipertrofia y fisicoculturismo')).toBeVisible();
    await expect(dialog.getByText(/Tu énfasis y tus notas tienen prioridad/)).toBeVisible();
    await expect(dialog.getByText(frequency === 3 ? /3 días de cuerpo completo/ :
      frequency === 5 ? /5 días de trabajo/ : /6 días en dos bloques/)).toBeVisible();
    await expect(dialog.getByText(/Europe PMC/)).toHaveCount(0);
    await expect(dialog.getByRole('radio', { name: 'Apuntar a ' + suggested + ' min, máximo 90' })).toBeChecked();
    await dialog.getByText('¿Cómo se calcula la duración?').click();
    await expect(dialog.getByText(/series de calidad/)).toBeVisible();
    await dialog.getByText('¿Cómo se calcula la duración?').click();
    if (!flexible) await full.check();
    await dialog.getByRole('textbox', { name: 'Énfasis', exact: true }).fill('Pectoral, hombros');
    await dialog.getByRole('button', { name: 'Generar', exact: true }).click();
    await expect(dialog.getByText(/Hasta 90 min por sesión/)).toBeVisible();
    await expect(dialog.getByText(/series semanales/)).toBeInViewport();
    await expect(dialog.getByText(/series de trabajo/)).toHaveCount(frequency);
    await expect(dialog.getByText(/Tiempo estimado · /)).toHaveCount(frequency);
    await expect(dialog.getByText(/Estudios consultados/)).toHaveCount(0);
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.screenshot({ path: testInfo.outputPath('bodybuilding-' + frequency + '.png') });
    await expect(dialog.getByText(/por debajo del tiempo|supera el tiempo/)).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Aprobar y guardar' })).toBeInViewport();
    await dialog.getByRole('button', { name: 'Aprobar y guardar' }).click();
    await expect(page).toHaveURL(/\/routines\/[^/]+$/);
    const routine = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).routines[0]);
    expect(routine.training_plan).toEqual({ goal: 'muscle_gain', days_per_week: frequency, minutes_per_session: 90, ...(flexible ? { target_minutes: suggested } : {}) });
    const signatures = routine.days!.map(day => day.exercises.map(ex => [ex.sets, ex.reps].join('x')).sort().join(','));
    expect(new Set(signatures).size).toBe(frequency);
    expect(routine.days!.filter(day => day.exercises.some(ex => ex.name === 'Plank')).length).toBeLessThanOrEqual(2);
    for (const day of routine.days!) {
      expect(day.exercises.reduce((sum, ex) => sum + ex.sets, 0)).toBeLessThanOrEqual(frequency === 6 ? 20 : 22);
      expect(sessionEstimate(day.exercises).total).toBeLessThanOrEqual(90 * 60);
    }
  });
}

test('Spanish mobile focus prioritizes chest and shoulders within a full six-day draft', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.route('https://raw.githubusercontent.com/**', route => route.abort());
  await page.route('**/src/firebase/callables.ts', route => route.fulfill({ contentType: 'application/javascript', body: `
    export * from '/src/firebase/callables.ts?planRetry';
    import { generateRoutineFn as demo } from '/src/firebase/callables.ts?planRetry';
    let attempts = 0;
    export async function generateRoutineFn(data) {
      if (++attempts === 1) throw { code: 'functions/unavailable' };
      return demo(data);
    }
  ` }));
  await enterDemo(page);
  await page.evaluate(() => {
    localStorage.setItem('ui_language', 'es');
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb;
    db.profile.training_days_per_week = 6;
    db.profile.session_length_min = 80;
    db.profile.training_goal = 'muscle_gain';
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  });
  await page.goto('/routines?plan=new');
  const dialog = page.getByRole('dialog', { name: 'Generar con IA' });
  const focus = dialog.getByRole('textbox', { name: 'Énfasis', exact: true });
  await focus.fill('Pectoral , hombros');
  await expect(dialog.getByText(/La semana también incluirá el resto del cuerpo/)).toBeVisible();
  await expect(dialog.getByRole('spinbutton', { name: 'Minutos por sesión' })).toHaveValue('80');
  const before = await page.evaluate(() => localStorage.getItem('tac_demo_db'));
  await dialog.getByRole('button', { name: 'Generar', exact: true }).click();
  await expect(dialog.getByText(/Tus opciones siguen aquí/)).toBeInViewport();
  await expect(focus).toHaveValue('Pectoral , hombros');
  await expect(dialog.getByRole('spinbutton', { name: 'Minutos por sesión' })).toHaveValue('80');
  await dialog.getByRole('button', { name: 'Generar', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Revisa tu plan de entrenamiento' });
  await expect(review.getByText(/Tiempo estimado · [67]\d:\d\d min/)).toHaveCount(6);
  const days = review.getByRole('region', { name: /^Día \d$/ });
  await expect(days).toHaveCount(6);
  for (const index of [0, 3]) {
    await expect(days.nth(index).locator('.MuiCard-root').first()).toContainText('Press de banca');
    await expect(days.nth(index).locator('.MuiCard-root').nth(1)).toContainText('Elevaciones laterales');
  }
  await expect(review.getByText('Remo inclinado con barra', { exact: true }).first()).toBeVisible();
  await expect(review.getByText('Sentadilla con barra', { exact: true }).first()).toBeVisible();
  await expect(review.getByRole('button', { name: 'Aprobar y guardar' })).toBeInViewport();
  // A manual edit may shorten the session. Warn on that day without rewriting the other five.
  await days.first().getByRole('button', { name: 'Editar', exact: true }).first().click();
  const edit = page.getByRole('dialog', { name: /Press de banca/ });
  await edit.getByRole('spinbutton', { name: /Descanso/ }).fill('0');
  await edit.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(days.first().getByText(/por debajo del tiempo seleccionado/)).toBeVisible();
  await expect(review.getByText(/por debajo del tiempo seleccionado/)).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem('tac_demo_db'))).toBe(before);
});

test('generation errors distinguish service timeouts from plan validation and AI limits', () => {
  for (const code of ['functions/unavailable', 'functions/deadline-exceeded']) {
    expect(planGenerationError({ code })).toBe('trainingPlan.serviceError');
  }
  expect(planGenerationError({ details: { reason: 'PLAN_REQUIREMENTS' } })).toBe('trainingPlan.requirementsError');
  expect(planGenerationError({ details: { reason: 'QA_AI_PAUSED' } })).toBe('redesign.qa.aiPaused');
  expect(planGenerationError({ details: { reason: 'AI_WEEKLY_BUDGET' } })).toBe('chat.weeklyAiLimit');
});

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
  await page.route('**/exercise-library.json', route =>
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
  await expect(target.locator('img')).toHaveAttribute('src', /demos\/537\.gif$/);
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

test('long routine notes survive generation and returning to the form', async ({ page }) => {
  await enterDemo(page);
  await page.goto('/routines');
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  const notes = page.getByRole('textbox', { name: 'Notes', exact: true });
  const text = 'Preferencias de entrenamiento.\n'.repeat(150) + 'Última restricción: sin saltos.';
  expect(await notes.getAttribute('maxlength')).toBeNull();
  await notes.fill(text);
  await expect(notes).toHaveValue(text);
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await page.getByRole('dialog', { name: 'Review your training plan' }).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(notes).toHaveValue(text);
});

test('an available 90 minutes does not force extra sets and estimates update after edits', async ({ page }) => {
  await page.route('https://raw.githubusercontent.com/**', route => route.abort());
  await enterDemo(page);
  await page.goto('/routines');
  const before = await page.evaluate(() => localStorage.getItem('tac_demo_db'));
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  await page.getByRole('spinbutton', { name: 'Minutes per session' }).fill('90');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review your training plan' });
  const estimates = review.getByText(/Estimated time ·/);
  await expect(estimates).toHaveCount(4);
  const beforeEstimates = await estimates.allTextContents();
  expect(beforeEstimates[0]).toBe('Estimated time · 43:36 min');
  for (const estimate of beforeEstimates) expect(estimate).toMatch(/· [3-6]\d:\d\d min/);
  const day = review.getByRole('region', { name: 'Day 1', exact: true });
  await expect(day.getByText('Warm-up 5:00 · Work 9:36 · Rest 24:00 · Transitions 5:00')).toBeVisible();
  await expect(day.locator('img').first()).toHaveAttribute('src', '/demos/615.gif');
  await day.getByRole('button', { name: 'Edit', exact: true }).first().click();
  const config = page.getByRole('dialog', { name: 'Barbell Squat', exact: true });
  await config.getByLabel('Rest (sec)').fill('0');
  await config.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(day.getByText('Estimated time · 38:36 min')).toBeVisible();
  await expect(day.getByText(/falls short/)).toHaveCount(0);
  expect((await estimates.allTextContents()).slice(1)).toEqual(beforeEstimates.slice(1));
  expect(await page.evaluate(() => localStorage.getItem('tac_demo_db'))).toBe(before);
});

test('the bundled catalog pages beyond thirty and filters real GIFs on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 690 });
  await page.route('https://raw.githubusercontent.com/**', route => route.abort());
  await enterDemo(page);
  const id = await page.evaluate(() => (JSON.parse(localStorage.getItem('tac_demo_db')!) as DemoDb).routines[0].id);
  await page.goto(`/routines/${id}`);
  await page.getByRole('button', { name: 'Add exercise', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add exercise', exact: true });
  await expect(picker.getByText(/1–30 \/ 1\d{3}/)).toBeVisible();
  const first = await picker.getByRole('option').first().innerText();
  await picker.getByRole('button', { name: 'Next exercises' }).click();
  await expect(picker.getByText(/31–60/)).toBeVisible();
  expect(await picker.getByRole('option').first().innerText()).not.toBe(first);
  const query = picker.getByRole('combobox');
  await query.fill('peso muerto rumano con mancuernas');
  await expect(picker.getByRole('option').first()).toContainText('Dumbbell Romanian Deadlift');
  await query.fill('jalón al pecho');
  await picker.getByRole('button', { name: 'GIFs only' }).click();
  const lat = picker.getByRole('option').first();
  await expect(lat).toContainText('Wide-Grip Lat Pulldown');
  await expect(lat.locator('img')).toHaveAttribute('src', '/demos/355.gif');
  await expect.poll(() => lat.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await query.fill('Pendlay');
  await picker.getByRole('option', { name: /Pendlay Row/ }).click();
  const config = page.getByRole('dialog', { name: 'Pendlay Row' });
  await expect(config.locator('img')).toHaveAttribute('src', '/demos/448.gif');
  await expect(config.getByRole('button', { name: 'Save', exact: true })).toBeInViewport();
});

test('all bundled demos, translations and exercise IDs resolve without network requests', () => {
  const catalog: LibraryExercise[] = JSON.parse(readFileSync('public/exercise-library.json', 'utf8'));
  const spanish = JSON.parse(readFileSync('src/lib/exerciseNames.es.json', 'utf8'));
  expect(new Set(catalog.map(item => item.id)).size).toBe(catalog.length);
  expect(catalog.filter(item => !spanish[item.id])).toEqual([]);
  const demos = catalog.flatMap(item => demoId(item.images) ?? []);
  expect(new Set(demos).size).toBeGreaterThanOrEqual(97);
  const suggested = JSON.parse(readFileSync('../functions/lib/plan_demos.json', 'utf8'));
  expect(suggested.gifs).toEqual(catalog.filter(item => demoId(item.images)).map(item => item.name).sort());
  for (const name of suggested.frames) expect(matchExercise(catalog, name)?.images, name).toHaveLength(2);
  for (const id of demos) {
    const gif = readFileSync(`public/demos/${id}.gif`);
    expect(gif.subarray(0, 6).toString()).toBe('GIF89a');
    expect(gif.includes('NETSCAPE2.0')).toBe(true);
    expect(readFileSync(`public/demos/${id}.jpg`).length).toBeGreaterThan(100);
  }
  expect(searchExercises(catalog, 'pecho', 10).every(item => item.primaryMuscles.includes('chest'))).toBe(true);
  expect(searchExercises(catalog, 'pecho superior').map(item => item.id)).toContain('Incline_Dumbbell_Press');
  expect(searchExercises(catalog, 'jalón al pecho')[0].id).toBe('Wide-Grip_Lat_Pulldown');
  expect(matchExercise(catalog, 'DB RDL')?.id).toBe('Dumbbell_Romanian_Deadlift');
  expect(matchExercise(catalog, 'Jalon al pecho')?.id).toBe('Wide-Grip_Lat_Pulldown');
  expect(matchExercise(catalog, 'Incline Dumbbell Bench Press')?.id).toBe('Incline_Dumbbell_Press');
  expect(matchExercise(catalog, 'Unlisted cable squat variation')).toBeNull();
});

test('matching preserves the equipment and variant when resolving demonstration names', () => {
  const catalog: LibraryExercise[] = JSON.parse(readFileSync('public/exercise-library.json', 'utf8'));
  const variants: Record<string, number> = {
    'Machine chest press': 1694, 'Seated DB shoulder presses': 567, 'Close grip bench press': 9001,
    'Machine hip abduction': 1748, 'Chest supported T bar rows': 9002, 'Standing BB overhead press': 687,
    'Arnold presses': 9003, 'Cable chest flyes': 9004, 'Cable overhead triceps extensions': 659,
    'Front squats': 257, 'Neutral-grip pulldown': 9005, 'Back extensions': 9006, 'Cable pull through': 9007,
    'Shoulder press machine': 543, 'EZ bar preacher curls': 465, 'Triceps cable pressdowns': 660,
    'EZ bar lying triceps extensions': 246, 'Leaning cable lateral raise (per arm)': 9008,
    'Bayesian curl': 9009, 'One arm cable triceps extension': 9010, 'Single arm overhead cable triceps extension': 803,
  };
  for (const [name, id] of Object.entries(variants)) {
    expect(demoId(matchExercise(catalog, name)?.images), name).toBe(id);
  }
  expect(matchExercise(catalog, 'Arnold press with resistance band')).toBeNull();
  expect(matchExercise(catalog, 'Front squat with chains')).toBeNull();
});

test('old exercises recover missing demos on mobile without changing the stored routine', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await enterDemo(page);
  const original = await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.routines = [{ id: 'demo-recovery', name: 'Media recovery', session_count: 0, exercises: [
      { id: 'alpha', name: 'Seated Arnold press', sets: 2, reps: 8 },
      { id: 'beta', name: 'Personal name', library_id: 'Bayesian_Cable_Curl', images: [], sets: 3, reps: 9 },
      { id: 'other', name: 'Custom rotational movement', sets: 1, reps: 7 },
    ] }];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
    return db.routines;
  });
  await page.goto('/routines/demo-recovery');
  const cards = page.locator('.MuiCard-root');
  const press = cards.filter({ hasText: 'Seated Arnold press' }).last().locator('img');
  await expect(press).toHaveAttribute('src', '/demos/9003.gif');
  await press.scrollIntoViewIfNeeded();
  await expect.poll(() => press.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(320);
  await expect(cards.filter({ hasText: 'Personal name' }).last().locator('img')).toHaveAttribute('src', '/demos/9009.gif');
  await expect(page.getByText('No demo', { exact: true })).toHaveCount(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!).routines)).toEqual(original);
});

test('the estimate uses prescribed seconds, default rest and only the gaps between sets', () => {
  expect(sessionEstimate([
    { name: 'Squat', sets: 3, reps: 12 },
    { name: 'Hold', sets: 2, reps: 0, duration_sec: 25, rest_sec: 0 },
  ], 15)).toEqual({ warmup: 300, work: 158, transitions: 60, rest: 180, total: 698, short: true, over: false });
  expect(sessionEstimate([], 90).total).toBe(0);
  expect(sessionEstimate([{ name: 'Bike', sets: 1, reps: 0, duration_sec: 5101 }], 90).over).toBe(true);
});
