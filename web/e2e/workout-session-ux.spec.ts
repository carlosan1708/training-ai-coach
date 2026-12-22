import { test, expect, type Page } from '@playwright/test';
import { enterDemo, revealTrainingOptions, confirmWorkoutFinish, openWorkoutExercises, completeWorkoutSets } from './helpers';
import type { WorkoutSession } from '../src/types/routine';

test.use({ hasTouch: true, viewport: { width: 320, height: 700 } });

const exerciseGif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

async function openSession(page: Page, status: 'active' | 'completed' = 'active', units: 'metric' | 'imperial' = 'metric', showDetails = true) {
  await enterDemo(page);
  await page.evaluate(({ status, units, exerciseGif }) => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.profile.units = units;
    db.routines = [{ id: 'session-ux-plan', name: 'Mixed machine workout', exercises: [], session_count: 0 }];
    db.sessions = [{
      id: 'session-ux', routine_id: 'session-ux-plan', routine_name: 'Mixed machine workout',
      day_name: 'Upper body', date: '2026-01-05', status,
      exercises: [{
        name: 'Bench Press', target_sets: 3, target_reps: 10, target_weight_kg: 60, weight_unit: 'kg', gif_url: exerciseGif,
        notes: 'Original prescription: 3 × 6–10 reps. Keep 1–2 RIR.', rest_sec: 180,
        sets: [
          { weight_kg: 60, reps: 10, done: true },
          { weight_kg: 60, reps: 9, done: false },
          { weight_kg: 55, reps: 8, done: false },
        ],
      }, {
        name: 'Cable Curl', target_sets: 1, target_reps: 12, target_weight_kg: 20,
        sets: [{ weight_kg: 20, reps: 12, done: false }],
      }],
    }];
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
  }, { status, units, exerciseGif });
  await page.goto('/routines/session-ux-plan/session/session-ux');
  await expect(page.getByRole('region', { name: 'Bench Press', exact: true })).toBeVisible();
  if (showDetails) await openWorkoutExercises(page);
}

async function storedSession(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!).sessions[0] as WorkoutSession);
}

test('routine exercise help opens the matching demo and notes on mobile and desktop without changing data', async ({ page }, testInfo) => {
  await enterDemo(page);
  const original = await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.routines = [{ id: 'help-test', name: 'Ejercicios de prueba', session_count: 0, exercises: [
      { name: 'Lying T-Bar Row', library_id: 'Lying_T-Bar_Row', sets: 3, reps: 10, rest_sec: 120, notes: 'Mantén el pecho apoyado.' },
      { name: 'Meadows Row', library_id: 'Meadows_Row', sets: 3, reps: 20, rest_sec: 90, notes: 'Haz diez por lado.' },
      { name: 'Movimiento de prueba sin imagen', sets: 2, reps: 10, notes: 'Usa la banda verde.' },
    ] }];
    localStorage.setItem('ui_language', 'es');
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
    return [db.routines, db.sessions, db.logs];
  });
  await page.goto('/routines/help-test');
  for (const [width, name, id, note] of [
    [320, 'Remo con barra T y pecho apoyado', 9002, 'Mantén el pecho apoyado.'],
    [1100, 'Remo Meadows', 1304, 'Haz diez por lado.'],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    const button = page.getByRole('button', { name: 'Ayuda con ' + name, exact: true });
    await expect(button).toHaveText('Ayuda');
    await expect(button.locator('img')).toHaveAttribute('src', '/demos/' + id + '.gif');
    await button.scrollIntoViewIfNeeded();
    expect(await button.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const card = page.locator('.MuiCard-root').filter({ has: button });
    await card.screenshot({ path: testInfo.outputPath('help-card-' + width + '.png') });
    await button.tap();
    const help = page.getByRole('dialog', { name, exact: true });
    await expect(help.getByRole('img', { name: 'Demostración de ' + name })).toHaveAttribute('src', '/demos/' + id + '.gif');
    await expect(help).toContainText(note);
    await help.getByRole('button', { name: 'Cerrar' }).tap();
    await expect(help).toBeHidden();
  }
  await page.getByRole('button', { name: 'Ayuda con Movimiento de prueba sin imagen' }).tap();
  const help = page.getByRole('dialog');
  await expect(help).toContainText('Este ejercicio no tiene una demostración disponible.');
  await expect(help).toContainText('Usa la banda verde.');
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  expect(await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    return [db.routines, db.sessions, db.logs];
  })).toEqual(original);
});

