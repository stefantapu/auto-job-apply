const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const journal = require('../journal.js');
const { validate } = require('../mcp/common.cjs');

function fixture() {
  let now = 0, tick = () => {}, selected = '1', description = { innerText: 'old description' }, busy = false;
  let rows = [], page = '1', next = null;
  const api = { module: { exports: {} }, URLSearchParams, Date: { now: () => now }, setTimeout: (fn, ms) => { now += ms; tick(now); fn(); } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../traversal.js'), 'utf8'), api);
  const list = { scrollTop: 0, clientHeight: 100, scrollHeight: 100,
    querySelector: () => null, querySelectorAll: () => rows };
  function card(id, pos, size) {
    const title = { innerText: `Title ${id}`, querySelector: () => null, getAttribute: () => `/jobs/view/${id}/`, click() {} };
    return { innerText: `Title ${id}`, matches: () => false,
      getAttribute: (key) => ({ 'data-job-id': id, 'aria-posinset': pos, 'aria-setsize': size })[key] || null,
      querySelectorAll: () => [], querySelector: (selector) => selector.startsWith('a[') ? title : null };
  }
  const panel = { querySelectorAll: () => [], querySelector(selector) {
    if (selector.includes('aria-busy')) return busy ? {} : null;
    if (selector.includes('aria-expanded')) return null;
    if (selector.includes('h1')) return { innerText: `Title ${selected}`, getAttribute: () => `/jobs/view/${selected}/` };
    if (selector.includes('#job-details')) return description;
    return null;
  } };
  const doc = { querySelector(selector) {
    if (selector.includes('jobs-search-results-list')) return list;
    if (selector.includes('jobs-search__job-details')) return panel;
    if (selector.includes('button[aria-label="View next page"]')) return next;
    if (selector.includes('indicator--number')) return { innerText: page };
    return null;
  } };
  return { traversal: api.module.exports, doc, list, card,
    rows(value) { rows = value; }, tick(fn) { tick = fn; }, panel(id, value, loading = false) { selected = id; if (value !== undefined) description.innerText = value; busy = loading; },
    replaceDescription(value) { description = value === null ? null : { innerText: value }; },
    next(value) { next = value; }, page(value) { page = value; } };
}

test('DOM order and duplicate cards; incomplete list never advertised as full search', async () => {
  const f = fixture(); f.rows([f.card('9'), f.card('2'), f.card('9')]);
  const result = await f.traversal.listJobs(f.doc, 10000);
  assert.deepEqual(Array.from(result.jobs, j => j.jobId), ['9', '2']);
  assert.equal(result.complete, false); assert.equal(result.orderVerified, false);
  assert.equal(result.jobs[0].applied, 'unknown');
});
test('CSS-hidden Applied cards remain discoverable and retain native status without text line breaks', () => {
  const f = fixture();
  const applied = f.card('123');
  applied.innerText = '';
  applied.textContent = 'Senior Frontend EngineerCompanyBerlinApplied';
  applied.querySelectorAll = () => [
    { textContent: 'Senior Frontend Engineer' }, { textContent: 'Company' },
    { textContent: 'Berlin' }, { textContent: 'Applied' }
  ];
  f.rows([applied]);
  const jobs = f.traversal.cards(f.doc);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].applied, true);
});

