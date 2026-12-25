// The native port belongs to the service worker, so closing the popup won't
// interrupt OAuth or a page scan. Idle LinkedIn tabs never spawn a process.
const manualAssessment = (() => {
  let port, sequence = 0, idleTimer, active, last, loginError, starting = false;
  const pending = new Map();
  const fail = code => ({ ok: false, code });
  const busy = () => starting || !!active;

  function idle() {
    clearTimeout(idleTimer);
    if (!port || pending.size || busy()) return;
    idleTimer = setTimeout(() => {
      if (port && !pending.size && !busy()) { port.disconnect(); port = null; }
    }, 10000);
  }
  function disconnect(code) {
    port = null;
    if (active) last = { ...active, status: 'failed', error: code };
    active = null;
    for (const task of pending.values()) { clearTimeout(task.timer); task.resolve(fail(code)); }
    pending.clear();
  }
  async function read(command) {
    const { name, args, assessmentRunId, expiresAt } = command;
    if (!active || active.runId !== assessmentRunId || args.tabId !== active.tabId
        || !['assessment_control', 'list_jobs', 'open_job'].includes(name)) return fail('INVALID_COMMAND');
    if (Date.now() >= expiresAt) return fail('EXPIRED_REQUEST');
    const tab = await chrome.tabs.get(args.tabId);
    if (!tab.url?.startsWith('https://www.linkedin.com/jobs/') || linkedInResultsScope(tab.url) !== active.scope)
      return fail('SEARCH_CHANGED');
    if (name === 'assessment_control') {
      if (args.runId !== active.runId) return fail('INVALID_COMMAND');
      return handleAssessmentControl(args);
    }
    if (name === 'open_job' && !/^\d+$/.test(args.jobId)) return fail('INVALID_JOB');
    return chrome.tabs.sendMessage(tab.id, { type: 'LJTC_MCP_ACTION', name, jobId: args.jobId,
      assessmentRunId, expiresAt }, { frameId: 0 });
  }
  function connect() {
    const native = chrome.runtime.connectNative('com.autojobapply.assessment');
    let chunks = '';
    native.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port === native) disconnect('HOST_UNAVAILABLE');
    });
    native.onMessage.addListener(async message => {
      if (port !== native) return;
      if (message.failure) { disconnect(message.failure); return; }
      if (message.chunk) {
        chunks += message.chunk;
        if (!message.last) return;
        message = JSON.parse(chunks);
        chunks = '';
      }
      const { id, command, open, result } = message;
      if (command) {
        let reply;
        try { reply = await read(command); }
        catch { reply = fail('ASSESSMENT_UI_NOT_READY'); }
        if (port !== native) return;
        native.postMessage({ id, reply: reply || fail('READ_FAILED') });
        if (command.name === 'assessment_control' && command.args.runId === active?.runId
          && !['running', 'stopping'].includes(command.args.status)) {
          last = command.args;
          active = null;
          idle();
        }
        return;
      }
      const task = pending.get(id);
      if (!task) return;
      if (open) {
        if (task.action === 'login' && /^http:\/\/127\.0\.0\.1:\d+\/start\/[\w-]+$/.test(open)) {
          try { await chrome.tabs.create({ url: open }); }
          catch { void request('cancelLogin'); }
        }
        return;
      }
      pending.delete(id);
      clearTimeout(task.timer);
      if (task.action === 'start' && result.ok) active = { ...result.state, scope: task.scope };
      if (task.action === 'login') loginError = result.code;
      if (task.action === 'reset' && result.ok) last = null;
      task.resolve(result);
      idle();
    });
    return native;
  }
  function request(action, params = {}, scope) {
    clearTimeout(idleTimer);
    port ||= connect();
    const id = ++sequence;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        port?.disconnect();
        disconnect('HOST_TIMEOUT');
      }, action === 'login' ? 390000 : 90000);
      pending.set(id, { action, resolve, scope, timer });
      port.postMessage({ id, action, ...params });
    });
  }
  async function page(action, tab) {
    if (action === 'status' && !active) {
      if (last?.tabId === tab.id) return { ok: true, state: last };
      const { assessmentRun } = await chrome.storage.local.get('assessmentRun');
      const saved = assessmentRun?.tabId === tab.id && !['running', 'stopping'].includes(assessmentRun.status);
      return { ok: true, state: saved ? assessmentRun : { status: 'idle' } };
    }
    if (action === 'start') {
      if (busy()) return fail('ASSESSMENT_BUSY');
      starting = true;
      try { return await request(action, { tabId: tab.id }, linkedInResultsScope(tab.url)); }
      finally { starting = false; idle(); }
    }
    if (action === 'status' && active.tabId !== tab.id) return { ok: true, state: { status: 'idle' } };
    return request(action, { tabId: tab.id });
  }
  async function settings({ action, index, values }) {
    if (action === 'login') loginError = null;
    const result = await request(action, { index, values });
    if (action === 'account' && loginError) { result.loginError = loginError; loginError = null; }
    return result;
  }
  return { page, settings, busy };
})();
