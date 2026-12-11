async function handleAssessmentControl(args) {
  const tab = await chrome.tabs.get(args.tabId);
  if (!tab.url?.startsWith('https://www.linkedin.com/jobs/')) return { ok: false, code: 'NOT_LINKEDIN_JOBS' };
  const saved = await chrome.storage.local.get(['assessmentRun', 'assessmentScores', 'assessmentProfileHash']);
  const previous = saved.assessmentRun;
  const scope = linkedInResultsScope(tab.url);
  if (previous?.runId === args.runId && previous.scope !== scope) return { ok: false, code: 'SEARCH_CHANGED' };
  const { result, ...state } = args;
  state.scope = scope; state.updatedAt = Date.now();
  const scores = saved.assessmentProfileHash === args.profileHash ? saved.assessmentScores || {} : {};
  if (result) scores[result.jobId] = result;
  // Bound storage without storing descriptions or candidate data in the browser.
  const bounded = Object.fromEntries(Object.entries(scores).slice(-3000));
  const reply = await chrome.tabs.sendMessage(tab.id, { type: 'LJTC_ASSESSMENT_STATE', state, scores: bounded }, { frameId: 0 });
  if (!reply?.ok) return { ok: false, code: 'ASSESSMENT_UI_NOT_READY' };
  await chrome.storage.local.set({ assessmentRun: state, assessmentScores: bounded, assessmentProfileHash: args.profileHash });
  return { ok: true };
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'LJTC_ASSESSMENT_REQUEST' || sender.id !== chrome.runtime.id) return false;
  const action = message.action;
  if (!['start', 'stop', 'status', 'reset'].includes(action)) { sendResponse({ ok: false, code: 'INVALID_ACTION' }); return false; }
  (async () => {
    const tabId = sender.tab?.id ?? message.tabId;
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url?.startsWith('https://www.linkedin.com/jobs/')) return { ok: false, code: 'NOT_LINKEDIN_JOBS' };
    const { mcpPairingToken: token } = await chrome.storage.local.get('mcpPairingToken');
    if (!/^[a-f0-9]{64}$/.test(token || '')) return { ok: false, code: 'MCP_NOT_PAIRED' };
    const response = await fetch(`http://127.0.0.1:17373/assessment/${action}`, {
      method: action === 'status' ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(action === 'status' ? {} : { body: JSON.stringify({ tabId }) }), signal: AbortSignal.timeout(5000)
    });
    const value = await response.json();
    if (action === 'reset' && value.ok) {
      await chrome.storage.local.set({ assessmentScores: {}, assessmentRun: { status: 'idle' },
        assessmentProfileHash: null });
    }
    if (action === 'status' && value.state?.tabId !== tabId) return { ok: true, state: { status: 'idle' } };
    return value;
  })().then(sendResponse, () => sendResponse({ ok: false, code: 'BRIDGE_UNAVAILABLE' }));
  return true;
});
