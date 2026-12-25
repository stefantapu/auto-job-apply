// Optional, paired localhost bridge. Runs in the extension service worker only.
const MCP_BRIDGE_URL = 'http://127.0.0.1:17373';
let mcpLoopRunning = false;

async function executeMcpCommand(command) {
  if (typeof manualAssessment !== 'undefined' && manualAssessment.busy()) return { ok: false, code: 'ASSESSMENT_BUSY' };
  if (Date.now() >= command.expiresAt) return { ok: false, code: 'EXPIRED_REQUEST' };
  const { name, args } = command;
  if (name === 'assessment_control') return handleAssessmentControl(args);
  const allowed = ['get_current_job', 'get_description', 'dismiss_job', 'undo_dismiss',
    'apply_job', 'send_to_sheets', 'send_to_chatgpt', 'copy_and_confirm', 'list_jobs', 'open_job', 'next_page',
    'get_job_apply_url', 'get_easy_apply_form', 'fill_easy_apply', 'advance_easy_apply', 'upload_easy_apply_document', 'get_company_profile'];
  const journalApi = typeof LjtcJournal === 'undefined' ? null : LjtcJournal;
  const journal = journalApi?.createJournal((await chrome.storage?.local.get('traversalJournal'))?.traversalJournal);
  const save = async () => chrome.storage.local.set({ traversalJournal: journal });
  if (name === 'journal_read') return journalApi.read(journal, args.jobId, args.includeApplied);
  if (name === 'journal_import') {
    const result = journalApi.importMarkdown(journal, args.markdown); await save(); return result;
  }
  if (name === 'journal_update') {
    const tab = await chrome.tabs.get(args.tabId);
    if (!tab.url?.startsWith('https://www.linkedin.com/jobs/')) return { ok: false, code: 'NOT_LINKEDIN_JOBS' };
    const known = journal.jobs[args.jobId];
    if (known?.tabId !== args.tabId) return { ok: false, code: 'JOB_NOT_OBSERVED_IN_TAB', detail: 'Open/read this job in the requested tab first.' };
    const job = journalApi.update(journal, args); await save(); return { ok: true, job };
  }
  if (name === 'journal_resolve') {
    if (!args.evidence?.trim() || (args.operation !== 'next_page' && !/^\d+$/.test(args.jobId || ''))) {
      return { ok: false, code: 'RECONCILIATION_EVIDENCE_REQUIRED' };
    }
    const owner = args.operation === 'next_page' ? journal.navigation : journal.jobs[args.jobId];
    const key = args.operation === 'next_page' ? String(args.tabId) : args.stateId ? `${args.operation}:${args.stateId}` : args.operation;
    const operation = owner?.operations?.[key];
    if (!operation || operation.tabId !== args.tabId) return { ok: false, code: 'OPERATION_NOT_FOUND' };
    if (operation.state === 'confirmed') return { ok: false, code: 'OPERATION_ALREADY_CONFIRMED' };
    (owner.reconciliations ||= []).push({ operation: args.operation, tabId: args.tabId, evidenceNotPerformed: args.evidence, at: Date.now() });
    delete owner.operations[key]; await save(); return { ok: true, status: 'resolved_not_performed' };
  }
  if (name === 'list_job_tabs') {
    const tabs = await chrome.tabs.query({ url: 'https://www.linkedin.com/jobs/*' });
    return { ok: true, tabs: tabs.map(({ id, title, url }) => ({ tabId: id, title, url })) };
  }
  if (!allowed.includes(name) || !Number.isSafeInteger(args?.tabId)) {
    return { ok: false, code: 'INVALID_COMMAND' };
  }
  const tab = await chrome.tabs.get(args.tabId);
  if (!tab.url?.startsWith('https://www.linkedin.com/jobs/')) return { ok: false, code: 'NOT_LINKEDIN_JOBS' };
  // No reinjection or delivery retry: a lost response can follow a completed write.
  const formWrite = ['fill_easy_apply', 'advance_easy_apply', 'upload_easy_apply_document'].includes(name);
  const guarded = formWrite || ['apply_job', 'send_to_sheets', 'send_to_chatgpt', 'copy_and_confirm', 'next_page'].includes(name);
  const job = journal && args.jobId ? journalApi.entry(journal, args.jobId) : null;
  if ((name === 'apply_job' || formWrite) && job && (job.submitted || job.sheetsConfirmed || job.linkedin.applied === true)) {
    return { ok: false, code: 'ALREADY_APPLIED', jobId: args.jobId };
  }
  const operationOwner = job || (journal && (journal.navigation ||= {}));
  const operationKey = name === 'next_page' ? String(tab.id) : formWrite ? `${name}:${args.stateId}` : name;
  if (guarded && operationOwner) {
    operationOwner.operations ||= {};
    if (operationOwner.operations[operationKey]) return { ok: false, code: 'OPERATION_ALREADY_ATTEMPTED', detail: 'Inspect saved operation; no blind retry.', operation: operationOwner.operations[operationKey] };
    if (formWrite && Object.entries(operationOwner.operations).some(([key, operation]) => /^(?:fill_easy_apply|advance_easy_apply|upload_easy_apply_document):/.test(key) && operation.state === 'unknown')) {
      return { ok: false, code: 'OPERATION_PENDING', detail: 'An earlier form write is uncertain. Reading a newer form state does not permit retry; reconcile it with explicit evidence first.' };
    }
    operationOwner.operations[operationKey] = { state: 'unknown', at: Date.now(), tabId: tab.id };
    await save(); // Durable before dispatch, including worker termination and lost responses.
  }
  let result = await chrome.tabs.sendMessage(tab.id, { type: 'LJTC_MCP_ACTION', name,
    jobId: args.jobId, args, assessmentRunId: command.assessmentRunId, expiresAt: command.expiresAt }, { frameId: 0 });
  if (name === 'get_company_profile' && result?.ok && result.companyUrl) {
    result = { ...await readLinkedInCompany(result.companyUrl, args.includePosts, command.expiresAt), jobId: args.jobId };
  }
  if (journal) {
    journalApi.observe(journal, result || {}, tab.id);
    if (job && name === 'send_to_sheets' && result?.ok) job.sheetsConfirmed = true;
    if (job && name === 'advance_easy_apply' && result?.ok && result.applicationSubmitted === true && result.evidence) {
      job.submitted = true; job.submissionEvidence = result.evidence;
    }
    if (guarded && operationOwner && result?.attempted === false) delete operationOwner.operations[operationKey];
    // Typing occurred, but this explicit response proves the fill stopped at
    // option selection. Keep the stale-state replay guard without treating a
    // known partial fill as a lost response that blocks every later form write.
    if (name === 'fill_easy_apply' && operationOwner && result?.ok === false
      && result.code === 'AUTOCOMPLETE_SELECTION_REQUIRED'
      && result.form?.ok === true && result.form.jobId === args.jobId) {
      operationOwner.operations[operationKey].state = 'partial';
      operationOwner.operations[operationKey].code = result.code;
    }
    if (guarded && operationOwner && result?.ok) {
      operationOwner.operations[operationKey].state = 'confirmed';
      if (name === 'next_page') delete operationOwner.operations[operationKey];
    }
    await save();
  }
  // Observe/save every card first. Only the client-facing response omits Applied.
  return journalApi && ['list_jobs', 'next_page'].includes(name)
    ? journalApi.compactResult(result, args.includeApplied) : result;
}

