const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createAssessment } = require('../mcp/assessment.cjs');
const { validateScore, validateBatch, batchJobs } = require('../mcp/scorer.cjs');
const { scoringProfile } = require('../mcp/scoring-profile.cjs');
const { format } = require('../assessment-progress.js');
const { isHidden } = require('../assessment-ui.js');
const eligibility = ['remoteLocation', 'workArrangement', 'workAuthorization', 'citizenshipClearance', 'language']
  .map(category => ({ category, status: 'not_stated', requirement: 'No explicit requirement', comparison: 'Требование не указано' }));
const good = { score: 85, verdict: 'suitable', reason: 'React/TypeScript', blockers: [], coreFit: 'matched', coreRequirement: 'React/TypeScript required', eligibility };

test('assessment panel toggles the saved filter and guards launch outside results or during startup', async () => {
  const button = {}, status = {};
  const filter = {
    setAttribute(name, value) { this[name] = value; },
    getAttribute(name) { return this[name]; }
  };
  const actions = [];
  let hasList = false, respond, storageChanged;
  let saved = { assessmentFilter: { enabled: true, minimum: 65, showUnknown: false } };
  const context = vm.createContext({
    Date, setInterval() {}, setTimeout() { return 1; }, MutationObserver: class { observe() {} },
    document: {
      querySelector(selector) {
        if (selector.includes('ljtc-assess-page')) return button;
        return selector.includes('ljtc-toggle-score-filter') ? filter : status;
      },
      getElementById() { return null; }, querySelectorAll() { return []; }, addEventListener() {},
      documentElement: { classList: { toggle() {} } }
    },
    LjtcTraversal: { hasResultsList: () => hasList },
    LjtcAssessmentProgress: { format },
    chrome: {
      runtime: {
        onMessage: { addListener() {} },
        async sendMessage({ action }) {
          actions.push(action);
          if (action === 'status') return { ok: true, state: { status: 'idle' } };
          return new Promise(resolve => { respond = resolve; });
        }
      },
      storage: {
        local: {
          async get() { return saved; },
          async set(next) {
            saved = next;
            storageChanged({ assessmentFilter: { newValue: next.assessmentFilter } }, 'local');
          }
        },
        onChanged: { addListener(listener) { storageChanged = listener; } }
      }
    }
  });
  vm.runInContext(await fs.readFile(path.join(__dirname, '../assessment-ui.js'), 'utf8'), context);
  const ui = context.LjtcAssessmentUI;
  await ui.start();
  await ui.toggleFilter();
  assert.equal(button.hidden, true);
  assert.equal(filter.hidden, true);
  assert.equal(saved.assessmentFilter.enabled, true);
  assert.deepEqual(actions, ['status']);
  hasList = true;
  ui.render();
  assert.equal(button.hidden, false);
  assert.equal(filter.hidden, false);
  assert.equal(filter['aria-checked'], 'true');
  await ui.toggleFilter();
  assert.deepEqual({ ...saved.assessmentFilter }, { enabled: false, minimum: 65, showUnknown: false });
  assert.equal(filter['aria-checked'], 'false');
  await ui.toggleFilter();
  assert.equal(filter['aria-checked'], 'true');
  const start = ui.start();
  await ui.start();
  assert.equal(button.disabled, true);
  assert.deepEqual(actions, ['status', 'start']);
  respond({ ok: false, code: 'LOGIN_REQUIRED' });
  await start;
  assert.equal(button.disabled, false);
  assert.match(status.textContent, /Войдите через ChatGPT/);
  const completed = ui.start();
  respond({ ok: true, state: { status: 'completed', collected: 18, processed: 18, scanComplete: false } });
  await completed;
  assert.equal(status.textContent, '');
});

