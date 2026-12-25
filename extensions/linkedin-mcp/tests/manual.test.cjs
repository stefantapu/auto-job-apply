const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { setTimeout: delay } = require('node:timers/promises');
const { createHost } = require('../manual/host.cjs');
const { createAuth, verifyIdentity } = require('../manual/auth.cjs');
const { readStream, chatgpt } = require('../manual/scoring.cjs');
const { MODEL } = require('../mcp/scorer.cjs');

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const keys = [{ ...publicKey.export({ format: 'jwk' }), kid: 'sample' }];
const claims = { sub: 'account', iss: 'https://auth.openai.com', aud: 'client', nonce: 'random',
  exp: Date.now() / 1000 + 300, email: 'user@example.com' };
function token(data) {
  const text = [{ kid: 'sample', alg: 'RS256' }, data].map(v => Buffer.from(JSON.stringify(v)).toString('base64url')).join('.');
  return text + '.' + sign('RSA-SHA256', Buffer.from(text), privateKey).toString('base64url');
}

test('ChatGPT sign-in checks signature, client, issuer, expiration, nonce and returning identity', async t => {
  t.mock.method(global, 'fetch', async () => Response.json({ keys }));
  const verify = jwt => verifyIdentity(jwt, 'client', 'random', 'account');
  assert.equal((await verify(token(claims))).email, claims.email);
  for (const invalid of [{ iss: 'other' }, { aud: 'other' }, { exp: 0 }, { nonce: 'other' }, { sub: 'other' }])
    await assert.rejects(verify(token({ ...claims, ...invalid })), /INVALID_IDENTITY/);
  await assert.rejects(verify(token(claims).slice(0, -6) + 'aaaaaa'), /INVALID_IDENTITY/);
});

test('loopback sign-in uses PKCE, rejects wrong state, retains client, rotates once and revokes', async t => {
  const store = { data: { host: 'urn:uuid:test', accounts: [], active: null }, async save(next) { this.data = next; } };
  const auth = createAuth(store);
  const localFetch = global.fetch;
  let params, refresh = 0, revoked = false;
  t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(opts.redirect, 'error');
    if (url.endsWith('jwks.json')) return Response.json({ keys });
    const body = Object.fromEntries(opts.body);
    assert.equal(body.client_id, 'client');
    if (url.endsWith('/revoke')) {
      assert.equal(body.token, 'rotated');
      revoked = true;
      return new Response('');
    }
    assert.equal(body.resource, 'https://api.openai.com/v1');
    if (body.grant_type === 'refresh_token') {
      ++refresh;
      assert.equal(body.refresh_token, 'first');
      return Response.json({ token_type: 'Bearer', access_token: 'fresh', refresh_token: 'rotated', expires_in: 3600 });
    }
    assert.equal(body.redirect_uri, params.get('redirect_uri'));
    assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), params.get('code_challenge'));
    return Response.json({ token_type: 'Bearer', scope: params.get('scope'), access_token: 'short',
      id_token: token({ ...claims, nonce: params.get('nonce') }), refresh_token: 'first', expires_in: 5 });
  });
  const start = Promise.withResolvers();
  const login = auth.login(null, start.resolve, new AbortController().signal);
  const first = await localFetch(await start.promise, { redirect: 'manual' });
  assert.equal(first.status, 302);
  const url = new URL(first.headers.get('location'));
  assert.equal(url.origin, claims.iss);
  params = url.searchParams;
  assert.equal(params.get('client_id'), 'dynamic_agent_client');
  assert.equal(params.get('ext_agent_host_id'), store.data.host);
  assert.equal(params.get('code_challenge_method'), 'S256');
  const callback = params.get('redirect_uri') + '?code=test&client_id=client&state=';
  assert.equal((await localFetch(callback + 'wrong')).status, 400);
  assert.equal((await localFetch(callback + params.get('state'))).status, 200);
  await login;
  assert.equal(auth.status().accounts[0].sharing, true);
  assert.deepEqual(await Promise.all([auth.access(), auth.access()]), ['fresh', 'fresh']);
  assert.equal(refresh, 1);
  assert.ok(!JSON.stringify(auth.status()).includes('fresh'));
  assert.ok(await auth.logout());
  assert.ok(revoked);
  assert.equal(store.data.accounts[0].client, 'client');
  assert.equal(store.data.accounts[0].tokens, undefined);
  await assert.rejects(auth.access(), /LOGIN_REQUIRED/);
});

