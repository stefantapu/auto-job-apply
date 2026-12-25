const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const source = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

function card(id, labels = [], options = {}) {
  const node = {
    visible: true, removed: false, clicks: 0,
    classList: {
      hidden: false,
      contains() { return this.hidden; },
      toggle(name, value) { this.hidden = value; }
    },
    getAttribute(name) { return name === 'componentkey' ? `job-card-component-ref-${id}` : name === 'role' ? 'button' : null; },
    querySelectorAll(selector) { return selector === 'button[aria-label]' ? [] : labels.map(textContent => ({ textContent })); },
    remove() { this.removed = true; },
    scrollIntoView() {}, click() { this.clicks++; }, ...options
  };
  return node;
}
function load(nodes, current = '2', actions = []) {
  const context = vm.createContext({
    document: { querySelectorAll: () => nodes.filter(n => !n.removed) },
    hideAppliedJobs: true,
    getCurrentJobId: () => current,
    normalizeText: text => text.trim(), isVisible: node => node.visible && !node.classList?.hidden,
    getJobSurface: () => ({ querySelectorAll: () => actions })
  });
  vm.runInContext(source.slice(source.indexOf('  // Keep the removed selection'),
    source.indexOf('  function hasMetadataSeparator('))
    + source.slice(source.indexOf('  function isUndoDismissButton('), source.indexOf('  function getCurrentJobDismissButton(')), context);
  return { context, select(id) { current = id; } };
}

test('hides Applied cards, deduplicates nested IDs, preserves other statuses', () => {
  const nodes = [card('1', ['Easy Apply']), card('2', ['Applied']), card('2', ['Applied']), card('3', ['Viewed']), card('4', ['Applied Materials engineer'])];
  const { context: c } = load(nodes);
  c.removeAppliedJobCards();
  assert.deepEqual(Array.from(c.getJobListCards(), card => card.id), ['1', '2', '3', '4']);
  assert.deepEqual(nodes.map(node => node.classList.hidden), [false, true, false, false, false]);
  assert.ok(nodes.every(node => !node.removed), 'filtering must keep the original cards mounted');
});

test('navigation keeps DOM order, skips applied and hidden cards, respects boundaries', () => {
  const nodes = [card('1'), card('2'), card('3', ['Applied']), card('4', [], { visible: false }), card('5')];
  const { context: c, select } = load(nodes);
  c.navigateJob(1);
  assert.equal(nodes[4].clicks, 1);
  assert.equal(nodes[2].classList.hidden, true);
  assert.equal(c.getAdjacentJob(-1).id, '1');
  select('1'); assert.equal(c.getAdjacentJob(-1), null);
  select('5'); assert.equal(c.getAdjacentJob(1), null);
  select('999'); assert.equal(c.getAdjacentJob(1), null);
});

test('Previous and Next skip native dismissals and can select the card after restoration', () => {
  let dismissed = true;
  const hidden = card('2', [], {
    querySelectorAll(selector) {
      return selector === 'button[aria-label]' ? [action(dismissed ? 'Job is dismissed, undo' : 'Dismiss job')] : [];
    }
  });
  const nativeStatus = card('4', ["We won't recommend this job anymore."]);
  const nodes = [card('1'), hidden, card('3'), nativeStatus, card('5')];
  const { context: c, select } = load(nodes, '3');
  c.navigateJob(-1);
  c.navigateJob(1);
  assert.equal(nodes[0].clicks, 1);
  assert.equal(nodes[4].clicks, 1);
  assert.equal(hidden.clicks, 0);
  assert.equal(nativeStatus.clicks, 0);
  dismissed = false;
  assert.equal(c.getAdjacentJob(-1).id, '2');
  select('4');
  assert.equal(c.getAdjacentJob(1).id, '5');
});

test('hiding selected Applied card retains both navigation directions', () => {
  const nodes = [card('1'), card('2', ['Applied']), card('3', ['Applied']), card('4')];
  const { context: c, select } = load(nodes);
  c.removeAppliedJobCards();
  c.removeAppliedJobCards(); // Mutation observer's next pass must retain position.
  assert.equal(c.getAdjacentJob(-1).id, '1');
  assert.equal(c.getAdjacentJob(1).id, '4');
  const reinserted = card('2', ['Applied']);
  nodes.splice(1, 1, reinserted);
  c.removeAppliedJobCards();
  assert.equal(reinserted.classList.hidden, true);
  assert.equal(c.getAdjacentJob(-1).id, '1');
  assert.equal(c.getAdjacentJob(1).id, '4');
  select('4'); c.removeAppliedJobCards();
  assert.equal(c.getAdjacentJob(-1).id, '1');
});