test('an active snapshot with no images recovers the same animation in the card and enlarged help', async ({ page }) => {
  await openSession(page, 'active', 'metric', false);
  const original = await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    db.sessions[0].exercises[1].name = 'Machine chest press';
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
    return db.sessions[0];
  });
  await page.reload();
  const card = page.getByRole('region', { name: 'Machine chest press', exact: true });
  await expect(card.locator('img')).toHaveAttribute('src', '/demos/1694.gif');
  await card.getByTestId('workout-exercise-toggle').tap();
  await card.getByRole('button', { name: 'Exercise help' }).tap();
  await expect(page.getByRole('dialog').locator('img')).toHaveAttribute('src', '/demos/1694.gif');
  expect(await storedSession(page)).toEqual(original);
});

test('the incline dumbbell press uses its Spanish name without rewriting recorded workouts', async ({ page }) => {
  await openSession(page, 'active', 'imperial', false);
  const before = await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    const active = db.sessions[0];
    const exercise = {
      ...active.exercises[0], name: 'Incline Dumbbell Press', weight_unit: 'lb',
      sets: [{ weight_kg: 31.7514659, reps: 8, done: true }, { weight_kg: 31.7514659, reps: 7, done: true }],
    };
    active.exercises[0] = { ...exercise, library_id: 'Incline_Dumbbell_Press' };
    db.sessions.push({ ...active, id: 'session-ux-old', date: '2025-03-05', status: 'completed', exercises: [exercise] });
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
    localStorage.setItem('ui_language', 'es');
    return db.sessions;
  });

  await page.reload();
  const name = 'Press inclinado con mancuernas';
  const active = page.getByRole('region', { name, exact: true });
  await expect(active).toContainText('2 de 2 series completadas', { timeout: 5_000 });
  await active.getByRole('button', { name, exact: true }).click();
  await expect(active.getByLabel('lb', { exact: true }).first()).toHaveValue('70');
  await expect(active.getByLabel('Reps', { exact: true }).nth(1)).toHaveValue('7');

  await page.goto('/routines/session-ux-plan/session/session-ux-old');
  await expect(page.getByRole('region', { name, exact: true })).toBeVisible({ timeout: 5_000 });
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!).sessions);
  expect(after).toEqual(before);
});