test('a revoked session requires a fresh login without retrying the request or losing the client ID', async t => {
  const store = { data: { active: 0, accounts: [{ client: 'client', tokens: { access_token: 'old',
    expires: Date.now() + 3600000, scopes: ['chatgpt.tokens.use.direct'] } }] }, async save(next) { this.data = next; } };
  const auth = createAuth(store);
  const network = t.mock.method(global, 'fetch', async () => Response.json({}, { status: 401 }));
  await assert.rejects(chatgpt(auth).models(), /LOGIN_REQUIRED/);
  assert.equal(auth.status().accounts[0].sharing, false);
  await assert.rejects(auth.access(), /LOGIN_REQUIRED/);
  assert.equal(store.data.accounts[0].client, 'client');
  assert.equal(network.mock.callCount(), 1);
});

test('identity alone never authorizes inference or submits a profile', async t => {
  const auth = createAuth({ data: { active: 0, accounts: [{ tokens: { scopes: ['email'], expires: Date.now() + 3600000 } }] } });
  const network = t.mock.method(global, 'fetch', async () => {});
  await assert.rejects(chatgpt(auth).score('private', [], new AbortController().signal, {}), /PLAN_REQUIRED/);
  assert.equal(network.mock.callCount(), 0);
});

function stream(...events) {
  const bytes = Buffer.from(events.map(e => 'data: ' + JSON.stringify(e) + '\r\n\r\n').join(''));
  return new Response(new ReadableStream({ start(c) {
    for (let i = 0; i < bytes.length; i += 13) c.enqueue(bytes.subarray(i, i + 13));
    c.close();
  } }));
}
test('partial responses, refusals and plan limits never create a score', async () => {
  const partial = { type: 'response.output_text.delta', delta: '{"results":[]}' };
  await assert.rejects(readStream(stream(partial)), /STREAM_INCOMPLETE/);
  await assert.rejects(readStream(stream(partial, { type: 'response.incomplete' })), /STREAM_INCOMPLETE/);
  await assert.rejects(readStream(stream(partial, { type: 'response.failed',
    response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } })), /PLAN_LIMIT/);
});