test('card statuses recognize footer elements and translations without matching company names', () => {
  for (const tag of ['span', 'li', 'time', '.job-card-container__footer-item']) {
    for (const label of ['Applied', 'Applied on company website', 'Application submitted', 'Solicitud enviada',
      'Candidatura enviada', 'Bewerbung gesendet', 'Beworben', 'Candidature envoyée', 'Applied · 2 days ago',
      'Viewed', 'Easy Apply', 'Applied Materials', 'Applied AI Engineer']) {
      const f = fixture(), row = f.card('1');
      row.textContent = `TitleCompanyBerlin${label}`;
      delete row.innerText;
      row.querySelectorAll = selector => selector.split(',').map(s => s.trim()).includes(tag) ? [{ textContent: label }] : [];
      f.rows([row]);
      const expected = /^(Viewed|Easy Apply|Applied Materials|Applied AI Engineer)$/.test(label) ? 'unknown' : true;
      assert.equal(f.traversal.cards(f.doc)[0].applied, expected, `${tag}: ${label}`);
    }
  }
});
test('virtualized cards accumulated in left order; explicit positions expose missing cards', async () => {
  const f = fixture(); f.list.scrollHeight = 300;
  f.tick(() => f.rows(f.list.scrollTop < 100 ? [f.card('1', 1, 3)] : [f.card('3', 3, 3)]));
  const result = await f.traversal.listJobs(f.doc, 10000);
  assert.deepEqual(Array.from(result.jobs, j => j.jobId), ['1', '3']); assert.equal(result.complete, false);
});
test('complete page requires contiguous explicit positions and total', async () => {
  const f = fixture(); f.rows([f.card('2', 2, 2), f.card('1', 1, 2)]);
  const result = await f.traversal.listJobs(f.doc, 10000);
  assert.equal(result.complete, true); assert.equal(result.jobs[0].jobId, '1');
});
test('open waits for right ID, loading and fresh description, then safe reopen', async () => {
  const f = fixture(); f.rows([f.card('2')]);
  f.tick(now => { if (now < 400) f.panel('1', undefined); else if (now < 900) f.panel('2', undefined, true); else f.panel('2', 'new complete description'); });
  const result = await f.traversal.openJob(f.doc, '2', 5000);
  assert.equal(result.ok, true); assert.equal(result.description, 'new complete description');
  assert.equal((await f.traversal.openJob(f.doc, '2', 10000)).ok, true);
});
test('identical descriptions are accepted after the old body disappears and the new body loads', async () => {
  const f = fixture(); f.rows([f.card('2')]);
  f.tick(now => {
    if (now === 150) {
      f.panel('2', undefined, true);
      f.replaceDescription(null);
    } else if (now === 300) {
      f.replaceDescription('old description');
      f.panel('2', undefined);
    }
  });
  const result = await f.traversal.openJob(f.doc, '2', 2000);
  assert.equal(result.ok, true);
  assert.equal(result.jobId, '2');
  assert.equal(result.description, 'old description');
});
test('changed header cannot return stale description, even when remounted', async () => {
  const f = fixture(); f.rows([f.card('2')]);
  f.tick(now => {
    if (now === 150) {
      f.panel('2', undefined);
      f.replaceDescription('old description');
    }
  });
  const result = await f.traversal.openJob(f.doc, '2', 2000);
  assert.equal(result.code, 'JOB_PANEL_NOT_CONFIRMED'); assert.equal(result.description, undefined);
});
test('wrong ID and unfinished loading never return previous text', async () => {
  for (const busy of [false, true]) {
    const f = fixture(); f.rows([f.card('2')]); f.tick(() => f.panel(busy ? '2' : '1', 'new description', busy));
    const result = await f.traversal.openJob(f.doc, '2', 2000);
    assert.equal(result.ok, false); assert.equal(result.description, undefined);
  }
});
test('retry after timeout cannot bless the stale description under the new heading', async () => {
  const f = fixture(); f.rows([f.card('2')]); f.tick(() => f.panel('2', 'old description'));
  assert.equal((await f.traversal.openJob(f.doc, '2', 2000)).ok, false);
  assert.equal((await f.traversal.openJob(f.doc, '2', 4000)).ok, false);
  f.tick(() => f.panel('2', 'actual new description'));
  assert.equal((await f.traversal.openJob(f.doc, '2', 8000)).description, 'actual new description');
});
test('URL mismatch and Applied text in description do not confirm another job or submission', async () => {
  const f = fixture(); f.rows([f.card('2')]); f.tick(() => f.panel('2', 'Applicants who applied elsewhere welcome'));
  f.doc.location = {search:'?currentJobId=3',pathname:'/jobs/search/'};
  assert.equal((await f.traversal.openJob(f.doc, '2', 2000)).ok, false);
  assert.equal(f.traversal.panelSnapshot(f.doc).applied, 'unknown');
});
test('read description preserves legacy text field and never marks incomplete loading', async () => {
  const f = fixture(); f.panel('1', 'full description');
  const result = await f.traversal.readJob(f.doc, '1', 3000);
  assert.equal(result.descriptionComplete, true); assert.match(result.text, /full description/);
  f.panel('1', '', true);
  assert.equal((await f.traversal.readJob(f.doc, '1', 5000)).ok, false);
});
test('pagination clicks once, confirms page and list; disabled next is end', async () => {
  const f = fixture(); let clicks = 0; f.rows([f.card('1')]);
  f.next({ disabled: false, getAttribute: () => null, click() { clicks++; } });
  f.tick(now => { if (clicks && now > 300) { f.page('2'); f.rows([f.card('2')]); } });
  assert.equal((await f.traversal.nextPage(f.doc, 10000)).status, 'page_changed'); assert.equal(clicks, 1);
  f.next({ disabled: true, getAttribute: () => null });
  assert.equal((await f.traversal.nextPage(f.doc, 20000)).status, 'end_of_results');
});
test('uncertain pagination never clicks twice', async () => {
  const f = fixture(); let clicks = 0; f.rows([f.card('1')]);
  f.next({ getAttribute: () => null, click() { clicks++; } });
  assert.equal((await f.traversal.nextPage(f.doc, 3000)).code, 'RESULT_UNKNOWN'); assert.equal(clicks, 1);
});
test('journal restores order; deferred decision separate from dismissed; explicit submission only', () => {
  let value = journal.createJournal();
  journal.observe(value, { ok: true, jobs: [{jobId:'9'}, {jobId:'2'}] }, 7);
  assert.throws(() => journal.update(value, {jobId:'9',status:'suitable',reason:'title only'}));
  journal.observe(value, {ok:true,jobId:'9',description:'full',descriptionComplete:true,dismissed:false}, 7);
  journal.update(value, {jobId:'9',status:'deferred',reason:'ask user'});
  value = journal.createJournal(JSON.parse(JSON.stringify(value)));
  assert.deepEqual(value.order, ['9', '2']); assert.equal(journal.read(value).firstUnreviewed, '2');
  assert.equal(value.jobs['9'].linkedin.dismissed, false); assert.equal(value.jobs['9'].submitted, false);
  assert.throws(() => journal.update(value, {jobId:'2',status:'submitted',reason:'Apply clicked'}));
  journal.update(value, {jobId:'2',status:'submitted',evidence:'Explicit application submitted confirmation',reason:'done'});
  assert.equal(value.jobs['2'].submitted, true);
  assert.throws(() => journal.update(value, {jobId:'2',status:'sheets_confirmed',reason:'assumed'}));
});
test('Markdown history imports known IDs, keeps success on repeat; ignores prose and Apply clicks', () => {
  const value = journal.createJournal();
  const md = '| jobId | status | evidence |\n| 123 | submitted | historical success |\n| https://www.linkedin.com/jobs/view/456/ | sheets_confirmed | To Sheets success |\n| 789 | Apply clicked | not submitted |';
  journal.importMarkdown(value, md); journal.importMarkdown(value, '| 123 | unseen | |');
  assert.equal(value.jobs['123'].submitted, true); assert.equal(value.jobs['456'].sheetsConfirmed, true);
  assert.equal(value.jobs['456'].submitted, false); assert.equal(value.jobs['789'], undefined);
});
test('new MCP schemas require tab/job identity and constrain decisions', () => {
  validate('open_job', {tabId:7,jobId:'123'}); validate('journal_read', {});
  assert.throws(() => validate('open_job', {tabId:7}));
  assert.throws(() => validate('journal_update', {tabId:7,jobId:'123',status:'sheets_confirmed',reason:'guess'}));
});