test('switch machines freely, keep partial sets after reopening and replace only the remaining work', async ({ page }) => {
  await page.route('**/exercise-library.json', route => route.fulfill({ json: [] }));
  await openSession(page, 'active', 'metric', false);
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!));
  const bench = page.getByRole('region', { name: 'Bench Press', exact: true });
  const curl = page.getByRole('region', { name: 'Cable Curl', exact: true });
  const benchToggle = bench.getByTestId('workout-exercise-toggle');
  const curlToggle = curl.getByTestId('workout-exercise-toggle');
  const gif = benchToggle.locator('img');
  await expect(benchToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(gif).toBeVisible();
  await expect(gif).toHaveAttribute('src', exerciseGif);
  await expect(benchToggle).toContainText('1 of 3 sets completed');
  await expect(curlToggle).toContainText('Pending');
  await expect(benchToggle).toBeInViewport();
  await expect(curlToggle).toBeInViewport();
  await expect(bench.getByLabel('kg', { exact: true }).first()).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('exercise-list-320.png'), animations: 'disabled' });

  await curlToggle.tap();
  await curl.getByLabel('kg', { exact: true }).fill('22.5');
  await curl.getByText('Complete set', { exact: true }).tap();
  await expect(curlToggle).toContainText('1 of 1 sets completed');
  await expect(curlToggle).toHaveAttribute('aria-expanded', 'false');
  await benchToggle.tap();
  await expect(benchToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(gif).toBeVisible();
  await expect(bench.locator('img')).toHaveCount(1);
  await bench.getByRole('button', { name: 'Exercise help' }).tap();
  const help = page.getByRole('dialog', { name: 'Bench Press' });
  const largeDemo = help.getByRole('img', { name: 'Demonstration of Bench Press' });
  await expect(largeDemo).toHaveAttribute('src', exerciseGif);
  expect((await largeDemo.boundingBox())!.width).toBeGreaterThan(160);
  await help.getByRole('button', { name: 'Close', exact: true }).tap();
  await bench.getByTestId('workout-set').nth(1).getByText('Complete set', { exact: true }).tap();
  await expect(benchToggle).toContainText('2 of 3 sets completed');
  await expect(benchToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(benchToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(gif).toBeVisible();
  await expect(curlToggle).toContainText('1 of 1 sets completed');
  await benchToggle.tap();
  await bench.getByRole('button', { name: 'Replace for today', exact: true }).tap();
  await page.getByRole('button', { name: 'Add custom exercise', exact: true }).tap();
  const config = page.getByRole('dialog');
  const name = config.getByRole('combobox', { name: 'Exercise name', exact: true });
  await name.fill('Dumbbell press');
  await name.press('Escape');
  await expect(config.getByLabel('Sets', { exact: true })).toHaveValue('1');
  await config.getByRole('button', { name: 'Save', exact: true }).tap();
  await page.getByRole('button', { name: 'Use this exercise today', exact: true }).tap();
  await expect(benchToggle).toContainText('2 of 2 sets completed');
  await expect(page.getByRole('region', { name: 'Dumbbell press', exact: true })).toContainText('Pending');
  const updated = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!));
  expect(updated.routines).toEqual(original.routines);
  expect(updated.logs).toEqual(original.logs);
  expect(updated.sessions[0].exercises[0].sets).toEqual([
    original.sessions[0].exercises[0].sets[0], { ...original.sessions[0].exercises[0].sets[1], done: true },
  ]);
  expect(updated.sessions[0].exercises[2].sets[0]).toEqual({ weight_kg: 22.5, reps: 12, done: true });

  const finish = page.getByRole('button', { name: 'Finish workout', exact: true });
  await finish.tap();
  const warning = page.getByRole('dialog', { name: 'You have unfinished sets' });
  await expect(warning.getByText(/1 unfinished set/)).toBeVisible();
  await warning.getByRole('button', { name: 'Back to workout' }).tap();
  expect((await storedSession(page)).status).toBe('active');
  await finish.tap();
  await warning.getByRole('button', { name: 'Finish and save', exact: true }).tap();
  await expect(page).toHaveURL(/\/dashboard$/);
  const completed = await storedSession(page);
  expect(completed.exercises.flatMap(exercise => exercise.sets).filter(set => set.done)).toHaveLength(3);
});