test('manual page scan, cached rerun, stop and reset use the native port without MCP', { timeout: 10000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aja-manual-scan-'));
  const profilePath = path.join(dir, 'profile.md'), cachePath = path.join(dir, 'cache.json');
  await fs.writeFile(profilePath, 'Test profile');
  const saved = {}, tab = { id: 8, url: 'https://www.linkedin.com/jobs/search/?keywords=React' };
  const popup = { id: 'id', url: 'chrome-extension://id/popup.html' };
  const sender = { id: 'id', url: tab.url, frameId: 0, tab };
  let listener, nativeMessage, opens = 0, modelCalls = 0, host, block = false;
  const timers = new Set();
  t.after(async () => {
    await host?.close();
    for (const timer of timers) clearTimeout(timer);
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith('aja-manual-scan-'));
    await fs.rm(dir, { recursive: true, force: true });
  });
  const result = { jobId: '23', score: 88, verdict: 'suitable', reason: 'Подходит', blockers: [],
    coreFit: 'matched', coreRequirement: 'React', eligibility: ['remoteLocation', 'workArrangement',
      'workAuthorization', 'citizenshipClearance', 'language'].map(category => ({ category,
        status: 'not_stated', requirement: 'None', comparison: 'Нет требования' })) };
  t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(opts.headers.Authorization, 'Bearer synthetic');
    if (url === 'https://api.openai.com/v1/models') return Response.json({ models: [{ slug: MODEL, visibility: 'list' }] });
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const req = JSON.parse(opts.body);
    assert.equal(req.store, false);
    assert.equal(req.stream, true);
    assert.equal(req.text.format.strict, true);
    assert.match(req.input[0].content, /Test profile/);
    assert.match(req.input[0].content, /Full vacancy/);
    ++modelCalls;
    if (block) return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(Error('stopped'))));
    return stream({ type: 'response.output_text.delta', delta: JSON.stringify({ results: [result] }) },
      { type: 'response.completed', response: { usage: { input_tokens: 40, output_tokens: 25, input_tokens_details: { cached_tokens: 3 } } } });
  });
  const ctx = vm.createContext({ clearTimeout, setTimeout(...args) { const timer = setTimeout(...args); timers.add(timer); return timer; },
    linkedInResultsScope: require('../results-scope.js'), chrome: {
      runtime: { id: 'id', getURL: p => 'chrome-extension://id/' + p,
        onMessage: { addListener(fn) { listener = fn; } },
        connectNative() {
          ++opens;
          host = createHost(msg => queueMicrotask(() => nativeMessage(structuredClone(msg))),
            { access: async () => 'synthetic' }, { profilePath, cachePath });
          return { onMessage: { addListener(fn) { nativeMessage = fn; } }, onDisconnect: { addListener() {} },
            postMessage: m => host.receive(structuredClone(m)) };
        }
      },
      storage: { local: { get: async () => structuredClone(saved), set: async data => Object.assign(saved, structuredClone(data)) } },
      tabs: { get: async () => tab, async sendMessage(id, msg) {
        assert.equal(id, 8);
        if (msg.type === 'LJTC_ASSESSMENT_STATE') return { ok: true };
        assert.equal(msg.assessmentRunId, saved.assessmentRun.runId);
        if (msg.name === 'list_jobs') return { ok: true, complete: true, jobs: [{ jobId: '23' }, { jobId: '22', applied: true }] };
        assert.equal(msg.name, 'open_job');
        assert.equal(msg.jobId, '23');
        return { ok: true, jobId: '23', descriptionComplete: true, description: 'Full vacancy' };
      } }
    } });
  for (const file of ['manual-client.js', 'assessment-worker.js'])
    vm.runInContext(await fs.readFile(path.join(__dirname, '..', file), 'utf8'), ctx);
  const send = (action, from = sender) => new Promise(resolve => listener({ type: 'LJTC_ASSESSMENT_REQUEST', action, tabId: 8 }, from, resolve));
  const until = async predicate => { for (let i = 0; i < 250; i++) { if (predicate()) return; await delay(10); } assert.fail('timeout'); };
  assert.equal((await send('status')).state.status, 'idle');
  for (const action of ['preview', 'login', 'logout', 'settings', 'account', 'reset'])
    assert.equal((await send(action)).code, 'INVALID_ACTION');
  assert.equal((await send('start', { ...sender, frameId: 3 })).code, 'INVALID_ACTION');
  assert.equal(opens, 0);
  assert.ok((await send('start')).ok);
  await until(() => saved.assessmentRun?.status === 'completed');
  assert.equal(saved.assessmentScores['23'].score, 88);
  assert.equal(saved.assessmentRun.usage.cached_input_tokens, 3);
  assert.ok(!JSON.stringify(saved).includes('Full vacancy'));
  assert.ok((await send('start')).ok);
  await until(() => saved.assessmentRun?.cached === 1 && saved.assessmentRun.status === 'completed');
  assert.equal(modelCalls, 1);
  assert.ok((await send('reset', popup)).ok);
  assert.equal(Object.keys(saved.assessmentScores).length, 0);
  block = true;
  assert.ok((await send('start')).ok);
  await until(() => modelCalls === 2);
  assert.ok((await send('stop')).ok);
  await until(() => saved.assessmentRun?.status === 'stopped');
});
