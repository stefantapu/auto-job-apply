const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { createBridge } = require('../mcp/bridge.cjs');
const { handle } = require('../mcp/server.cjs');
const { tools, validate } = require('../mcp/common.cjs');

test('long browser command result refreshes connection before the next poll opens', async t => {
  let clock = Date.now();
  const server = createBridge({ token: 'a'.repeat(64), timeoutMs: 1000, pollMs: 1000, now: () => clock });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: `Bearer ${'a'.repeat(64)}`, 'Content-Type': 'application/json' };
  const post = async (route, body) => (await fetch(base + route, { method: 'POST', headers, body: JSON.stringify(body) })).json();
  const poll = fetch(base + '/next', { headers });
  await new Promise(resolve => setTimeout(resolve, 20));
  const first = post('/call', { name: 'open_job', args: { tabId: 7, jobId: '17' } });
  const command = await (await poll).json();
  // Same browser is executing a long read; no /next poll can be open yet.
  clock += 59000;
  await post('/result', { id: command.id, result: { ok: false, code: 'JOB_PANEL_NOT_CONFIRMED' } });
  await first;
  const second = post('/call', { name: 'get_current_job', args: { tabId: 7 } });
  const premature = await Promise.race([second, new Promise(resolve => setTimeout(() => resolve(null), 30))]);
  assert.equal(premature, null, 'Freshly acknowledged browser must not be marked disconnected before repoll');
  const next = await (await fetch(base + '/next', { headers })).json();
  assert.equal(next?.name, 'get_current_job');
  await post('/result', { id: next.id, result: { ok: true } });
  assert.equal((await second).ok, true);
});

test('MCP initialization, discovery, validation and tool errors', async () => {
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  assert.equal(init.result.protocolVersion, '2025-11-25');
  assert.ok(init.result.capabilities.tools);
  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(list.result.tools.length, 22);
  assert.throws(() => validate('apply_job', { tabId: 1 }), /Invalid arguments/);
  assert.equal(tools.find((tool) => tool.name === 'apply_job').annotations.idempotentHint, false);
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.throws(() => validate('dismiss_job', { tabId: 1 }), /Invalid arguments/);
  assert.throws(() => validate('get_current_job', { tabId: '1' }), /Invalid arguments/);
  assert.throws(() => validate('list_job_tabs', { arbitrary: true }), /Invalid arguments/);
  const response = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'list_job_tabs', arguments: {} } }, async () => ({ ok: false, code: 'BROWSER_NOT_CONNECTED' }));
  assert.equal(response.result.isError, true);
  assert.equal(tools.find((tool) => tool.name === 'send_to_sheets').annotations.idempotentHint, false);
});

test('real MCP subprocess emits only newline-delimited protocol responses on stdout', async () => {
  const child = spawn(process.execPath, [path.join(__dirname, '../mcp/server.cjs')], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'ping' }
  ];
  child.stdin.end(requests.map(JSON.stringify).join('\n') + '\n');
  const [code] = await once(child, 'close');
  assert.equal(code, 0, stderr);
  const responses = stdout.trim().split('\n').map(JSON.parse);
  assert.deepEqual(responses.map((item) => item.id), [1, 2, 3]);
  assert.equal(responses[1].result.tools.length, 22);
  assert.doesNotMatch(stdout, /[a-f0-9]{64}/);
});

test('real localhost bridge authenticates, delivers once, returns results, and never requeues a timeout', async (t) => {
  const token = 'a'.repeat(64);
  const server = createBridge({ token, timeoutMs: 120, pollMs: 500 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  assert.equal((await fetch(`${base}/next`)).status, 401);
  assert.equal((await fetch(`${base}/next`, { headers: { ...headers, Origin: 'https://evil.example' } })).status, 403);
  const offline = await fetch(`${base}/call`, { method: 'POST', headers,
    body: JSON.stringify({ name: 'list_job_tabs', args: {} }) });
  assert.equal((await offline.json()).code, 'BROWSER_NOT_CONNECTED');
  const poll = fetch(`${base}/next`, { headers });
  // Wait for the HTTP server to register the long poll before issuing the call.
  await new Promise((resolve) => setTimeout(resolve, 25));
  const called = handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'dismiss_job', arguments: { tabId: 7, jobId: '123' }
  } }, async (name, args) => (await fetch(`${base}/call`, {
    method: 'POST', headers, body: JSON.stringify({ name, args })
  })).json());
  const command = await (await poll).json();
  assert.equal(command.name, 'dismiss_job');
  assert.deepEqual(command.args, { tabId: 7, jobId: '123' });
  await fetch(`${base}/result`, { method: 'POST', headers,
    body: JSON.stringify({ id: command.id, result: { ok: true, dismissed: true } }) });
  assert.equal((await called).result.isError, false);
  assert.equal((await fetch(`${base}/result`, { method: 'POST', headers,
    body: JSON.stringify({ id: command.id, result: { ok: true } }) })).status, 404);
  const next = fetch(`${base}/next`, { headers });
  await new Promise((resolve) => setTimeout(resolve, 25));
  const timeout = fetch(`${base}/call`, { method: 'POST', headers,
    body: JSON.stringify({ name: 'send_to_sheets', args: { tabId: 7, jobId: '123' } }) });
  const write = await (await next).json();
  assert.equal(write.name, 'send_to_sheets');
  assert.equal((await (await timeout).json()).code, 'RESULT_UNKNOWN');
  assert.equal(await (await fetch(`${base}/next`, { headers })).json(), null);
});

