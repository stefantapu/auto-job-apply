const { createAssessment } = require('../mcp/assessment.cjs');
const { openStore } = require('./store.cjs');
const { createAuth } = require('./auth.cjs');
const { chatgpt } = require('./scoring.cjs');

const safeCode = (error, fallback) => /^[A-Z_]{3,48}$/.test(error?.message) ? error.message : fallback;

function createHost(send, auth, options = {}) {
  const api = chatgpt(auth);
  const pending = new Map();
  let sequence = 0, closed = false, busy = false, login;
  const controller = createAssessment({
    log() {}, score: api.score, ...options,
    call(name, args) {
      if (closed) return Promise.resolve({ ok: false, code: 'HOST_CLOSED' });
      const id = ++sequence;
      const expiresAt = Date.now() + 60000;
      return new Promise(resolve => {
        const timer = setTimeout(() => finish({ ok: false, code: 'READ_TIMEOUT' }), 60000);
        function finish(value) { clearTimeout(timer); pending.delete(id); resolve(value); }
        pending.set(id, finish);
        send({ command: { name, args, expiresAt, assessmentRunId: controller.state().runId }, id });
      });
    }
  });
  async function handle({ action, tabId, index, values, id }) {
    if (action === 'account') return { ok: true, ...auth.status(), pending: !!login, running: controller.active() };
    if (action === 'status') return { ok: true, state: controller.state() };
    if (action === 'stop') return controller.stop(tabId);
    if (action === 'cancelLogin') { login?.abort(); return { ok: true }; }
    if (busy || (controller.active() && action !== 'preview')) return { ok: false, code: 'ASSESSMENT_BUSY' };
    busy = true;
    try {
      switch (action) {
        case 'login':
          login = new AbortController();
          await auth.login(index, url => send({ open: url, id }), login.signal);
          return { ok: true, ...auth.status() };
        case 'select':
          await auth.select(index);
          return { ok: true, ...auth.status() };
        case 'logout':
          return { ok: true, revoked: await auth.logout(), ...auth.status() };
        case 'preview':
          // Keep the profile editor available offline and before sign-in.
          return { ok: true, ...await controller.preview(() => api.models().catch(() => [])) };
        case 'settings': {
          const saved = await controller.saveSettings(values);
          return { ...saved, ok: !saved.code };
        }
        case 'start': {
          const models = await api.models();
          const settings = await controller.preview(() => models).catch(() => { throw Error('PROFILE_UNAVAILABLE'); });
          if (settings.models.length && !settings.models.some(model => model.id === settings.model))
            return { ok: false, code: 'MODEL_UNAVAILABLE' };
          return controller.start(tabId);
        }
        case 'reset': return await controller.reset(tabId);
        default: return { ok: false, code: 'INVALID_ACTION' };
      }
    } catch (error) {
      const fallback = { preview: 'PROFILE_UNAVAILABLE', settings: 'SAVE_FAILED', login: 'AUTH_FAILED' }[action];
      return { ok: false, code: safeCode(error, fallback || 'NETWORK_ERROR') };
    } finally { busy = false; login = null; }
  }
  const tasks = new Set();
  return {
    receive(message) {
      if (closed) return;
      if ('reply' in message) return pending.get(message.id)?.(message.reply);
      const task = handle(message).then(result => {
        if (!closed) send({ id: message.id, result });
      }).finally(() => tasks.delete(task));
      tasks.add(task);
    },
    async close() {
      closed = true;
      login?.abort();
      for (const finish of pending.values()) finish({ ok: false, code: 'HOST_CLOSED' });
      await Promise.allSettled(tasks);
      await controller.close();
    }
  };
}

// Chromium native messaging uses little-endian lengths on Windows. The 1 MiB
// outbound limit applies to each frame, including both copies of a large profile.
function write(message) {
  function frame(text) {
    const body = Buffer.from(text);
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([header, body]));
  }
  const json = JSON.stringify(message);
  if (Buffer.byteLength(json) <= 1024 * 1024) return frame(json);
  for (let i = 0; i < json.length; i += 100000) {
    frame(JSON.stringify({ chunk: json.slice(i, i + 100000), last: i + 100000 >= json.length }));
  }
}
async function main() {
  let store;
  try { store = await openStore(); }
  catch (error) { write({ failure: safeCode(error, 'STORE_FAILED') }); return; }
  const host = createHost(write, createAuth(store));
  let pending = Buffer.alloc(0);
  try {
    for await (const bytes of process.stdin) {
      pending = Buffer.concat([pending, bytes]);
      while (pending.length >= 4) {
        const size = pending.readUInt32LE();
        if (size > 8 * 1024 * 1024) throw Error('REQUEST_TOO_LARGE');
        if (pending.length < size + 4) break;
        host.receive(JSON.parse(pending.subarray(4, size + 4)));
        pending = pending.subarray(size + 4);
      }
    }
  } finally { await host.close(); await store.close(); }
}

if (require.main === module) main().catch(() => { process.exitCode = 1; });
module.exports = { createHost };
