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
  const { action } = message;
  (async () => {
    const popup = sender.url === chrome.runtime.getURL('popup.html');
    const preview = sender.url === chrome.runtime.getURL('assessment-preview.html');
    if ((popup && ['account', 'login', 'logout', 'select', 'cancelLogin'].includes(action))
      || (preview && ['preview', 'settings'].includes(action))) return manualAssessment.settings(message);
    const linkedin = sender.frameId === 0 && sender.url?.startsWith('https://www.linkedin.com/jobs/');
    if (!(popup && ['status', 'stop', 'reset'].includes(action))
      && !(linkedin && ['status', 'start', 'stop'].includes(action))) return { ok: false, code: 'INVALID_ACTION' };
    const tabId = linkedin ? sender.tab.id : message.tabId;
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url?.startsWith('https://www.linkedin.com/jobs/')) return { ok: false, code: 'NOT_LINKEDIN_JOBS' };
    const value = await manualAssessment.page(action, tab);
    if (action === 'reset' && value.ok) {
      await chrome.storage.local.set({ assessmentScores: {}, assessmentRun: { status: 'idle' },
        assessmentProfileHash: null });
    }
    return value;
  })().then(sendResponse, () => sendResponse({ ok: false, code: 'HOST_UNAVAILABLE' }));
  return true;
});