async function fixture(t, overrides = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ljtc-assessment-'));
  t.after(async () => {
    assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep));
    await fs.rm(dir, { recursive: true, force: true });
  });
  const profilePath = path.join(dir, 'profile.md'), cachePath = path.join(dir, 'cache.json');
  await fs.writeFile(profilePath, 'React five years. Example City.');
  const calls = [], results = []; let scores = 0, description = 'Complete React role';
  const call = async (name, args) => {
    calls.push([name, args]);
    if (name === 'assessment_control') { if (args.result) results.push(args.result); return { ok: true }; }
    if (name === 'list_jobs') return { ok: true, scope: 'current_page', complete: false,
      jobs: [{ jobId: '1' }, { jobId: '2' }, { jobId: '3', applied: true }] };
    if (name === 'open_job') return { ok: true, jobId: args.jobId, descriptionComplete: true, description, title: 'Frontend' };
    throw Error('Unexpected action ' + name);
  };
  const runner = createAssessment({ profilePath, cachePath, call: overrides.call || call,
    log: () => {}, score: overrides.score || (async (_profile, jobs) => { scores++; return { results: jobs.map(job => ({ ...good, jobId: job.jobId })) }; }) });
  async function done() {
    for (let i = 0; i < 200 && runner.active(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(runner.active(), false); return runner.state();
  }
  return { runner, calls, results, done, scores: () => scores, profilePath,
    description(value) { description = value; } };
}
test('sequential full reads, no application writes, results persist and changed inputs invalidate cache', async t => {
  const f = await fixture(t);
  assert.equal(f.runner.start(7).ok, true);
  assert.equal(f.runner.start(8).code, 'ASSESSMENT_BUSY');
  const first = await f.done();
  assert.equal(first.status, 'completed', first.error); assert.equal(first.processed, 2); assert.equal(first.scanComplete, false);
  assert.equal(f.scores(), 1); assert.equal(f.results.length, 2);
  const firstModelPublish = f.calls.findIndex(([name, args]) => name === 'assessment_control' && args.stage === 'evaluating');
  assert.equal(f.calls.slice(0, firstModelPublish).filter(([name]) => name === 'open_job').length, 2);
  assert.deepEqual(f.calls.filter(([name]) => name === 'open_job').map(([, args]) => args.jobId), ['1', '2']);
  assert.ok(f.calls.every(([name]) => ['assessment_control', 'list_jobs', 'open_job'].includes(name)));
  f.runner.start(7); await f.done(); assert.equal(f.scores(), 1);
  f.description('Changed role'); f.runner.start(7); await f.done(); assert.equal(f.scores(), 2);
  await fs.writeFile(f.profilePath, 'Updated candidate profile');
  f.runner.start(7); await f.done(); assert.equal(f.scores(), 3);
  await fs.writeFile(path.join(path.dirname(f.profilePath), 'scoring-calibration.md'), 'New screening calibration');
  f.runner.start(7); await f.done(); assert.equal(f.scores(), 4);
});

test('page assessment excludes Applied footer spans before opening jobs or sending model input', async t => {
  const ctx = vm.createContext({ module: { exports: {} }, Date, setTimeout: fn => fn() });
  vm.runInContext(await fs.readFile(path.join(__dirname, '../traversal.js'), 'utf8'), ctx);
  const rows = ['1', '2'].map(jobId => {
    const status = { textContent: jobId === '2' ? 'Applied' : 'Viewed' };
    return {
      textContent: `FrontendCompanyBerlin${status.textContent}`,
      getAttribute: key => key === 'data-job-id' ? jobId : null,
      matches: () => false,
      querySelector: () => null,
      querySelectorAll: selector => selector === 'p' ? [] : [status]
    };
  });
  const list = { scrollTop: 0, clientHeight: 100, scrollHeight: 100,
    querySelector: () => null, querySelectorAll: () => rows };
  const doc = { querySelector: selector => selector.includes('jobs-search-results-list') ? list : null };
  const opened = [], modelIds = [];
  const f = await fixture(t, {
    call: async (name, args) => {
      if (name === 'list_jobs') return ctx.module.exports.listJobs(doc, Date.now() + 10000);
      if (name === 'open_job') {
        opened.push(args.jobId);
        return { ok: true, jobId: args.jobId, descriptionComplete: true, description: 'Complete role' };
      }
      return { ok: true };
    },
    score: async (_profile, jobs) => {
      modelIds.push(...jobs.map(job => job.jobId));
      return { results: jobs.map(job => ({ ...good, jobId: job.jobId })) };
    }
  });
  f.runner.start(7);
  const state = await f.done();
  assert.equal(state.status, 'completed', state.error);
  assert.deepEqual(opened, ['1']);
  assert.deepEqual(modelIds, ['1']);
});
test('stop during batch evaluation unlocks without publishing unfinished model results', async t => {
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const f = await fixture(t, { score: async (_profile, _job, signal) => {
    entered(); await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })); return { results: [] };
  } });
  f.runner.start(7); await ready;
  assert.equal((await f.runner.reset(7)).code, 'ASSESSMENT_BUSY');
  assert.equal(f.runner.stop(8).ok, false);
  assert.equal(f.runner.stop(7).ok, true);
  const state = await f.done(); assert.equal(state.status, 'stopped'); assert.equal(state.processed, 0);
  assert.equal(f.results.length, 0);
  assert.equal(f.calls.filter(([name]) => name === 'open_job').length, 2);
  assert.equal(f.calls.at(-1)[1].status, 'stopped');
});

