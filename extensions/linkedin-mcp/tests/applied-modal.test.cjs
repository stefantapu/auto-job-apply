const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
const functions = source.slice(source.indexOf('  function isPostApplyModalText('),
  source.indexOf('  function scheduleDismissAppliedModal('));
const sentText = 'Your application was sent to Modjo! You can keep track of your application in the "Applied" tab of My Jobs Next, continue your search There are more jobs similar to this one.';

function setup({ kind = 'dialog', text = sentText, enabled = true, visible = true, disabled = false, dismissButton = true, shadow = false } = {}) {
  let clicks = 0;
  const body = { parentElement: null };
  const button = {
    innerText: dismissButton ? '' : 'Not now', disabled, visible,
    getAttribute: () => null,
    click: () => { clicks += 1; }
  };
  const modal = {
    innerText: text, textContent: text, visible, parentElement: body,
    // The supplied native dialog has a top-level Dismiss button and nested toast dismissals.
    querySelector: () => dismissButton ? button : null,
    querySelectorAll: () => [button]
  };
  button.parentElement = modal;
  const modalRoot = {
    querySelectorAll: (selector) => {
      if (selector === 'button') return [button];
      if (kind === 'legacy' && selector.includes('.artdeco-modal')) return [modal];
      if (kind === 'dialog' && selector.split(',').some(s => /^dialog(?:\[open\])?$/.test(s.trim()))) return [modal];
      if (kind === 'aria-modal' && selector.includes('[aria-modal="true"]')) return [modal];
      return [];
    }
  };
  const document = shadow ? { body, querySelectorAll: () => [], getElementById: () => ({ shadowRoot: modalRoot }) }
    : { ...modalRoot, body, getElementById: () => null };
  const context = vm.createContext({
    document, autoDismissAppliedModal: enabled, isJobsPage: () => true,
    isVisible: (node) => node.visible,
    normalizeText: (value) => value.replace(/\s+/g, ' ').trim(),
    getVisibleText: (node) => node.innerText
  });
  vm.runInContext(functions, context);
  return { context, modalRoot, dismiss: () => context.dismissAppliedModal(), clicks: () => clicks,
    setText: (value) => { modal.innerText = modal.textContent = value; } };
}

test('closes the supplied Easy Apply confirmation inside interop-outlet shadow root', () => {
  const fixture = setup({ kind: 'legacy', shadow: true,
    text: 'Next best action Your application was sent to Groupe iliad! You can keep track of your application in the "Applied" tab of My Jobs Turn your resume into a profile that recruiters notice Not now Update profile' });
  fixture.dismiss();
  assert.equal(fixture.clicks(), 1);
});

test('leaves an unfinished Easy Apply form inside the shadow root open', () => {
  const fixture = setup({ kind: 'legacy', shadow: true, text: 'Review your application Submit application' });
  fixture.dismiss();
  assert.equal(fixture.clicks(), 0);
});

test('observes a late-attached shadow root and dismisses when its form becomes a confirmation', () => {
  const fixture = setup({ kind: 'legacy', shadow: true, text: 'Review your application' });
  const observed = new Map();
  let callback;
  let enhancements = 0;
  fixture.context.document.getElementById = () => null;
  fixture.context.MutationObserver = class {
    constructor(handler) { callback = handler; }
    observe(root, options) { observed.set(root, options); }
  };
  fixture.context.enhanceLinkedInJob = () => { enhancements++; fixture.dismiss(); };
  fixture.context.scheduleDismissAppliedModal = () => fixture.dismiss();
  vm.runInContext(source.slice(source.indexOf('  const observer = new MutationObserver('),
    source.indexOf('  window.setInterval(() => {', source.indexOf('  const observer = new MutationObserver('))), fixture.context);
  assert.equal(observed.size, 1);
  fixture.context.document.getElementById = () => ({ shadowRoot: fixture.modalRoot });
  fixture.context.observeAppliedModalRoots();
  assert.equal(observed.size, 2);
  assert.equal(fixture.clicks(), 0);
  fixture.setText(sentText);
  assert.equal(observed.get(fixture.modalRoot).characterData, true);
  callback([{ type: 'characterData' }]);
  assert.equal(enhancements, 1, 'the job pane is enhanced before the mutation callback returns');
  assert.equal(fixture.clicks(), 1);
  fixture.context.observeAppliedModalRoots();
  assert.equal(observed.size, 2);
});

for (const kind of ['legacy', 'dialog', 'aria-modal']) {
  test(`closes screenshot confirmation in ${kind} container with toggle on`, () => {
    const fixture = setup({ kind });
    fixture.dismiss();
    assert.equal(fixture.clicks(), 1);
  });
}

const shortConfirmation = 'Your application was sent to Capitole! Next, continue your search';
test('falls back to Not now for native and legacy confirmations without Dismiss', () => {
  for (const [kind, text] of [
    ['dialog', sentText],
    ['dialog', shortConfirmation],
    ['legacy', 'Added to your applied jobs Next, continue your search']
  ]) {
    const fixture = setup({ kind, text, dismissButton: false });
    assert.equal(fixture.dismiss(), 1, text);
    assert.equal(fixture.clicks(), 1, text);
  }
});

test('dismisses during the mutation callback, before a timer can allow a paint', () => {
  const fixture = setup();
  fixture.context.dismissTimer = null;
  fixture.context.window = { setTimeout: () => 1 };
  vm.runInContext(source.slice(source.indexOf('  function scheduleDismissAppliedModal('),
    source.indexOf('  function scheduleEnhance(')), fixture.context);
  fixture.context.scheduleDismissAppliedModal();
  assert.equal(fixture.clicks(), 1);
});

for (const [name, options, text, fallbackText] of [
  ['toggle off', { enabled: false }, sentText, shortConfirmation],
  ['hidden confirmation', { visible: false }, sentText, shortConfirmation],
  ['disabled dismissal', { disabled: true }, sentText, shortConfirmation],
  ['application form', {}, 'Submit your application to Modjo! Next, continue your search', 'Apply to Capitole Next, continue your search'],
  ['unrelated dialog', {}, 'There are more jobs similar to this one. Not now', 'Discard your application? Not now']
]) {
  test(`leaves ${name} untouched`, () => {
    for (const dismissButton of [true, false]) {
      const fixture = setup({ ...options, dismissButton, text: dismissButton ? text : fallbackText });
      const label = dismissButton ? 'Dismiss' : 'Not now';
      assert.equal(fixture.dismiss(), 0, label);
      assert.equal(fixture.clicks(), 0, label);
    }
  });
}
