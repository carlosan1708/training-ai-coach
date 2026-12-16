const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');

// Render the real MUI accordion offline. Only stub the editor, which
// brings in browser-only Firebase and Vite.
for (const extension of ['.ts', '.tsx']) {
  require.extensions[extension] = (module, filename) => {
    if (/WorkoutSessionActions\.tsx$/.test(filename)) {
      module.exports = () => null;
      return;
    }
    module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText, filename);
  };
}

require('../src/i18n/index.ts');
const WorkoutSessionSummary = require('../src/components/workouts/WorkoutSessionSummary.tsx').default;

const session = {
  id: 'saved-workout', routine_name: 'Saved routine', status: 'completed', date: '2026-10-16',
  exercises: [{ name: 'Saved exercise', images: ['demos/9009.jpg'], sets: [{ done: true, reps: 11, weight_kg: 17.5 }] }],
};

function render(initiallyExpanded) {
  return renderToStaticMarkup(createElement(WorkoutSessionSummary, {
    session, initiallyExpanded, preferredUnit: 'kg', onSaved() {}, onDeleted() {},
  }));
}

test('a collapsed workout mounts only its summary', () => {
  const markup = render(false);
  assert.match(markup, />Saved routine</);
  assert.equal(markup.includes('data-testid="session-volume"'), false);
  assert.equal(markup.includes('>Saved exercise<'), false);
});

test('a workout opened through a saved-session link mounts the recorded detail immediately', () => {
  const markup = render(true);
  assert.equal(markup.includes('data-testid="session-volume"'), true);
  assert.match(markup, />Saved exercise</);
  assert.ok(markup.includes('/demos/9009.gif'));
  assert.match(markup, />17\.5 kg</);
});