function action(label, options = {}) {
  return { textContent: label, dataset: {}, visible: true,
    getAttribute: name => name === 'aria-label' ? label : null,
    closest: () => null, ...options };
}
test('Apply resolves only available native actions and ignores injected controls', () => {
  for (const label of ['Apply on company website', 'Easy Apply', 'Apply to Engineer at Company']) {
    const native = action(label);
    const { context: c } = load([], '2', [action('Apply', { dataset: { ljtcAction: 'apply' } }), action('Apply', { disabled: true }), action('Apply', { visible: false }), action('Apply', { closest: () => ({}) }), native]);
    assert.equal(c.getNativeApplyButton(), native);
  }
  assert.equal(load([], '2', [action('Applied'), action('Save the job')]).context.getNativeApplyButton(), null);
});

test('Hide all dismisses only Skip jobs on the current page, including cards mounted by scrolling', async () => {
  const clicks = [];
  const location = { href: 'https://www.linkedin.com/jobs/search-results/?start=25&currentJobId=1' };
  let nextPage = false;
  function result(id, { applied = false, dismissed = false, filtered = false } = {}) {
    const native = action(dismissed ? 'Job is dismissed, undo' : 'Dismiss job', {
      visible: !filtered, click() {
        clicks.push(id);
        location.href = `https://www.linkedin.com/jobs/search-results/?currentJobId=2&start=${nextPage ? 50 : 25}&trackingId=new`;
      }
    });
    return card(id, [], {
      closest: () => filtered ? {} : null,
      querySelectorAll(selector) {
        if (selector === 'button') return [native];
        if (selector.startsWith('p, span')) return applied ? [{ textContent: 'Applied' }] : [];
        return [];
      }
    });
  }
  const first = [result('1'), result('2'), result('3'), result('4', { applied: true }), result('5', { dismissed: true })];
  const later = [first[0], result('6', { filtered: true }), result('7')];
  const list = { isConnected: true, scrollTop: 0, clientHeight: 100, scrollHeight: 200,
    querySelector: () => null, querySelectorAll: () => list.scrollTop ? later : first };
  for (const node of [...first, ...later]) node.parentElement = list;
  const button = { dataset: { defaultLabel: 'Hide all' } };
  const context = vm.createContext({
    URL, location, window: { setTimeout: resolve => resolve() },
    document: { querySelector: selector => selector.includes('.jobs-search-results-list') ? list : null },
    LjtcTraversal: require('../traversal.js'),
    linkedInResultsScope: require('../results-scope.js'),
    LjtcAssessmentUI: { isUnsuitable: id => ['1', '4', '5', '6'].includes(id), permit: () => true },
    hideAllPending: false, normalizeText: text => text.trim(), isVisible: node => node.visible,
    HIDE_ALL_ACTION_ID: 'ljtc-hide-all'
  });
  function extract(start, end) {
    return source.slice(source.indexOf(start), source.indexOf(end));
  }
  vm.runInContext(extract('  function isUndoDismissButton(', '  // Keep the removed selection')
    + extract('  function getJobListCards(', '  function removeAppliedJobCards(')
    + extract('  async function hideUnsuitableJobs(', '  function createDismissJobButton('), context);
  await Promise.all([context.hideUnsuitableJobs(button), context.hideUnsuitableJobs(button)]);
  assert.deepEqual(clicks, ['1', '6']);
  assert.equal(button.textContent, 'Hide all');

  nextPage = true;
  clicks.length = 0;
  await context.hideUnsuitableJobs(button);
  assert.deepEqual(clicks, ['1']);
});