test('durable worker guards stop repeat Apply/Sheets after lost responses and imported submissions', async () => {
  const source = fs.readFileSync(require.resolve('../mcp-bridge.js'), 'utf8');
  let stored = {}, sends = 0, lose = false;
  function worker() {
    const context = vm.createContext({ Date, LjtcJournal: journal, chrome: {
      storage: { local: {get: async () => structuredClone(stored), set: async value => {stored = structuredClone(value);} } },
      tabs: {get: async () => ({id:7,url:'https://www.linkedin.com/jobs/search/'}), sendMessage: async () => { sends++; if (lose) throw Error('lost'); return {ok:true,jobId:'123',clicked:true,applicationSubmitted:false};} }
    } });
    vm.runInContext(source.slice(source.indexOf('async function executeMcpCommand('),source.indexOf('async function startMcpLoop(')),context);
    return (name,args={tabId:7,jobId:'123'}) => context.executeMcpCommand({name,args,expiresAt:Date.now()+10000});
  }
  let call = worker(); await call('apply_job');
  assert.equal(stored.traversalJournal.jobs['123'].submitted, false);
  call = worker(); assert.equal((await call('apply_job')).code, 'OPERATION_ALREADY_ATTEMPTED');
  lose = true; await assert.rejects(call('send_to_sheets'));
  call = worker(); assert.equal((await call('send_to_sheets')).code, 'OPERATION_ALREADY_ATTEMPTED');
  assert.equal(stored.traversalJournal.jobs['123'].sheetsConfirmed, false); assert.equal(sends, 2);
  lose = false;
  await call('journal_import', {markdown:'| 456 | submitted | explicit historical confirmation |'});
  assert.equal((await call('apply_job', {tabId:7,jobId:'456'})).code, 'ALREADY_APPLIED'); assert.equal(sends, 2);
  assert.equal((await call('journal_resolve', {tabId:7,jobId:'123',operation:'send_to_sheets',evidence:''})).code, 'RECONCILIATION_EVIDENCE_REQUIRED');
  assert.equal((await call('journal_resolve', {tabId:7,jobId:'123',operation:'apply_job',evidence:'guess'})).code, 'OPERATION_ALREADY_CONFIRMED');
  assert.equal((await call('journal_resolve', {tabId:7,jobId:'123',operation:'send_to_sheets',evidence:'User confirmed no write occurred'})).ok, true);
  assert.equal(stored.traversalJournal.jobs['123'].sheetsConfirmed, false);
  await call('send_to_sheets');
  assert.equal(stored.traversalJournal.jobs['123'].sheetsConfirmed, true);
  assert.equal(stored.traversalJournal.jobs['123'].submitted, false);
});