test('an exercise only collapses after its last pending set, including added sets', async ({ page }) => {
  await openSession(page, 'active', 'metric', false);
  const before = await storedSession(page);
  const bench = page.getByRole('region', { name: 'Bench Press', exact: true });
  const toggle = bench.getByTestId('workout-exercise-toggle');
  const sets = bench.getByTestId('workout-set');
  const checkboxes = bench.getByRole('checkbox', { name: /Complete set \d of Bench Press/ });
  const completeBackground = 'rgb(217, 245, 233)';
  const pendingBackground = 'rgb(247, 247, 252)';
  const pendingHeader = await toggle.evaluate(element => getComputedStyle(element).backgroundColor);
  await toggle.tap();
  await expect(sets.first()).toHaveCSS('background-color', completeBackground);
  await expect(sets.nth(1)).toHaveCSS('background-color', pendingBackground);
  await bench.getByRole('button', { name: 'Add set', exact: true }).tap();
  await checkboxes.nth(1).check();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(sets.nth(1)).toHaveCSS('background-color', completeBackground);
  await expect(toggle).toHaveCSS('background-color', pendingHeader);
  await sets.nth(1).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('completed-and-pending-sets.png'), animations: 'disabled' });
  await checkboxes.nth(2).check();
  await expect(toggle).toContainText('3 of 4 sets completed');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await checkboxes.nth(3).check();
  await expect(toggle).toContainText('4 of 4 sets completed');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toHaveCSS('background-color', completeBackground);
  await expect(toggle).toBeFocused();
  await page.screenshot({ path: test.info().outputPath('completed-exercise.png'), animations: 'disabled' });
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  const after = await storedSession(page);
  expect(after.exercises[0].sets.slice(0, 3)).toEqual(before.exercises[0].sets.map(set => ({ ...set, done: true })));
  expect(after.exercises[1]).toEqual(before.exercises[1]);
  await toggle.tap();
  await checkboxes.nth(1).uncheck();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(sets.nth(1)).toHaveCSS('background-color', pendingBackground);
  await expect(toggle).toHaveCSS('background-color', pendingHeader);
  await checkboxes.nth(1).check();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('tapping the final set keeps the collapsed exercise in view below the rest timer', async ({ page }) => {
  await openSession(page, 'active', 'metric', false);
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('tac_demo_db')!);
    const exercises = db.sessions[0].exercises as WorkoutSession['exercises'];
    exercises[0].sets[1].done = true;
    const laterExercise = exercises[1];
    exercises.push(...Array.from({ length: 10 }, (_, index) => ({ ...laterExercise, name: `Exercise ${index + 3}` })));
    localStorage.setItem('tac_demo_db', JSON.stringify(db));
    localStorage.setItem('tac_rest_timer_enabled', 'true');
  });
  await page.reload();

  const bench = page.getByRole('region', { name: 'Bench Press', exact: true });
  const toggle = bench.getByTestId('workout-exercise-toggle');
  await toggle.tap();
  await bench.getByText('Complete set', { exact: true }).tap();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await expect(toggle).toBeInViewport({ ratio: 1 });
  const timer = page.getByTestId('rest-timer');
  await expect.poll(async () => {
    const header = (await toggle.boundingBox())!;
    const rest = (await timer.boundingBox())!;
    return header.y - rest.y - rest.height;
  }).toBeGreaterThanOrEqual(0);
});

test('recording takes priority over secondary options and finishing on mobile', async ({ page }) => {
  await openSession(page);
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!));
  const finish = page.getByRole('button', { name: 'Finish workout', exact: true });
  await expect(finish).toHaveClass(/MuiButton-text/);
  await expect(page.getByRole('button', { name: 'Cancel workout', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find an alternative with AI', exact: true })).toHaveCount(0);
  const row = page.getByTestId('workout-set').first();
  const weightBounds = await row.getByLabel('kg', { exact: true }).boundingBox();
  const repsBounds = await row.getByLabel('Reps', { exact: true }).boundingBox();
  const completeBounds = await row.getByRole('checkbox').boundingBox();
  expect(Math.abs(weightBounds!.y - repsBounds!.y)).toBeLessThan(3);
  expect(completeBounds!.y).toBeGreaterThan(weightBounds!.y + weightBounds!.height);
  expect(completeBounds!.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: test.info().outputPath('workout-focused-320.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 320, height: 390 });
  for (const name of ['Bench Press', 'Cable Curl']) {
    const weight = page.getByRole('region', { name, exact: true }).getByLabel('kg', { exact: true }).first();
    await weight.evaluate(element => element.scrollIntoView({ block: 'center' }));
    await weight.tap();
    await weight.fill('72.5');
    await expect(weight).toBeFocused();
    await expect(weight).toHaveValue('72.5');
    expect(await weight.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom < window.innerHeight - 70
        && element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
        && parseFloat(getComputedStyle(element).fontSize) >= 16;
    })).toBe(true);
  }
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!));
  expect(after.routines).toEqual(before.routines);
  expect(after.logs).toEqual(before.logs);
  await page.getByRole('region', { name: 'Cable Curl', exact: true }).getByLabel('kg', { exact: true }).evaluate(element => element.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: test.info().outputPath('compact-mobile-recording.png') });
  await completeWorkoutSets(page);
  await expect(finish).toHaveClass(/MuiButton-contained/);
  await finish.scrollIntoViewIfNeeded();
  const lastExercise = await page.getByRole('region', { name: 'Cable Curl', exact: true }).boundingBox();
  const finishBounds = await finish.boundingBox();
  expect(finishBounds!.y).toBeGreaterThanOrEqual(lastExercise!.y + lastExercise!.height);
  await finish.tap();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect((await storedSession(page)).exercises[1].sets[0].weight_kg).toBe(72.5);
});