async function startMcpLoop() {
  if (mcpLoopRunning) return;
  mcpLoopRunning = true;
  try {
    while (true) {
      const { mcpPairingToken: token } = await chrome.storage.local.get('mcpPairingToken');
      if (!/^[a-f0-9]{64}$/.test(token || '')) return;
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const response = await fetch(`${MCP_BRIDGE_URL}/next`, { headers, signal: AbortSignal.timeout(25000) });
      if (!response.ok) return;
      const command = await response.json();
      if (!command) continue;
      // Disconnect/re-pair must invalidate a command that was waiting in a poll.
      const settings = await chrome.storage.local.get('mcpPairingToken');
      let result;
      if (settings.mcpPairingToken !== token) result = { ok: false, code: 'PAIRING_CHANGED' };
      else {
        try { result = await executeMcpCommand(command); }
        catch { result = { ok: false, code: 'RESULT_UNKNOWN', detail: 'Check the target before retrying. Reload LinkedIn if its content script is missing.' }; }
      }
      await fetch(`${MCP_BRIDGE_URL}/result`, { method: 'POST', headers,
        body: JSON.stringify({ id: command.id, result }), signal: AbortSignal.timeout(5000) });
    }
  } catch {
    // No noisy offline polling; the alarm or a settings change reconnects later.
  } finally {
    mcpLoopRunning = false;
  }
}

async function configureMcpBridge() {
  const { mcpPairingToken } = await chrome.storage.local.get('mcpPairingToken');
  if (/^[a-f0-9]{64}$/.test(mcpPairingToken || '')) {
    await chrome.alarms.create('ljtc-mcp-reconnect', { periodInMinutes: 0.5 });
    void startMcpLoop();
  } else await chrome.alarms.clear('ljtc-mcp-reconnect');
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'ljtc-mcp-reconnect') void startMcpLoop();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.mcpPairingToken) void configureMcpBridge();
});
void configureMcpBridge();