test('reset removes persisted cache and metrics so the next assessment calls the model again', async t => {
  const f = await fixture(t);
  assert.equal((await f.runner.reset(-1)).code, 'INVALID_TAB');
  f.runner.start(7); await f.done();
  const dir = path.dirname(f.profilePath);
  assert.ok((await fs.stat(path.join(dir, 'cache.json'))).isFile());
  assert.equal((await f.runner.reset(7)).ok, true);
  assert.equal(f.runner.state().status, 'idle');
  for (const name of ['cache.json', 'last-assessment.json']) {
    await assert.rejects(fs.stat(path.join(dir, name)), { code: 'ENOENT' });
  }
  assert.equal((await f.runner.reset(7)).ok, true, 'Reset is repeatable');
  f.runner.start(7); await f.done();
  assert.equal(f.scores(), 2);
});

test('batch answers are matched by job ID, never by output order; missing answers remain unknown', async t => {
  const f = await fixture(t, { score: async () => ({ results: [{ ...good, jobId: '2', score: 72 }] }) });
  f.runner.start(7); const state = await f.done();
  assert.equal(state.status, 'completed'); assert.equal(state.processed, 1); assert.equal(state.errors, 1);
  assert.equal(f.results.find(result => result.jobId === '2').score, 72);
  assert.equal(f.results.find(result => result.jobId === '1').error, 'MODEL_RESULT_MISSING');
  assert.equal(f.results.find(result => result.jobId === '1').score, undefined);
});

test('duplicate/foreign IDs invalidate a batch before any score is published', async t => {
  assert.throws(() => validateBatch({ results: [{ ...good, jobId: '99' }] }, [{ jobId: '1' }]), /INVALID_BATCH_JOB_ID/);
  const f = await fixture(t, { score: async () => ({ results: [{ ...good, jobId: '1' }, { ...good, jobId: '1' }] }) });
  f.runner.start(7); assert.equal((await f.done()).error, 'INVALID_BATCH_JOB_ID'); assert.equal(f.results.length, 0);
});

test('whole ordinary page forms one batch; large pages split without truncating descriptions', () => {
  const jobs = Array.from({ length: 20 }, (_, i) => ({ jobId: String(i), description: 'text '.repeat(500) }));
  assert.equal(batchJobs(jobs).length, 1);
  const split = batchJobs(jobs, 16000, 5);
  assert.ok(split.length > 1); assert.deepEqual(split.flat(), jobs);
  assert.throws(() => batchJobs([{ description: 'x'.repeat(100) }], 50), /JOB_TEXT_TOO_LARGE/);
});

test('scoring profile strips contact/automation material, retains filters and multiline facts', () => {
  const source = '## Факты из CV\n- Имя: Private\n- Телефон: secret\n- AT&T: React\n  TypeScript and tests\n- Next.js: personal projects\n\n## Фильтры, прямо заданные пользователем\n- Занятость: только full-time.\n\n## Осталось неизвестным\n- Browser setup detail\n';
  const compact = scoringProfile(source);
  assert.doesNotMatch(compact, /Private|secret|Browser setup/);
  assert.match(compact, /TypeScript and tests/); assert.match(compact, /personal projects/); assert.match(compact, /full-time/);
  assert.equal(scoringProfile('Custom profile'), 'Custom profile');
});

