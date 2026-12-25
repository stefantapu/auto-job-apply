const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createBridge } = require('../mcp/bridge.cjs');

test('popup HTTP → paired browser → model → saved badge; concurrent MCP commands blocked; stop unlocks', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ljtc-bridge-assessment-'));
  const profilePath = path.join(dir, 'profile.md'); await fs.writeFile(profilePath, 'React 5 years');
  let modelStarted;
  const ready = new Promise(resolve => { modelStarted = resolve; });
  const server = createBridge({ token: 'a'.repeat(64), timeoutMs: 1000, pollMs: 100,
    assessmentOptions: { profilePath, cachePath: path.join(dir, 'cache.json'),
      score: async (_profile, _job, signal) => {
        modelStarted();
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        throw Error('SCORING_STOPPED');
      } } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: `Bearer ${'a'.repeat(64)}`, 'Content-Type': 'application/json' };
  const controller = new AbortController(), seen = [];
  const browser = (async () => {
    try {
      while (!controller.signal.aborted) {
        const command = await (await fetch(base + '/next', { headers, signal: controller.signal })).json();
        if (!command) continue;
        seen.push(command);
        let result = { ok: true };
        if (command.name === 'list_jobs') result = { ok: true, complete: true, jobs: [{ jobId: '1' }] };
        if (command.name === 'open_job') result = { ok: true, jobId: '1', descriptionComplete: true, description: 'React developer' };
        await fetch(base + '/result', { method: 'POST', headers, signal: controller.signal,
          body: JSON.stringify({ id: command.id, result }) });
      }
    } catch (error) { if (!controller.signal.aborted) throw error; }
  })();
  t.after(async () => {
    controller.abort(); server.closeAllConnections(); server.close(); await browser;
    assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep));
    await fs.rm(dir, { recursive: true, force: true });
  });
  const post = async (route, body) => (await fetch(base + route, { method: 'POST', headers, body: JSON.stringify(body) })).json();
  assert.equal((await fetch(base + '/assessment/status')).status, 401);
  const preview = base + '/assessment/preview';
  assert.equal((await fetch(preview)).status, 401);
  await fs.writeFile(profilePath, '## Факты из CV\n- Имя: Private\n- React 5 years');
  await fs.writeFile(path.join(dir, 'scoring-calibration.md'), 'Custom rules');
  const before = await fetch(preview, { headers });
  assert.equal(before.headers.get('cache-control'), 'no-store');
  const inputs = await before.json();
  assert.equal(inputs.profile, '- React 5 years\n\nCustom rules');
  assert.equal(inputs.running, false);
  assert.match(inputs.criteria, /Rubric:/);
  assert.equal((await post('/assessment/start', { tabId: -1 })).code, 'INVALID_TAB');
  assert.equal((await post('/assessment/start', { tabId: 7 })).ok, true);
  await ready;
  assert.equal((await post('/assessment/settings', inputs)).code, 'ASSESSMENT_BUSY');
  await fs.writeFile(profilePath, 'New profile');
  assert.deepEqual(await (await fetch(preview, { headers })).json(), { ...inputs, running: true });
  assert.equal((await post('/assessment/reset', { tabId: 7 })).code, 'ASSESSMENT_BUSY');
  assert.equal((await post('/assessment/start', { tabId: 7 })).code, 'ASSESSMENT_BUSY');
  assert.equal((await post('/call', { name: 'apply_job', args: { tabId: 7, jobId: '1' } })).code, 'ASSESSMENT_BUSY');
  assert.ok(seen.filter(x => x.name !== 'assessment_control').every(x => x.assessmentRunId));
  assert.equal((await post('/assessment/stop', { tabId: 8 })).ok, false);
  assert.equal((await post('/assessment/stop', { tabId: 7 })).ok, true);
  let state;
  for (let i = 0; i < 100; i++) {
    state = (await (await fetch(base + '/assessment/status', { headers })).json()).state;
    if (state.status === 'stopped') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(state.status, 'stopped');
  assert.equal((await (await fetch(preview, { headers })).json()).profile, 'New profile\n\nCustom rules');
  for (let i = 0; i < 100 && !seen.some(x => x.name === 'assessment_control' && x.args.status === 'stopped'); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(seen.some(x => x.name === 'assessment_control' && x.args.status === 'stopped'));
  assert.equal(seen.filter(x => x.name === 'open_job').length, 1);
  assert.equal((await post('/assessment/reset', { tabId: 7 })).ok, true);
  const settings = await (await fetch(preview, { headers })).json();
  assert.equal((await fetch(base + '/assessment/settings', { method: 'POST' })).status, 401);
  assert.equal((await post('/assessment/settings', { ...settings, model: '--bad' })).code, 'INVALID_SETTINGS');
  assert.equal((await post('/assessment/settings', { ...settings, criteria: ' ' })).code, 'INVALID_SETTINGS');
  const saved = await post('/assessment/settings', { ...settings, model: 'test-model', profile: 'Edited' });
  assert.equal(saved.model, 'test-model');
  assert.equal((await post('/assessment/settings', settings)).code, 'SETTINGS_CHANGED');
  assert.equal((await (await fetch(preview, { headers })).json()).profile, 'Edited');
  assert.equal(await fs.readFile(profilePath, 'utf8'), 'New profile');
  assert.equal((await (await fetch(base + '/assessment/status', { headers })).json()).state.status, 'idle');
});
