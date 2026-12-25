const assessmentStatus = document.querySelector('#assessmentStatus');
const stopAssessment = document.querySelector('#stopAssessment');
const resetScores = document.querySelector('#resetScores');
const minimumScore = document.querySelector('#minimumScore');
const showUnknown = document.querySelector('#showUnknown');
let assessmentTabId;
document.querySelector('#assessmentPreview').addEventListener('click', () => {
  chrome.windows.create({ url: chrome.runtime.getURL('assessment-preview.html'), type: 'popup', width: 820, height: 740 });
});
async function assessmentRequest(action) {
  if (!Number.isInteger(assessmentTabId)) throw new Error('Откройте список вакансий LinkedIn.');
  const response = await chrome.runtime.sendMessage({ type: 'LJTC_ASSESSMENT_REQUEST', action, tabId: assessmentTabId });
  if (!response?.ok) throw new Error(response?.code || 'HOST_UNAVAILABLE');
  return response.state;
}
function renderAssessment(state) {
  const busy = ['running', 'stopping'].includes(state.status);
  stopAssessment.hidden = !busy;
  stopAssessment.disabled = !busy || state.status === 'stopping';
  resetScores.disabled = busy;
  document.querySelector('#refreshButton').disabled = busy;
  document.querySelector('#disconnectMcp').disabled = busy;
  assessmentStatus.textContent = LjtcAssessmentProgress.format(state) + (state.scanComplete === false ? ' · Полнота списка не подтверждена.' : '');
}
async function updateAssessment() {
  try { renderAssessment(await assessmentRequest('status')); }
  catch (error) {
    assessmentStatus.textContent = error.message === 'NOT_LINKEDIN_JOBS'
      ? 'Откройте список вакансий LinkedIn для оценки.' : error.message;
    // A disconnect is not proof the in-flight scan has stopped.
  }
}
stopAssessment.addEventListener('click', async () => {
  stopAssessment.disabled = true;
  try { renderAssessment(await assessmentRequest('stop')); }
  catch (error) { assessmentStatus.textContent = error.message; stopAssessment.disabled = false; }
});
resetScores.addEventListener('click', async () => {
  resetScores.disabled = true;
  try {
    renderAssessment(await assessmentRequest('reset'));
    assessmentStatus.textContent = 'Все оценки сброшены. Следующая оценка выполняется заново.';
  } catch (error) { assessmentStatus.textContent = error.message; resetScores.disabled = false; }
});
async function saveFilter() {
  const minimum = Number(minimumScore.value);
  if (!Number.isInteger(minimum) || minimum < 0 || minimum > 100) {
    minimumScore.setCustomValidity('Введите целое число от 0 до 100.'); minimumScore.reportValidity(); return;
  }
  minimumScore.setCustomValidity('');
  try {
    const { assessmentFilter } = await chrome.storage.local.get('assessmentFilter');
    await chrome.storage.local.set({ assessmentFilter: { ...assessmentFilter, minimum, showUnknown: showUnknown.checked } });
  } catch { assessmentStatus.textContent = 'Не удалось сохранить фильтр.'; }
}
for (const input of [minimumScore, showUnknown]) input.addEventListener('change', saveFilter);
(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    assessmentTabId = tab?.id;
    const { assessmentFilter: filter = {} } = await chrome.storage.local.get('assessmentFilter');
    minimumScore.value = filter.minimum ?? 70; showUnknown.checked = filter.showUnknown !== false;
    await updateAssessment();
    setInterval(updateAssessment, 2000);
  } catch { assessmentStatus.textContent = 'Не удалось загрузить настройки.'; }
})();
