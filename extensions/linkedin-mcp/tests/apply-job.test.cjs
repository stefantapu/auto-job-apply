const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../content.js'), 'utf8');

function control(text, overrides = {}) {
  return { text, dataset: {}, visible: true, getAttribute: () => null, closest: () => null, ...overrides };
}
function resolve(controls, fallback = false) {
  const document = {};
  const context = vm.createContext({ document,
    getJobSurface: () => fallback ? document : { querySelectorAll: () => controls },
    normalizeText: (s) => s.trim(), getVisibleText: (node) => node.text,
    isVisible: (node) => node.visible
  });
  vm.runInContext(source.slice(source.indexOf('  function getCurrentJobApplyButton('),
    source.indexOf('  let mcpActionPending = false;')), context);
  return context.getCurrentJobApplyButton();
}

for (const text of ['Apply', 'Easy Apply']) test(`finds native ${text}`, () => {
  const button = control(text);
  assert.equal(resolve([control('Save'), button, control('Submit application')]), button);
});

test('supports accessible Apply labels', () => {
  const button = control('', { getAttribute: (name) => name === 'aria-label' ? 'Apply to Company' : null });
  assert.equal(resolve([button]), button);
});

test('refuses missing, ambiguous, disabled, hidden, injected and dialog controls', () => {
  for (const controls of [[], [control('Apply'), control('Apply')],
    [control('Apply', { disabled: true })], [control('Apply', { visible: false })],
    [control('Apply', { dataset: { ljtcAction: 'custom' } })],
    [control('Apply', { closest: () => ({}) })], [control('Submit application')],
    [control('Apply', { getAttribute: (name) => name === 'aria-disabled' ? 'true' : null })]
  ]) assert.equal(resolve(controls), null);
});

test('never searches the whole document when the selected job surface is missing', () => {
  assert.equal(resolve([control('Apply')], true), null);
});