test('compact job pane stays compact after submission and releases an incomplete pane on return', () => {
  function element(...children) {
    const classes = new Set();
    const node = { children, dataset: {}, classList: classes, contains(target) {
      return target === this || children.some(child => child.contains(target));
    } };
    classes.remove = name => classes.delete(name);
    children.forEach((child, index) => {
      child.parentElement = node;
      child.previousElementSibling = children[index - 1];
      child.nextElementSibling = children[index + 1];
    });
    return node;
  }
  const company = element(), title = element(), toolbar = element(), meta = element(), chips = element();
  const apply = element(), save = element();
  const actions = element(element(apply), element(save));
  const summary = element(element(title), meta, chips);
  const header = element(element(company, toolbar, summary, element(actions)));
  const premium = element(), status = element();
  const details = element(premium, element(status));
  const pane = element(header, details);
  toolbar.closest = () => pane;
  let nativeAction = apply;
  let applied = false;
  header.querySelector = () => nativeAction;
  toolbar.compareDocumentPosition = () => 4;
  const context = vm.createContext({ document: {}, Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, getJobTitleLink: () => title,
    LjtcTraversal: { hasResultsList: () => true, appliedStatus: () => applied ? status : null }, JOB_ACTIONS_SELECTOR: 'button',
    compactJobPane: null, compactJobBlocks: new Set() });
  vm.runInContext(source.slice(source.indexOf('  function updateCompactJobPane('),
    source.indexOf('  function insertTopButton(')), context);
  context.updateCompactJobPane(toolbar);
  assert.ok(pane.classList.has('ljtc-compact-job-pane'));
  assert.ok(actions.parentElement.classList.has('ljtc-compact-job-hidden'));
  assert.ok(details.classList.has('ljtc-compact-job-hidden'));
  assert.ok([title, toolbar, chips, apply, save].every(node => !node.classList.has('ljtc-compact-job-hidden')));
  assert.ok(details.parentElement.contains(details));
  toolbar.dataset.ljtcPlacement = 'sdui-top-actions';
  context.updateCompactJobPane(toolbar);
  assert.ok(summary.classList.has('ljtc-compact-job-hidden'));
  assert.ok([toolbar, company, company.parentElement].every(node => !node.classList.has('ljtc-compact-job-hidden')));
  assert.ok(summary.contains(title) && summary.contains(meta) && summary.contains(chips));
  nativeAction = null;
  applied = true;
  context.updateCompactJobPane(toolbar);
  assert.ok(pane.classList.has('ljtc-compact-job-pane'));
  assert.ok(summary.classList.has('ljtc-compact-job-hidden'));
  assert.ok(details.classList.has('ljtc-compact-job-hidden'));
  applied = false;
  context.updateCompactJobPane(toolbar);
  assert.equal(pane.classList.size, 0);
  assert.equal(summary.classList.size, 0);
  assert.equal(details.classList.size, 0);
  nativeAction = apply;
  context.updateCompactJobPane(toolbar);
  assert.ok(pane.classList.has('ljtc-compact-job-pane'));
  assert.ok(details.classList.has('ljtc-compact-job-hidden'));
  context.updateCompactJobPane(null);
  assert.equal(pane.classList.size, 0);
  assert.equal(actions.parentElement.classList.size, 0);
  assert.equal(details.classList.size, 0);
});

