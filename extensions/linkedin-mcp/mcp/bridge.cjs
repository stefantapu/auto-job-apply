const http = require('node:http');
const crypto = require('node:crypto');
const { PORT, getToken, validateTransport } = require('./common.cjs');
const { createAssessment } = require('./assessment.cjs');

function createBridge({ token, timeoutMs = 60000, pollMs = 20000, assessmentOptions = {}, now = Date.now }) {
  const pending = new Map();
  let poll = null;
  let lastBrowserActivityAt = 0;
  let busy = false;
  let closed = false;
  const json = (res, status, value) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(value));
  };
  async function body(req) {
    let value = '';
    for await (const chunk of req) {
      value += chunk;
      if (Buffer.byteLength(value) > 8 * 1024 * 1024) throw new Error('Body too large');
    }
    return JSON.parse(value);
  }
  function dispatch() {
    if (!poll) return;
    const item = [...pending.values()].find((entry) => !entry.delivered);
    if (!item) return;
    item.delivered = true; // At most once, including disconnects and lost responses.
    const { res, timer } = poll;
    poll = null;
    clearTimeout(timer);
    json(res, 200, { id: item.id, name: item.name, args: item.args, expiresAt: item.expiresAt, assessmentRunId: item.assessmentRunId });
  }
  function call(name, args) {
    if (closed) return Promise.resolve({ ok: false, code: 'BRIDGE_STOPPED' });
    if (busy) return Promise.resolve({ ok: false, code: 'BRIDGE_BUSY' });
    if (!poll && now() - lastBrowserActivityAt > 25000) return Promise.resolve({ ok: false, code: 'BROWSER_NOT_CONNECTED' });
    busy = true;
    return new Promise(resolve => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => finish({ ok: false, code: 'RESULT_UNKNOWN' }), timeoutMs);
      function finish(result) {
        clearTimeout(timer); pending.delete(id); busy = false; resolve(result);
      }
      pending.set(id, { id, name, args, delivered: false, finish,
        assessmentRunId: assessment.active() ? assessment.state().runId : null, expiresAt: Date.now() + timeoutMs });
      dispatch();
    });
  }
  const assessment = createAssessment({ ...assessmentOptions, call });
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (!/^127\.0\.0\.1:\d+$/.test(host || '')
      || (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin))) {
      return json(res, 403, { ok: false, code: 'INVALID_ORIGIN' });
    }
    const supplied = req.headers.authorization || '';
    const expected = `Bearer ${token}`;
    if (Buffer.byteLength(supplied) !== Buffer.byteLength(expected)
      || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
      return json(res, 401, { ok: false, code: 'UNAUTHORIZED' });
    }
    try {
      if (req.method === 'GET' && req.url === '/next') {
        if (poll) return json(res, 409, { ok: false, code: 'BROWSER_ALREADY_CONNECTED' });
        lastBrowserActivityAt = now();
        const timer = setTimeout(() => {
          if (poll?.res === res) poll = null;
          json(res, 200, null);
        }, pollMs);
        poll = { res, timer };
        res.on('close', () => {
          clearTimeout(timer);
          if (poll?.res === res) poll = null;
        });
        return dispatch();
      }
      if (req.method === 'POST' && req.url === '/result') {
        const result = await body(req);
        const item = pending.get(result.id);
        if (!item?.delivered) return json(res, 404, { ok: false, code: 'EXPIRED_REQUEST' });
        // During a long command the worker cannot repoll. Its valid result is
        // fresh connection evidence, even when the command itself failed.
        lastBrowserActivityAt = now();
        item.finish(result.result);
        return json(res, 200, { ok: true });
      }
      if (req.method === 'GET' && req.url === '/assessment/preview') {
        try { return json(res, 200, await assessment.preview()); }
        catch { return json(res, 500, { code: 'PROFILE_UNAVAILABLE' }); }
      }
      if (req.method === 'POST' && req.url === '/assessment/settings') {
        const data = await body(req);
        try {
          const result = await assessment.saveSettings(data);
          return json(res, result.code === 'INVALID_SETTINGS' ? 400 : result.code ? 409 : 200, result);
        } catch { return json(res, 500, { code: 'SAVE_FAILED' }); }
      }
      if (req.method === 'GET' && req.url === '/assessment/status') {
        return json(res, 200, { ok: true, state: assessment.state() });
      }
      if (req.method === 'POST' && ['/assessment/start', '/assessment/stop', '/assessment/reset'].includes(req.url)) {
        const { tabId } = await body(req);
        if (req.url === '/assessment/start' && busy) return json(res, 409, { ok: false, code: 'BRIDGE_BUSY' });
        return json(res, 200, req.url === '/assessment/reset' ? await assessment.reset(tabId)
          : req.url === '/assessment/start' ? assessment.start(tabId) : assessment.stop(tabId));
      }
      if (req.method === 'POST' && req.url === '/call') {
        const { name, args } = await body(req);
        validateTransport(name, args);
        if (busy) return json(res, 409, { ok: false, code: 'BRIDGE_BUSY' });
        // A client may call again before the browser has reopened its long poll.
        if (!poll && now() - lastBrowserActivityAt > 25000) return json(res, 503, { ok: false, code: 'BROWSER_NOT_CONNECTED' });
        if (assessment.active()) return json(res, 409, { ok: false, code: 'ASSESSMENT_BUSY' });
        return json(res, 200, await call(name, args));
      }
      json(res, 404, { ok: false, code: 'NOT_FOUND' });
    } catch {
      if (!res.headersSent) json(res, 400, { ok: false, code: 'INVALID_REQUEST' });
    }
  });
  server.on('close', () => {
    closed = true;
    void assessment.close();
    if (poll) { clearTimeout(poll.timer); poll = null; }
    for (const item of pending.values()) item.finish({ ok: false, code: 'BRIDGE_STOPPED' });
  });
  return server;
}
if (require.main === module) {
  const server = createBridge({ token: getToken() });
  server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  server.listen(PORT, '127.0.0.1', () => console.error(`LinkedIn bridge: http://127.0.0.1:${PORT}; Ctrl+C to stop.`));
}
module.exports = { createBridge };
