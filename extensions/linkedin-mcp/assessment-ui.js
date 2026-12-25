(function(root) {
  const defaults = { enabled: false, minimum: 70, showUnknown: true };
  function isHidden(result, settings, running = false) {
    if (running || !settings.enabled) return false;
    if (!result || result.error || !Number.isInteger(result.score)) return !settings.showUnknown;
    return result.score < settings.minimum;
  }
  const api = { isHidden };
  if (typeof module !== 'undefined') { module.exports = api; return; }
  let settings = { ...defaults }, scores = {}, state = { status: 'idle' }, reachableAt = Date.now();
  let timer, rejectedRun = null, starting = false, startError = '';
  let savingFilter = false, filterError = '';
  const running = () => ['running', 'stopping'].includes(state.status);
  const request = action => chrome.runtime.sendMessage({ type: 'LJTC_ASSESSMENT_REQUEST', action });
  function startErrorMessage(code) {
    return {
      ASSESSMENT_BUSY: 'Уже идёт оценка. Дождитесь её завершения.',
      HOST_UNAVAILABLE: 'Проверьте подключение помощника в расширении.',
      HOST_BUSY: 'Помощник занят. Повторите через несколько секунд.',
      LOGIN_REQUIRED: 'Войдите через ChatGPT в расширении.',
      PLAN_REQUIRED: 'Разрешите использование тарифа ChatGPT в расширении.',
      PLAN_LIMIT: 'Лимит ChatGPT исчерпан. Проверьте лимиты в расширении.',
      PROFILE_UNAVAILABLE: 'Проверьте профиль и критерии в расширении.',
      MODEL_UNAVAILABLE: 'Выберите доступную модель в «Профиль и критерии оценки».',
      NETWORK_ERROR: 'Нет связи с OpenAI. Проверьте подключение.',
      NOT_LINKEDIN_JOBS: 'Откройте результаты поиска вакансий LinkedIn.'
    }[code] || 'Не удалось запустить оценку. Обновите страницу LinkedIn.';
  }

  async function start() {
    if (starting || running() || !LjtcTraversal.hasResultsList(document)) return;
    const previous = state;
    starting = true;
    startError = '';
    render();
    try {
      const response = await request('start');
      if (response?.ok) {
        if (state === previous) state = response.state;
        reachableAt = Date.now();
      } else {
        startError = startErrorMessage(response?.code);
      }
    } catch {
      startError = startErrorMessage();
    } finally {
      starting = false;
      render();
    }
  }

  async function toggleFilter() {
    if (savingFilter || running() || !LjtcTraversal.hasResultsList(document)) return;
    savingFilter = true;
    filterError = '';
    try {
      const { assessmentFilter } = await chrome.storage.local.get('assessmentFilter');
      const next = { ...defaults, ...assessmentFilter };
      next.enabled = !next.enabled;
      await chrome.storage.local.set({ assessmentFilter: next });
    } catch {
      filterError = 'Не удалось сохранить фильтр.';
    } finally {
      savingFilter = false;
      render();
    }
  }

  function render() {
    if (!document.documentElement) return;
    const locked = running();
    const button = document.querySelector('[data-ljtc-action="ljtc-assess-page"]');
    if (button) {
      const available = LjtcTraversal.hasResultsList(document);
      button.hidden = !available;
      button.disabled = starting || locked;
      const status = document.querySelector('.ljtc-panel-assessment-status');
      const label = !available || locked || starting ? '' : filterError || startError
        || (state.status === 'failed' ? startErrorMessage(state.error) : '');
      if (status && status.textContent !== label) status.textContent = label;
    }
    const filter = document.querySelector('[data-ljtc-action="ljtc-toggle-score-filter"]');
    if (filter) {
      filter.hidden = button?.hidden ?? !LjtcTraversal.hasResultsList(document);
      if (filter.disabled !== locked) filter.disabled = locked;
      const checked = String(settings.enabled);
      if (filter.getAttribute('aria-checked') !== checked) filter.setAttribute('aria-checked', checked);
      filter.title = settings.enabled ? 'Отключить фильтр по оценке' : 'Скрывать вакансии ниже порога';
    }
    let overlay = document.getElementById('ljtc-assessment-overlay');
    if (locked && !overlay) {
      overlay = document.createElement('div'); overlay.id = 'ljtc-assessment-overlay';
      overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', 'Оценка вакансий');
      const panel = document.createElement('section');
      const text = document.createElement('p'); text.id = 'ljtc-assessment-progress'; text.setAttribute('role', 'status');
      const stop = document.createElement('button'); stop.type = 'button'; stop.textContent = 'Остановить';
      stop.addEventListener('click', async () => {
        stop.disabled = true;
        try {
          const response = await request('stop');
          if (response?.ok) state = response.state;
          else { text.textContent = 'Связь потеряна. Проверяем остановку…'; stop.disabled = false; }
        } catch { stop.disabled = false; }
        render();
      });
      panel.append(text, stop); overlay.append(panel); document.documentElement.append(overlay); stop.focus();
      overlay.addEventListener('keydown', event => {
        if (event.key === 'Tab') { event.preventDefault(); stop.focus(); }
        if (event.key === 'Escape' && !stop.disabled) { event.preventDefault(); stop.click(); }
      });
    }
    if (!locked && overlay) {
      const returnFocus = overlay.contains(document.activeElement);
      overlay.remove();
      if (returnFocus && button && !button.hidden && !button.disabled) button.focus();
    }
    if (locked) {
      const text = document.getElementById('ljtc-assessment-progress');
      const label = LjtcAssessmentProgress.format(state);
      if (text && text.textContent !== label) text.textContent = label;
    }
    document.documentElement.classList.toggle('ljtc-assessment-running', locked);
    const cards = document.querySelectorAll('[componentkey^="job-card-component-ref-"][role="button"], li[data-occludable-job-id], li[data-job-id], .job-card-container[data-job-id]');
    const seen = new Set();
    for (const node of cards) {
      const id = node.getAttribute('data-occludable-job-id') || node.getAttribute('data-job-id')
        || node.getAttribute('componentkey')?.replace('job-card-component-ref-', '');
      if (!/^\d+$/.test(id || '') || seen.has(id)) continue;
      seen.add(id);
      const result = scores[id];
      node.classList.toggle('ljtc-score-hidden', isHidden(result, settings, locked));
      let badge = node.querySelector('.ljtc-score-badge');
      if (!result) { badge?.remove(); continue; }
      if (!badge) { badge = document.createElement('span'); badge.className = 'ljtc-score-badge'; node.append(badge); }
      const label = result.error ? 'Не удалось оценить' : `${result.score}% · ${{ suitable: 'Подходит', uncertain: 'Спорно', unsuitable: 'Пропустить' }[result.verdict] || 'Спорно'}`;
      if (badge.textContent !== label) badge.textContent = label;
      const title = result.error || [result.reason, result.coreRequirement ? `Основное требование: ${result.coreRequirement}` : '', ...(result.blockers || [])].filter(Boolean).join('\n');
      if (badge.title !== title) badge.title = title;
      badge.dataset.verdict = result.error ? 'error' : result.verdict;
    }
  }
  function schedule() { if (!timer) timer = setTimeout(() => { timer = null; render(); }, 80); }
  api.render = render;
  api.start = start;
  api.toggleFilter = toggleFilter;
  api.isUnsuitable = jobId => !scores[jobId]?.error && scores[jobId]?.verdict === 'unsuitable';
  api.permit = message => !running() ? !message.assessmentRunId
    : state.status === 'running' && message.assessmentRunId === state.runId;
  root.LjtcAssessmentUI = api;
  // Synthetic MCP clicks remain available; only real user input is intercepted.
  for (const name of ['click', 'dblclick', 'pointerdown', 'mousedown', 'touchstart', 'wheel', 'keydown', 'submit']) {
    document.addEventListener(name, event => {
      if (running() && event.isTrusted && !event.target.closest?.('#ljtc-assessment-overlay')) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, { capture: true, passive: false });
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== 'LJTC_ASSESSMENT_STATE' || sender.id !== chrome.runtime.id) return false;
    if (message.state.runId === rejectedRun) { reply({ ok: false, code: 'ASSESSMENT_LEASE_EXPIRED' }); return false; }
    state = message.state; scores = message.scores || scores; reachableAt = Date.now();
    render(); reply({ ok: true }); return false;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.assessmentFilter) settings = { ...defaults, ...changes.assessmentFilter.newValue };
    if (changes.assessmentScores) scores = changes.assessmentScores.newValue || {};
    schedule();
  });
  chrome.storage.local.get(['assessmentFilter', 'assessmentScores']).then(saved => {
    settings = { ...defaults, ...saved.assessmentFilter }; scores = saved.assessmentScores || {}; render();
  });
  new MutationObserver(schedule).observe(document, { childList: true, subtree: true });
  async function poll() {
    if (starting) return;
    const previous = state;
    try {
      const response = await request('status');
      if (starting || state !== previous) return;
      if (response?.ok) {
        reachableAt = Date.now();
        if (response.state.runId !== rejectedRun) state = response.state;
      } else if (running() && Date.now() - reachableAt > 65000) {
        rejectedRun = state.runId; state = { status: 'failed' };
      }
    } catch {
      if (starting || state !== previous) return;
      if (running() && Date.now() - reachableAt > 65000) {
        rejectedRun = state.runId; state = { status: 'failed' };
      }
    }
    render();
  }
  setInterval(poll, 5000); void poll();
})(globalThis);