test('control updates do not repeat observed disabled mutations', () => {
  let writes = 0;
  const values = new Map();
  const buttons = new Map(['ljtc-previous-job', 'ljtc-next-job', 'ljtc-apply-job'].map(id => [id, {
    textContent: 'Apply', dataset: {}, get disabled() { return values.get(id) || false; },
    set disabled(value) { writes++; values.set(id, value); }
  }]));
  const wrapper = { querySelector: selector => buttons.get(selector.match(/="([^"]+)"/)[1]) };
  const actions = [];
  const { context: c } = load([], '2', actions);
  c.updateJobControls(wrapper);
  assert.equal(writes, 3);
  c.updateJobControls(wrapper);
  assert.equal(writes, 3);
  const apply = buttons.get('ljtc-apply-job');
  actions.push(action('Easy Apply'));
  c.updateJobControls(wrapper);
  assert.equal(apply.dataset.ljtcApplyMode, 'easy');
  actions[0] = action('Apply on company website');
  c.updateJobControls(wrapper);
  assert.equal(apply.dataset.ljtcApplyMode, 'standard');
  c.updateJobControls(wrapper);
  assert.equal(writes, 4);
});

test('the pinned toolbar survives replacement of the right column and reserves space in the new header', () => {
  function element() {
    const classes = new Set();
    return {
      children: [], dataset: {}, isConnected: true, offsetHeight: 150,
      style: { setProperty(key, value) { this[key] = value; }, removeProperty(key) { delete this[key]; } },
      classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
      appendChild(child) { this.children.push(child); child.parentElement = this; },
      contains(child) { return this === child || this.children.some(node => node.contains(child)); },
      remove() { this.isConnected = false; },
      addEventListener() {}, querySelector: () => null,
      getBoundingClientRect() { return { top: this.top ?? 50, left: 440, width: 620, height: 800 }; }
    };
  }
  function details(slotTop) {
    const pane = element(), header = element(), actions = element(), title = element();
    pane.appendChild(header);
    header.appendChild(actions);
    header.appendChild(title);
    actions.dataset.ljtcPlacement = 'sdui-top-actions';
    const append = actions.appendChild.bind(actions);
    actions.appendChild = slot => {
      append(slot);
      slot.getBoundingClientRect = () => ({
        top: slotTop + (parseInt(header.style['--ljtc-job-header-offset'], 10) || 0)
      });
    };
    return { pane, actions, title };
  }
  const first = details(340), second = details(290), body = element();
  let jobId = '1', title = first.title;
  const c = vm.createContext({
    document: { body, createElement: element },
    window: { getComputedStyle: () => ({ backgroundColor: '#202020' }) },
    location: { pathname: '/jobs/search-results/', href: 'https://www.linkedin.com/jobs/search-results/' },
    pinnedJobToolbar: null, compactJobPane: first.pane, linkedInResultsScope: value => value,
    getJobTitleLink: () => title, getCurrentJobId: () => jobId,
    getLinkedJobId: node => node === first.title ? '1' : '2', createTopButtonWrapper: element,
    updateDismissJobButton() {}, updateJobControls() {}, DISMISS_ACTION_ID: 'ljtc-dismiss-job'
  });
  vm.runInContext(source.slice(source.indexOf('  function resetPinnedJobToolbar('),
    source.indexOf('  function insertTopButton(')), c);
  assert.equal(c.updatePinnedJobToolbar(first.actions), true);
  const { host, wrapper, slot } = c.pinnedJobToolbar;
  const top = wrapper.style.top;
  assert.equal(slot.style.height, '150px');

  jobId = '2';
  first.pane.top = 200;
  assert.equal(c.updatePinnedJobToolbar(first.actions), true);
  assert.equal(c.pinnedJobToolbar.ready, false);
  assert.equal(host.classList.contains('ljtc-job-pane-loading'), true);
  assert.equal(c.updatePinnedJobToolbar(null), true);
  assert.equal(host.style.top, '50px');
  assert.equal(wrapper.style.top, top);

  c.compactJobPane = second.pane;
  title = second.title;
  assert.equal(c.updatePinnedJobToolbar(second.actions), true);
  assert.equal(c.pinnedJobToolbar.host, host);
  assert.equal(c.pinnedJobToolbar.wrapper, wrapper);
  assert.equal(wrapper.style.top, top);
  assert.equal(c.pinnedJobToolbar.slot.getBoundingClientRect().top, 50 + parseInt(top, 10));
  assert.equal(host.classList.contains('ljtc-job-pane-loading'), false);
  assert.equal(slot.isConnected, false);
  c.resetPinnedJobToolbar();
  assert.equal(host.isConnected, false);
});

test('Hide all settles after disabling its button, so the mutation observer can yield to the scan timer', () => {
  const { context } = load([]);
  context.LjtcTraversal = { hasResultsList: () => true };
  context.hideAllPending = true;
  let pendingMutations = 0;
  const button = {
    hidden: false,
    disabledValue: false,
    get disabled() { return this.disabledValue; },
    set disabled(value) {
      // Reflecting true writes the disabled attribute even if it is already present.
      if (value || this.disabledValue) pendingMutations++;
      this.disabledValue = value;
    }
  };
  const wrapper = { querySelector: selector => selector.includes('ljtc-hide-all') ? button : null };
  button.disabled = true; // The click handler starts the scan and queues this mutation.
  for (let turns = 0; pendingMutations && turns < 10; turns++) {
    pendingMutations = 0;
    context.updateJobControls(wrapper);
  }
  assert.equal(pendingMutations, 0, 'disable must not enqueue another observer callback');
  assert.equal(button.disabled, true);
  context.hideAllPending = false;
  context.updateJobControls(wrapper);
  assert.equal(button.disabled, false);
});


test('disabling the filter restores Applied cards and includes them in navigation', () => {
  const nodes = [card('1'), card('2', ['Applied']), card('3')];
  const { context: c, select } = load(nodes, '1');
  c.removeAppliedJobCards();
  assert.equal(c.getAdjacentJob(1).id, '3');
  c.hideAppliedJobs = false;
  c.removeAppliedJobCards();
  assert.equal(nodes[1].classList.hidden, false);
  assert.equal(nodes[1].removed, false);
  assert.equal(c.getAdjacentJob(1).id, '2');
  select('3');
  assert.equal(c.getAdjacentJob(-1).id, '2');
  c.hideAppliedJobs = true;
  c.removeAppliedJobCards();
  assert.equal(c.getAdjacentJob(-1).id, '1');
});

test('a rerendered card loses the filter when its status changes', () => {
  const labels = ['Applied'];
  const nodes = [card('2', labels)];
  const { context: c } = load(nodes);
  c.removeAppliedJobCards();
  labels[0] = 'Viewed';
  c.removeAppliedJobCards();
  assert.equal(nodes[0].classList.hidden, false);
});