test('progress exposes collection, model batch, elapsed time and measured token totals', () => {
  assert.match(format({ status: 'running', stage: 'collecting', collected: 5, total: 18 }), /Собрано 5\/18/);
  assert.match(format({ status: 'running', stage: 'evaluating', batchSize: 18, batch: 1, batchCount: 1, model: 'gpt-6-luna', reasoning: 'low', stageStartedAt: 1000 }, 14000), /18 вакансий.*13 с.*gpt-6-luna/);
  assert.match(format({ status: 'completed', usage: { input_tokens: 100, cached_input_tokens: 20, output_tokens: 30 } }), /вход 100, кеш 20, выход 30/);
  assert.match(format({ status: 'failed', modelRequests: 1, usage: null }), /не получен/);
});
test('model failure stops without recording a fabricated score', async t => {
  const f = await fixture(t, { score: async () => { throw Error('CODEX_LOGIN_REQUIRED'); } });
  f.runner.start(7); const state = await f.done();
  assert.equal(state.status, 'failed'); assert.equal(state.error, 'CODEX_LOGIN_REQUIRED');
  assert.equal(f.results.length, 0);
  assert.equal(f.calls.filter(([name]) => name === 'open_job').length, 2);
});
test('partial/stale descriptions never reach the model and retain an unknown result', async t => {
  let scored = 0;
  const results = [];
  const f = await fixture(t, { score: async () => { scored++; return good; }, call: async (name, args) => {
    if (name === 'list_jobs') return { ok: true, jobs: [{ jobId: '1' }] };
    if (name === 'open_job') return { ok: true, jobId: '2', descriptionComplete: true, description: 'stale' };
    if (args.result) results.push(args.result);
    return { ok: true };
  } });
  f.runner.start(7); const state = await f.done();
  assert.equal(state.errors, 1); assert.equal(scored, 0); assert.equal(results[0].score, undefined);
});

test('one unconfirmed duplicate card does not discard collected texts or prevent later cards being scored', async t => {
  const published = [], read = [], modelIds = [];
  const f = await fixture(t, {
    call: async (name, args) => {
      if (name === 'list_jobs') return { ok: true, jobs: ['1', '2', '3'].map(jobId => ({ jobId })) };
      if (name === 'open_job') {
        read.push(args.jobId);
        return args.jobId === '2' ? { ok: false, code: 'JOB_PANEL_NOT_CONFIRMED' }
          : { ok: true, jobId: args.jobId, descriptionComplete: true, description: 'Confirmed description' };
      }
      if (args.result) published.push(args.result);
      return { ok: true };
    },
    score: async (_profile, jobs) => {
      modelIds.push(...jobs.map(job => job.jobId));
      return { results: jobs.map(job => ({ ...good, jobId: job.jobId })) };
    }
  });
  f.runner.start(7); const state = await f.done();
  assert.equal(state.status, 'completed'); assert.equal(state.collected, 3);
  assert.equal(state.processed, 2); assert.equal(state.errors, 1);
  assert.deepEqual(read, ['1', '2', '3']); assert.deepEqual(modelIds, ['1', '3']);
  assert.equal(published.find(result => result.jobId === '2').error, 'JOB_PANEL_NOT_CONFIRMED');
});
test('filter boundary, errors, unknown cards, running scan and show all', () => {
  const settings = { enabled: true, minimum: 70, showUnknown: true };
  assert.equal(isHidden({ score: 70 }, settings), false);
  assert.equal(isHidden({ score: 69 }, settings), true);
  assert.equal(isHidden({ score: 0 }, settings), true);
  assert.equal(isHidden(undefined, settings), false);
  assert.equal(isHidden({ error: 'READ_FAILED' }, settings), false);
  assert.equal(isHidden(undefined, { ...settings, showUnknown: false }), true);
  assert.equal(isHidden({ score: 20 }, settings, true), false);
  assert.equal(isHidden({ score: 20 }, { ...settings, enabled: false }), false);
});
test('invalid or missing model scores fail closed; hard blockers remain explicit', () => {
  for (const value of [{ ...good, score: 101 }, { ...good, score: -1 }, { ...good, score: '85' },
    { ...good, score: 70.5 }, { ...good, verdict: 'yes' }, { ...good, reason: '' }, { ...good, blockers: null }]) {
    assert.throws(() => validateScore(value), /INVALID_MODEL_RESULT/);
  }
  assert.deepEqual(validateScore({ ...good, verdict: 'unsuitable', blockers: ['German C1 required'] }).blockers, ['German C1 required']);
});