test('mobile workout fields stay clear of navigation and the rest timer when the keyboard opens', async ({ page }) => {
  await openSession(page);
  await page.evaluate(() => localStorage.setItem('tac_rest_timer_enabled', 'true'));
  await page.reload();
  await openWorkoutExercises(page);
  const before = await storedSession(page);
  const timer = page.getByTestId('rest-timer');
  const countdown = timer.getByRole('timer');
  const pause = timer.getByRole('button', { name: 'Pause', exact: true });
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await timer.getByRole('button', { name: 'Start rest', exact: true }).tap();
  await expect(pause).toBeVisible();
  await expect(nav).toBeVisible();
  const set = page.getByRole('region', { name: 'Bench Press', exact: true }).getByTestId('workout-set').nth(1);
  const weight = set.getByLabel('kg', { exact: true });
  const reps = set.getByLabel('Reps', { exact: true });
  await weight.evaluate(field => field.scrollIntoView({ block: 'center' }));
  await weight.tap();
  await page.setViewportSize({ width: 320, height: 300 });
  await expect(nav).toBeHidden({ timeout: 5_000 });
  await expect(pause).toBeHidden();
  await expect(countdown).toBeInViewport();
  await expect(countdown).toHaveText(/^02:\d{2}$/);
  expect((await timer.boundingBox())!.height).toBeLessThan(60);
  await expect.poll(() => weight.evaluate(field => {
    const bounds = field.getBoundingClientRect();
    const top = document.querySelector('[data-testid="rest-timer"]')!.getBoundingClientRect().bottom;
    return bounds.top >= top && bounds.bottom <= window.innerHeight
      && document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === field;
  })).toBe(true);
  await weight.fill('62.5');
  await reps.tap();
  await expect(reps).toBeFocused();
  await reps.fill('10');
  await expect(nav).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('compact-mobile-keyboard.png'), animations: 'disabled' });

  await page.setViewportSize({ width: 320, height: 700 });
  await expect(reps).toBeFocused();
  await expect(nav).toBeVisible();
  await expect(pause).toBeVisible();
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  before.exercises[0].load_basis_review_required = false;
  before.exercises[0].sets[1] = { weight_kg: 62.5, reps: 10, done: false };
  expect(await storedSession(page)).toEqual(before);
});

