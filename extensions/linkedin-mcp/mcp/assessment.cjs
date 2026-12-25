const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { scoreJobs, validateScore, validateBatch, batchJobs, REASONING } = require('./scorer.cjs');
const { scoringSettings, listModels } = require('./scoring-settings.cjs');
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const RULE_VERSION = 'fit-v14-junior-roles-in-scope';

function createAssessment({ call, score = scoreJobs, log = message => console.error(message), profilePath = path.resolve(__dirname, '../../../profile/candidate-profile.md'),
  cachePath = path.join(__dirname, '.local', 'assessments.json') }) {
  let current = null;
  const settings = scoringSettings(profilePath);
  let resetting = false, saving = false;
  const state = () => current ? { ...current.state } : { status: 'idle' };
  const active = () => saving || resetting || current?.inProgress === true;
  const publish = async (run, extra = {}) => {
    const response = await call('assessment_control', { tabId: run.state.tabId, ...run.state, ...extra });
    if (!response?.ok) throw new Error(response?.code || 'ASSESSMENT_TAB_UNAVAILABLE');
  };
  const clean = value => String(value || '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 140);
  async function execute(run) {
    try {
      run.inputs = settings.read();
      const { profile, criteria, model } = await run.inputs;
      const profileHash = digest(JSON.stringify([RULE_VERSION, model, REASONING, profile, criteria]));
      run.state.profileHash = profileHash;
      run.state.model = model;
      log(`[assessment] ${model} / ${REASONING}; profile ${profile.length} chars`);
      let cache = {};
      try { const value = JSON.parse(await fs.readFile(cachePath, 'utf8')); if (value && !Array.isArray(value) && typeof value === 'object') cache = value; } catch {}
      await publish(run);
      const list = await call('list_jobs', { tabId: run.state.tabId });
      if (!list?.ok) throw new Error(list?.code || 'SCAN_FAILED');
      if (list.scope && list.scope !== 'current_page') throw new Error('UNSUPPORTED_SCAN_SCOPE');
      const seen = new Set();
      const jobs = (list.jobs || []).filter(job => {
        if (job.applied === true || seen.has(job.jobId)) return false;
        seen.add(job.jobId); return true;
      });
      run.state.total = jobs.length;
      run.state.scanComplete = list.complete === true;
      await publish(run);
      const pending = [], keys = new Map();
      for (const card of jobs) {
        if (run.abort.signal.aborted) break;
        run.state.jobId = card.jobId; run.state.stageStartedAt = Date.now();
        run.state.currentJob = clean([card.company, card.title].filter(Boolean).join(' / ') || card.jobId);
        log(`[collect ${run.state.collected + 1}/${jobs.length}] ${run.state.currentJob}`);
        await publish(run);
        const job = await call('open_job', { tabId: run.state.tabId, jobId: card.jobId });
        if (run.abort.signal.aborted) break;
        if (!job?.ok || job.jobId !== card.jobId || job.descriptionComplete !== true || !job.description?.trim()) {
          run.state.errors++;
          log(`[read error] ${card.jobId}: ${clean(job?.code || 'DESCRIPTION_NOT_CONFIRMED')}`);
          await publish(run, { result: { jobId: card.jobId, error: job?.code || 'DESCRIPTION_NOT_CONFIRMED', profileHash } });
        } else if (job.applied !== true) {
          const vacancy = Object.fromEntries(['jobId', 'title', 'company', 'location', 'description'].map(key => [key, job[key]]));
          const key = digest(profileHash + JSON.stringify(vacancy));
          keys.set(job.jobId, key);
          let cached;
          try { cached = validateScore(cache[key]); } catch {}
          if (cached) {
            run.state.processed++; run.state.cached++;
            await publish(run, { result: { ...cached, jobId: job.jobId, fingerprint: key, profileHash, at: Date.now() } });
            log(`[cache] ${job.jobId}: ${cached.score}%`);
          } else pending.push(vacancy);
        }
        run.state.collected++;
        await publish(run);
      }
      const batches = batchJobs(pending);
      run.state.batchCount = batches.length;
      for (let index = 0; index < batches.length && !run.abort.signal.aborted; index++) {
        const batch = batches[index];
        run.state.stage = 'evaluating'; run.state.batch = index + 1; run.state.batchSize = batch.length;
        run.state.currentJob = null; run.state.jobId = null; run.state.stageStartedAt = Date.now();
        log(`[model ${index + 1}/${batches.length}] ${model} / ${REASONING}; ${batch.length} jobs in one request`);
        await publish(run); // Confirm the original page is still present before spending model usage.
        run.state.modelRequests++;
        const previouslyComplete = run.state.usageComplete; run.state.usageComplete = false;
        const heartbeat = setInterval(() => log(`[model ${index + 1}/${batches.length}] waiting ${Math.floor((Date.now() - run.state.stageStartedAt) / 1000)}s; ${model} / ${REASONING}`), 15000);
        let reply;
        try { reply = await score(profile, batch, run.abort.signal, { model, criteria }); }
        finally { clearInterval(heartbeat); }
        if (run.abort.signal.aborted) break;
        const results = validateBatch(reply, batch);
        if (reply.usage) {
          run.state.usageComplete = previouslyComplete;
          run.state.usage ||= { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 };
          for (const field of Object.keys(run.state.usage)) run.state.usage[field] += reply.usage[field] || 0;
          log(`[tokens] input=${reply.usage.input_tokens}, cached=${reply.usage.cached_input_tokens}, output=${reply.usage.output_tokens}`);
        } else { run.state.usageComplete = false; log('[tokens] CLI did not report usage'); }
        const byId = new Map(results.map(result => [result.jobId, result]));
        for (const job of batch) {
          const result = byId.get(job.jobId);
          if (result) cache[keys.get(job.jobId)] = validateScore(result);
        }
        await fs.mkdir(path.dirname(cachePath), { recursive: true });
        const temporary = cachePath + '.tmp';
        await fs.writeFile(temporary, JSON.stringify(Object.fromEntries(Object.entries(cache).slice(-5000))));
        await fs.rename(temporary, cachePath);
        run.state.stage = 'publishing';
        for (const job of batch) {
          if (run.abort.signal.aborted) break;
          const result = byId.get(job.jobId);
          if (result) {
            run.state.processed++;
            log(`[result] ${clean(job.company)} ${clean(job.title)} (${job.jobId}): ${result.score}% ${result.verdict}`);
            await publish(run, { result: { ...result, fingerprint: keys.get(job.jobId), profileHash, at: Date.now() } });
          } else {
            run.state.errors++;
            await publish(run, { result: { jobId: job.jobId, error: 'MODEL_RESULT_MISSING', profileHash } });
            log(`[missing result] ${job.jobId}; left unassessed`);
          }
        }
      }
      run.state.status = run.abort.signal.aborted ? 'stopped' : 'completed';
    } catch (error) {
      run.state.status = run.abort.signal.aborted ? 'stopped' : 'failed';
      run.state.error = error.message;
    } finally {
      delete run.inputs;
      run.state.jobId = null; run.state.currentJob = null;
      run.state.updatedAt = Date.now();
      log(`[${run.state.status}] collected=${run.state.collected}/${run.state.total}, assessed=${run.state.processed}, cached=${run.state.cached}, errors=${run.state.errors}${run.state.error ? '; ' + clean(run.state.error) : ''}`);
      try {
        await fs.mkdir(path.dirname(cachePath), { recursive: true });
        await fs.writeFile(path.join(path.dirname(cachePath), 'last-assessment.json'), JSON.stringify(run.state, null, 2));
      } catch { log('[metrics] could not persist last-assessment.json'); }
      try { await publish(run); } catch { /* UI lease also expires if the tab/bridge vanishes. */ }
      run.inProgress = false;
    }
  }
  return { state, active,
    async preview(models = listModels) {
      const inputs = current?.inputs;
      return { ...await (inputs ?? settings.read()), models: await models(), running: Boolean(inputs) };
    },
    async saveSettings(data) {
      if (active()) return { code: 'ASSESSMENT_BUSY' };
      saving = true;
      try { return await settings.save(data); }
      finally { saving = false; }
    },
    async reset(tabId) {
      if (!Number.isSafeInteger(tabId) || tabId < 0) return { ok: false, code: 'INVALID_TAB' };
      if (active()) return { ok: false, code: 'ASSESSMENT_BUSY' };
      resetting = true;
      try {
        await fs.rm(cachePath, { force: true });
        await fs.rm(path.join(path.dirname(cachePath), 'last-assessment.json'), { force: true });
        current = null;
        return { ok: true, state: state() };
      } catch { return { ok: false, code: 'ASSESSMENT_RESET_FAILED' }; }
      finally { resetting = false; }
    },
    start(tabId) {
      if (!Number.isSafeInteger(tabId) || tabId < 0) return { ok: false, code: 'INVALID_TAB' };
      if (active()) return { ok: false, code: 'ASSESSMENT_BUSY' };
      current = { inProgress: true, abort: new AbortController(), state: { runId: crypto.randomUUID(), tabId,
        status: 'running', stage: 'collecting', collected: 0, processed: 0, total: 0, errors: 0, cached: 0,
        model: null, reasoning: REASONING, modelRequests: 0, usage: null, usageComplete: true, stageStartedAt: Date.now(), updatedAt: Date.now() } };
      const run = current;
      run.done = execute(run);
      return { ok: true, state: state() };
    },
    stop(tabId) {
      if (!current?.inProgress || !['running', 'stopping'].includes(current.state.status) || current.state.tabId !== tabId) return { ok: false, code: 'NO_ACTIVE_ASSESSMENT' };
      current.state.status = 'stopping'; current.abort.abort();
      return { ok: true, state: state() };
    },
    async close() { if (current?.inProgress) { current.abort.abort(); await current.done; } }
  };
}
module.exports = { createAssessment };