test('development broad Applied observations migrate without losing agent decisions or explicit submissions', () => {
  const value = journal.createJournal();
  journal.entry(value, '123').submitted = true;
  value.jobs['123'].linkedin.applied = true;
  delete value.observationVersion;
  const restored = journal.createJournal(value);
  assert.equal(restored.jobs['123'].linkedin.applied, 'unknown');
  assert.equal(restored.jobs['123'].submitted, true);
});

test('compact responses omit only Applied, preserve original positions, completeness and page status', () => {
  const result = {ok:true, jobs:[{jobId:'1',applied:true,position:1}, {jobId:'2',applied:'unknown',position:2}, {jobId:'3',applied:false,position:3}], complete:true, status:'page_changed',nextPageAvailable:true};
  const compact = journal.compactResult(result);
  assert.deepEqual(compact.jobs.map(job => job.jobId), ['2', '3']);
  assert.equal(compact.jobs[0].position, 2); assert.equal(compact.skippedApplied, 1);
  assert.equal(compact.scannedCount, 3); assert.equal(compact.returnedCount, 2);
  assert.equal(compact.complete, true); assert.equal(result.jobs.length, 3);
  const allApplied = journal.compactResult({...result,jobs:[result.jobs[0]]});
  assert.equal(allApplied.jobs.length, 0); assert.equal(allApplied.status, 'page_changed');
  assert.equal(allApplied.nextPageAvailable, true);
  assert.equal(journal.compactResult(result, true).jobs.length, 3);
});

test('journal hides Applied in bulk, retains explicit ID lookup and diagnostic mode', () => {
  const value = journal.createJournal();
  journal.observe(value, {ok:true,jobs:[{jobId:'1',applied:true},{jobId:'2',applied:'unknown'}]}, 7);
  assert.deepEqual(journal.read(value).jobs.map(job => job.jobId), ['2']);
  assert.equal(journal.read(value).firstUnreviewed, '2');
  assert.equal(journal.read(value).skippedApplied, 1);
  assert.equal(journal.read(value, '1').jobs[0].linkedin.applied, true);
  assert.equal(journal.read(value, undefined, true).jobs.length, 2);
  validate('list_jobs',{tabId:7,includeApplied:true});
  validate('next_page',{tabId:7,includeApplied:false});
  validate('journal_read',{includeApplied:true});
  assert.throws(() => validate('list_jobs',{tabId:7,includeApplied:'true'}));
});

test('worker persists all cards before filtering list and next-page MCP output', async () => {
  const source = fs.readFileSync(require.resolve('../mcp-bridge.js'), 'utf8');
  let stored = {};
  const context = vm.createContext({Date, LjtcJournal:journal, chrome:{
    storage:{local:{get:async()=>structuredClone(stored),set:async value=>{stored=structuredClone(value);}}},
    tabs:{get:async()=>({id:7,url:'https://www.linkedin.com/jobs/search/'}),sendMessage:async()=>({ok:true,status:'page_changed',complete:false,jobs:[{jobId:'1',applied:true},{jobId:'2',applied:'unknown'}]})}
  }});
  vm.runInContext(source.slice(source.indexOf('async function executeMcpCommand('),source.indexOf('async function startMcpLoop(')),context);
  for (const name of ['list_jobs','next_page']) {
    const result = await context.executeMcpCommand({name,args:{tabId:7},expiresAt:Date.now()+10000});
    assert.deepEqual(Array.from(result.jobs,job=>job.jobId),['2']);
    assert.equal(result.skippedApplied,1);
    assert.equal(stored.traversalJournal.jobs['1'].linkedin.applied,true);
    assert.deepEqual(stored.traversalJournal.order,['1','2']);
  }
  const diagnostic = await context.executeMcpCommand({name:'list_jobs',args:{tabId:7,includeApplied:true},expiresAt:Date.now()+10000});
  assert.equal(diagnostic.jobs.length,2); assert.equal(diagnostic.skippedApplied,0);
});