test('mixed machine units convert to canonical kilograms and persist without repeated-conversion drift', async ({ page }) => {
  await openSession(page);
  const bench = page.getByRole('region', { name: 'Bench Press', exact: true });
  const curl = page.getByRole('region', { name: 'Cable Curl', exact: true });
  await expect(bench.getByText('Rest 180s', { exact: true })).toBeVisible();
  await expect(bench.getByRole('textbox', { name: 'Exercise notes', exact: true })).not.toBeVisible();
  await bench.getByTestId('exercise-notes').locator('summary').click();
  await expect(bench.getByRole('textbox', { name: 'Exercise notes', exact: true })).toHaveValue('Original prescription: 3 × 6–10 reps. Keep 1–2 RIR.');
  await revealTrainingOptions(page);
  await bench.getByRole('button', { name: 'lb', exact: true }).tap();
  await expect(bench.getByLabel('lb', { exact: true }).first()).toHaveValue('132.28');
  await bench.getByLabel('lb', { exact: true }).first().fill('100.125');
  await expect(bench.getByLabel('lb', { exact: true }).first()).toHaveValue('100.125');
  await bench.getByLabel('lb', { exact: true }).first().fill('100');
  await expect(bench.getByTestId('workout-set').first().getByText('≈ 45.36 kg', { exact: true })).toBeVisible();
  await expect(curl.getByLabel('kg', { exact: true })).toHaveValue('20');
  await expect(bench.getByText('Target: 3×10 · 132.28 lb', { exact: true })).toBeVisible();
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  let session = await storedSession(page);
  expect(session.exercises[0].weight_unit).toBe('lb');
  expect(session.exercises[0].sets[0].weight_kg).toBeCloseTo(45.359237, 8);
  expect(session.exercises[1].sets[0].weight_kg).toBe(20);
  await page.reload();
  await openWorkoutExercises(page);
  await expect(bench.getByLabel('lb', { exact: true }).first()).toHaveValue('100');
  await revealTrainingOptions(page);
  await bench.getByRole('button', { name: 'kg', exact: true }).tap();
  await expect(bench.getByLabel('kg', { exact: true }).first()).toHaveValue('45.36');
  await revealTrainingOptions(page);
  await bench.getByRole('button', { name: 'lb', exact: true }).tap();
  await expect(bench.getByLabel('lb', { exact: true }).first()).toHaveValue('100');
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  session = await storedSession(page);
  expect(session.exercises[0].sets[0].weight_kg).toBeCloseTo(45.359237, 8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const touchTargets = await bench.getByRole('button').evaluateAll(buttons => buttons.map(button => {
    const rect = button.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }));
  expect(touchTargets.every(rect => rect.width >= 44 && rect.height >= 44)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('mixed-units-320px.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 844, height: 390 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Finish workout', exact: true }).tap();
  await confirmWorkoutFinish(page);
  await expect(page).toHaveURL(/\/dashboard$/);
  const log = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!).logs['2026-01-05']);
  expect(log.exercise_log[0].weight_unit).toBe('lb');
  expect(log.exercise_log[0].weight_kg).toBeCloseTo(45.359237, 8);
  expect(log.exercise_log[0].notes).toContain('100 lb');
});

test('removes an accidental added set and undo restores its recorded values', async ({ page }) => {
  await openSession(page);
  const bench = page.getByRole('region', { name: 'Bench Press', exact: true });
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!));
  await expect(page.getByText('1 of 4 sets completed', { exact: true })).toBeVisible();
  await bench.getByRole('button', { name: 'Add set', exact: true }).tap();
  const added = bench.getByTestId('workout-set').nth(3);
  await added.getByLabel('kg', { exact: true }).fill('62.5');
  await added.getByLabel('Reps', { exact: true }).fill('11');
  await added.getByRole('checkbox').check();
  await expect(page.getByText('2 of 5 sets completed', { exact: true })).toBeVisible();
  await revealTrainingOptions(page);
  await bench.getByRole('button', { name: 'Remove set 4', exact: true }).tap();
  await expect(bench.getByTestId('workout-set')).toHaveCount(3);
  await expect(page.getByText('1 of 4 sets completed', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect(bench.getByTestId('workout-set')).toHaveCount(4);
  await expect(added.getByLabel('kg', { exact: true })).toHaveValue('62.5');
  await expect(added.getByLabel('Reps', { exact: true })).toHaveValue('11');
  await expect(added.getByRole('checkbox')).toBeChecked();
  await revealTrainingOptions(page);
  await bench.getByRole('button', { name: 'Remove set 4', exact: true }).tap();
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await page.reload();
  await openWorkoutExercises(page);
  await expect(bench.getByTestId('workout-set')).toHaveCount(3);
  await revealTrainingOptions(page);
  await expect(page.getByRole('region', { name: 'Cable Curl', exact: true })
    .getByRole('button', { name: 'Remove set 1', exact: true })).toBeDisabled();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!));
  expect(after.routines).toEqual(before.routines);
  expect(after.logs).toEqual(before.logs);
});