test('primary React Native requirement gap cannot retain a partial web-React score', () => {
  const result = validateScore({ ...good, score: 64, verdict: 'uncertain', coreFit: 'missing_required',
    coreRequirement: 'minimaal 3 jaar ervaring met React Native',
    reason: 'Основной опыт React Native не подтверждён в профиле; React Web вторичен.' });
  assert.equal(result.verdict, 'unsuitable'); assert.ok(result.score < 50);
  assert.match(result.blockers[0], /React Native/);
  const optional = validateScore({ ...good, coreFit: 'transferable', coreRequirement: 'React required; MUI preferred' });
  assert.equal(optional.score, 85); assert.equal(optional.verdict, 'suitable');
});

test('explicit mandatory language or policy blocker overrides a 64 percent partial technical match', () => {
  const result = validateScore({ ...good, score: 64, verdict: 'uncertain', coreFit: 'matched',
    blockers: ['Mandatory French C1; no confirmed French proficiency in candidate profile'] });
  assert.equal(result.verdict, 'unsuitable'); assert.ok(result.score < 50);
  const skip = validateScore({ ...good, score: 64, verdict: 'unsuitable' });
  assert.ok(skip.score < 50);
});

test('eligibility checks override technical scores and retain relocation as a permitted condition', () => {
  const withGate = (category, status, requirement, comparison) => ({ ...good, score: 90,
    eligibility: eligibility.map(gate => gate.category === category ? { category, status, requirement, comparison } : gate) });
  const remote = withGate('remoteLocation', 'relocation_required',
    'You can be based in Germany, the Netherlands, France, Austria, Belgium or Sweden',
    'Испания исключена; работа из Барселоны недоступна, необходима разрешённая релокация в одну из этих стран ЕС');
  assert.equal(validateScore(remote).score, 90);
  assert.equal(validateScore(remote).verdict, 'suitable');
  assert.match(validateScore(remote).reason, /Испания исключена/);
  assert.deepEqual(validateScore(remote).blockers, []);
  const blocked = validateScore(withGate('remoteLocation', 'blocked', 'Must reside in Germany', 'Профиль не допускает переезд'));
  assert.equal(blocked.score, 49); assert.equal(blocked.verdict, 'unsuitable');
  assert.match(blocked.blockers[0], /Must reside in Germany/);
  const unresolved = validateScore(withGate('citizenshipClearance', 'uncertain', 'French citizenship required', 'Точная страна гражданства неизвестна'));
  assert.equal(unresolved.score, 90); assert.equal(unresolved.verdict, 'uncertain');
  assert.deepEqual(unresolved.blockers, []);
  const cnd = validateScore(withGate('workArrangement', 'relocation_required', 'On-site, Le Kremlin-Bicêtre', 'Офис в ЕС разрешён; необходим переезд'));
  assert.equal(cnd.score, 90); assert.equal(cnd.verdict, 'suitable');
  assert.deepEqual(cnd.blockers, []);
  assert.equal(cnd.eligibility.find(gate => gate.category === 'citizenshipClearance').status, 'not_stated');
  assert.deepEqual(validateScore(cnd), cnd, 'Repeated validation/cache reads preserve normalized results');
});

test('missing, duplicate and malformed eligibility checks cannot silently become a high score', () => {
  for (const checks of [undefined, [], eligibility.slice(1), [...eligibility.slice(1), eligibility[1]],
    eligibility.map(gate => ({ ...gate, status: 'probably_fine' })),
    eligibility.map(gate => ({ ...gate, requirement: '' })),
    eligibility.map(gate => ({ ...gate, status: 'relocation_required' }))]) {
    assert.throws(() => validateScore({ ...good, eligibility: checks }), /INVALID_MODEL_RESULT/);
  }
});

