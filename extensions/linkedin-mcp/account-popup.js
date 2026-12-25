(() => {
  const get = id => document.getElementById(id);
  const accounts = get('accounts'), login = get('login'), logout = get('logout'), cancel = get('cancelLogin');
  const status = get('accountStatus');
  const errors = {
    HOST_UNAVAILABLE: 'Помощник недоступен. Проверьте установку для расширения ' + chrome.runtime.id + '.',
    HOST_BUSY: 'Помощник занят в другом профиле браузера. Повторите через несколько секунд.',
    STORE_FAILED: 'Не удалось открыть хранилище Windows.',
    AUTH_FAILED: 'Не удалось войти. Проверьте подключение и повторите вход.',
    INVALID_IDENTITY: 'Не удалось подтвердить аккаунт ChatGPT.',
    LOGIN_CANCELLED: 'Вход отменён.',
    LOGIN_DENIED: 'Доступ не предоставлен. Повторите вход и разрешите использование тарифа.',
    ASSESSMENT_BUSY: 'Дождитесь окончания оценки.'
  };
  let timer;
  async function update(action = 'account', index = null) {
    clearTimeout(timer);
    accounts.disabled = login.disabled = logout.disabled = cancel.disabled = true;
    if (action === 'login') status.textContent = 'Завершите вход в открывшейся вкладке…';
    try {
      const result = await chrome.runtime.sendMessage({ type: 'LJTC_ASSESSMENT_REQUEST', action, index });
      if (!result?.ok) throw Error(result?.code || 'HOST_UNAVAILABLE');
      if (action === 'cancelLogin') return update();
      const account = result.accounts[result.active];
      const ready = !!account?.sharing;
      login.textContent = 'Войти через ChatGPT';
      get('chatAccount').dataset.connected = String(ready);
      accounts.replaceChildren(...result.accounts.map((a, i) => new Option(a.label, String(i))), new Option('Другой аккаунт…', ''));
      accounts.value = result.active === null ? '' : String(result.active);
      accounts.hidden = !result.accounts.length || result.pending;
      accounts.disabled = !!result.running;
      login.hidden = ready || result.pending;
      login.disabled = logout.disabled = !!result.running;
      logout.hidden = !account?.signedIn || result.pending;
      cancel.hidden = !result.pending;
      cancel.disabled = false;
      status.textContent = result.pending ? 'Завершите вход во вкладке ChatGPT.'
        : result.revoked === false ? 'Вы вышли на этом устройстве. Проверьте отключение в настройках ChatGPT.'
        : result.loginError ? errors[result.loginError] || errors.AUTH_FAILED
        : ready ? 'Подключено · Оценка использует тариф ChatGPT.'
        : account?.signedIn ? 'Войдите снова и разрешите использование тарифа.'
        : 'Оценка использует лимиты ChatGPT. В OpenAI отправятся профиль, критерии и вакансии.';
      if (result.pending || result.running) timer = setTimeout(() => update(), 2000);
      if (ready && !(await chrome.storage.local.get('chatWelcome')).chatWelcome) {
        get('welcome').showModal();
        await chrome.storage.local.set({ chatWelcome: true });
      }
    } catch (error) {
      status.textContent = errors[error.message] || errors.AUTH_FAILED;
      login.hidden = false;
      login.disabled = accounts.disabled = logout.disabled = false;
      login.textContent = 'Повторить подключение';
    }
  }
  login.onclick = () => update('login', accounts.value === '' ? null : Number(accounts.value));
  logout.onclick = () => update('logout');
  cancel.onclick = () => update('cancelLogin');
  accounts.onchange = () => accounts.value === '' ? update('login') : update('select', Number(accounts.value));
  void update();
})();