test('Back flushes the latest edit before leaving and retries a failed autosave', async ({ page }) => {
  await openSession(page);
  const bench = page.getByRole('region', { name: 'Bench Press', exact: true });
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'tac_demo_db') {
        Storage.prototype.setItem = original;
        throw new DOMException('Demo write interrupted', 'QuotaExceededError');
      }
      original.call(this, key, value);
    };
  });
  await bench.getByLabel('kg', { exact: true }).first().fill('72.5');
  await expect(page.getByText('Changes not saved', { exact: true })).toBeVisible();
  expect((await storedSession(page)).exercises[0].sets[0].weight_kg).toBe(60);
  await page.getByRole('button', { name: 'Retry', exact: true }).tap();
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  expect((await storedSession(page)).exercises[0].sets[0].weight_kg).toBe(72.5);
  await bench.getByLabel('kg', { exact: true }).first().fill('75');
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.waitForURL('**/routines/session-ux-plan');
  expect((await storedSession(page)).exercises[0].sets[0].weight_kg).toBe(75);
  await page.goto('/routines/session-ux-plan/session/session-ux');
  await openWorkoutExercises(page);
  await expect(bench.getByLabel('kg', { exact: true }).first()).toHaveValue('75');
});

test('completed workouts are read only and legacy exercises use profile units', async ({ page }) => {
  await openSession(page, 'completed', 'imperial');
  const before = await storedSession(page);
  await expect(page.getByText('Completed workout · edit to make corrections', { exact: true })).toBeVisible();
  await expect(page.getByRole('spinbutton')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Finish workout', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add set', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Remove set/ })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Cable Curl', exact: true }).getByText('44.09 lb × 12', { exact: true })).toBeVisible();
  for (const checkbox of await page.getByRole('checkbox').all()) await expect(checkbox).toBeDisabled();
  await page.getByRole('button', { name: 'Language', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'Español' }).tap();
  await expect(page.getByText('Entrenamiento completado · puedes editarlo para corregirlo', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await storedSession(page)).toEqual(before);
  await page.screenshot({ path: test.info().outputPath('completed-session-landscape.png'), animations: 'disabled' });
});

test('failed completion is atomic and Back preserves the latest unsaved weight', async ({ page }) => {
  await openSession(page);
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!));
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Object.assign(window, { restoreWorkoutStorage: () => { Storage.prototype.setItem = original; } });
    Storage.prototype.setItem = function (key, value) {
      if (key === 'tac_demo_db') throw new DOMException('Interrupted workout save', 'QuotaExceededError');
      original.call(this, key, value);
    };
  });
  await page.getByRole('region', { name: 'Bench Press', exact: true }).getByLabel('kg', { exact: true }).first().fill('75');
  await page.getByRole('button', { name: 'Finish workout', exact: true }).tap();
  await confirmWorkoutFinish(page);
  await expect(page.getByText('Changes not saved', { exact: true })).toBeVisible();
  const failed = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!));
  expect(failed.sessions[0].status).toBe('active');
  expect(failed.routines).toEqual(before.routines);
  expect(failed.logs).toEqual(before.logs);
  await page.evaluate(() => (window as Window & { restoreWorkoutStorage: () => void }).restoreWorkoutStorage());
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(page).toHaveURL(/\/routines\/session-ux-plan$/);
  expect((await storedSession(page)).exercises[0].sets[0].weight_kg).toBe(75);
  await page.goto('/routines/session-ux-plan/session/session-ux');
  await page.getByRole('button', { name: 'Finish workout', exact: true }).tap();
  await confirmWorkoutFinish(page);
  await expect(page).toHaveURL(/\/dashboard$/);
  const completed = await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!));
  expect(completed.routines[0].session_count).toBe(1);
  expect(completed.logs['2026-01-05'].exercise_log[0].weight_kg).toBe(75);
  // Reopening the session is read-only and cannot count the workout twice.
  await page.goto('/routines/session-ux-plan/session/session-ux');
  await expect(page.getByText('Completed workout · edit to make corrections', { exact: true })).toBeVisible();
  expect((await page.evaluate(() => JSON.parse(localStorage.getItem('tac_demo_db')!))).routines[0].session_count).toBe(1);
});