test('Example employer mandatory fluent French cannot remain uncertain at 67 percent', () => {
  const result = validateScore({ ...good, score: 67, verdict: 'uncertain',
    eligibility: eligibility.map(gate => gate.category === 'language' ? { ...gate,
      status: 'uncertain', requirement: 'Fluent French and English',
      comparison: 'Английский C1 подтверждён; обязательный свободный французский профилем не подтверждён' } : gate) });
  assert.equal(result.verdict, 'unsuitable');
  assert.ok(result.score <= 49);
  assert.match(result.blockers.join(' '), /Fluent French and English/);
  assert.equal(result.eligibility.find(gate => gate.category === 'language').status, 'blocked');
  assert.deepEqual(validateScore(result), result);
});
test('worker rejects a changed search, while currentJobId navigation remains in scope', async () => {
  let url = 'https://www.linkedin.com/jobs/search/?keywords=React&currentJobId=1';
  const saved = {}, messages = [];
  const ctx = vm.createContext({ URL, Date, AbortSignal, linkedInResultsScope: require('../results-scope.js'), chrome: {
    runtime: { onMessage: { addListener() {} } },
    tabs: { get: async () => ({ id: 7, url }), sendMessage: async (_id, message) => { messages.push(message); return { ok: true }; } },
    storage: { local: { get: async () => saved, set: async values => Object.assign(saved, values) } }
  } });
  vm.runInContext(await fs.readFile(path.join(__dirname, '../assessment-worker.js'), 'utf8'), ctx);
  const args = { runId: 'run', tabId: 7, profileHash: 'p', status: 'running' };
  assert.equal((await ctx.handleAssessmentControl(args)).ok, true);
  url = url.replace('currentJobId=1', 'currentJobId=2');
  assert.equal((await ctx.handleAssessmentControl({ ...args, result: { ...good, jobId: '2' } })).ok, true);
  assert.equal(saved.assessmentScores['2'].score, 85);
  // LinkedIn card selection adds/replaces tracking metadata, without changing the results.
  url += '&eBP=NOT_ELIGIBLE_FOR_CHARGING&refId=card-ref&trackingId=card-track&referralSearchId=search-ref';
  assert.equal((await ctx.handleAssessmentControl(args)).ok, true);
  url = url.replace('keywords=React', 'keywords=Python');
  assert.equal((await ctx.handleAssessmentControl(args)).code, 'SEARCH_CHANGED');
  assert.equal(messages.length, 3);
});

test('scope ignores card attribution/order while preserving search, filters, page and unknown parameters', () => {
  const linkedInResultsScope = require('../results-scope.js');
  const base = 'https://www.linkedin.com/jobs/search-results/?keywords=React&f_EA=true&start=25&geoId=1&custom=value';
  const selected = 'https://www.linkedin.com/jobs/search-results/?trackingId=two&geoId=1&start=25&custom=value&currentJobId=2&f_EA=true&keywords=React&origin=JOB_SEARCH_PAGE_JOB_FILTER&refId=two&eBP=NOT_ELIGIBLE_FOR_CHARGING&referralSearchId=two#details';
  assert.equal(linkedInResultsScope(base), linkedInResultsScope(selected));
  for (const [before, after] of [['keywords=React', 'keywords=Python'], ['f_EA=true', 'f_EA=false'],
    ['start=25', 'start=50'], ['geoId=1', 'geoId=2'], ['custom=value', 'custom=changed'],
    ['/search-results/', '/collections/recommended/']]) {
    assert.notEqual(linkedInResultsScope(base), linkedInResultsScope(base.replace(before, after)));
  }
});

test('each settings change invalidates scores and restoring defaults follows source edits', async t => {
  const f = await fixture(t);
  f.runner.start(7);
  await f.done();
  let count = 1;
  for (const change of [{ model: 'test-model' }, { criteria: 'Edited rules' }, { profile: 'Edited facts' }]) {
    const settings = await f.runner.preview();
    const saved = await f.runner.saveSettings({ ...settings, ...change });
    f.runner.start(7);
    const state = await f.done();
    assert.equal(state.model, saved.model);
    assert.equal(f.scores(), ++count);
    assert.ok(!JSON.stringify(state).includes('Edited'));
  }
  const edited = await f.runner.preview();
  await f.runner.saveSettings({ ...edited.defaults, revision: edited.revision });
  await fs.writeFile(f.profilePath, 'New facts');
  assert.equal((await f.runner.preview()).profile, 'New facts');
});