function contentHarness() {
  let jobId = '123';
  let dismissed = false;
  let clicks = 0;
  let confirmations = 0;
  let sends = 0;
  const surface = {};
  const context = vm.createContext({
    Date, Promise, window: { setTimeout: (fn) => setTimeout(fn, 0) },
    getCurrentJobId: () => jobId, isJobsPage: () => true,
    getCurrentJobDismissButton: () => ({ undo: dismissed, click() { dismissed = !dismissed; clicks++; } }),
    isUndoDismissButton: (button) => button.undo,
    getJobSurface: () => surface, buildTopClipboardText: () => 'summary',
    getCurrentJobApplyButton: () => ({ click() { clicks++; } }),
    buildDescriptionClipboardText: () => 'description',
    confirmExternalApplication: (id) => { if (id === jobId) confirmations++; },
    navigator: { clipboard: { writeText: async () => {} } },
    chrome: { runtime: { sendMessage: async () => { sends++; return { ok: true, cell: 'A1', nextCell: 'A2' }; } } }
  });
  const source = fs.readFileSync(path.join(__dirname, '../content.js'), 'utf8');
  vm.runInContext(source.slice(source.indexOf('  let mcpActionPending = false;'),
    source.indexOf('  function removeLegacyHeaderButton(')), context);
  return {
    call: (name, id = '123') => context.executeMcpAction({ name, jobId: id, expiresAt: Date.now() + 5000 }),
    changeJob: () => { jobId = '456'; }, stats: () => ({ clicks, confirmations, sends })
  };
}

test('content actions read text, enforce job identity and make dismiss/undo idempotent', async () => {
  const page = contentHarness();
  assert.equal((await page.call('get_description')).text, 'description');
  assert.equal((await page.call('dismiss_job')).dismissed, true);
  assert.equal((await page.call('dismiss_job')).changed, false);
  assert.equal((await page.call('undo_dismiss')).dismissed, false);
  assert.equal((await page.call('undo_dismiss')).changed, false);
  assert.equal(page.stats().clicks, 2);
  page.changeJob();
  assert.equal((await page.call('send_to_sheets')).code, 'JOB_CHANGED');
  assert.equal(page.stats().sends, 0);
});

test('MCP Sheets action uses existing relay, confirms only successful result', async () => {
  const page = contentHarness();
  const result = await page.call('send_to_sheets');
  assert.equal(result.cell, 'A1');
  assert.equal(result.nextCell, 'A2');
  assert.deepEqual(page.stats(), { clicks: 0, sends: 1, confirmations: 1 });
});

test('MCP Apply clicks only the current job and never submits an application', async () => {
  const page = contentHarness();
  const result = await page.call('apply_job');
  assert.equal(result.clicked, true);
  assert.equal(result.applicationSubmitted, false);
  assert.equal(page.stats().clicks, 1);
  page.changeJob();
  assert.equal((await page.call('apply_job')).code, 'JOB_CHANGED');
  assert.equal(page.stats().clicks, 1);
});

test('worker targets explicit LinkedIn tab and never sends to unrelated sites', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../mcp-bridge.js'), 'utf8');
  let url = 'https://www.linkedin.com/jobs/search/?currentJobId=123';
  const sent = [];
  const context = vm.createContext({ Date, chrome: { tabs: {
    get: async () => ({ id: 7, url }),
    sendMessage: async (...args) => { sent.push(args); return { ok: true }; }
  } } });
  vm.runInContext(source.slice(source.indexOf('async function executeMcpCommand('),
    source.indexOf('async function startMcpLoop(')), context);
  const command = { name: 'dismiss_job', args: { tabId: 7, jobId: '123' }, expiresAt: Date.now() + 10000 };
  assert.equal((await context.executeMcpCommand(command)).ok, true);
  assert.equal(sent[0][0], 7);
  assert.equal(sent[0][1].jobId, '123');
  url = 'https://www.linkedin.com.evil.example/jobs/';
  assert.equal((await context.executeMcpCommand(command)).code, 'NOT_LINKEDIN_JOBS');
  assert.equal(sent.length, 1);
  assert.equal((await context.executeMcpCommand({ ...command, expiresAt: 0 })).code, 'EXPIRED_REQUEST');
});
