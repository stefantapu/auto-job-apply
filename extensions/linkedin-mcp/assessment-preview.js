const get = id => document.getElementById(id);
const refresh = get('refresh'), save = get('save'), views = get('views');
const message = document.querySelector('[role="status"]');
const editor = document.querySelector('fieldset');
const fields = [get('model'), get('profile'), get('criteria')];
let saved, busy = false;

function dirty() {
  return saved && fields.some(field => field.value !== saved[field.id]);
}

function update() {
  const field = get('profile').hidden ? get('criteria') : get('profile');
  get('restore').disabled = field.value === saved.defaults[field.id];
  get('defaultModel').disabled = get('model').value === saved.defaults.model;
  get('hint').textContent = field.id === 'profile'
    ? 'Изменённый профиль хранится отдельно. Чтобы снова использовать данные из резюме и уточнений, верните исходный текст и сохраните.'
    : 'Профиль и вакансии добавляются автоматически. Сохраните требования к формату ответа и проверкам, иначе оценка может завершиться ошибкой.';
  save.disabled = busy || !dirty();
}

function changed() {
  update();
  message.textContent = dirty() ? 'Есть несохранённые изменения' : 'Изменений нет';
}
function syncModel() {
  get('models').value = get('model').value;
  get('model').hidden = Boolean(get('models').value);
  if (!get('model').hidden) get('models').value = '';
}
editor.addEventListener('input', event => {
  if (event.target === get('models')) {
    get('model').value = event.target.value;
    get('model').hidden = Boolean(event.target.value);
    if (!get('model').hidden) get('model').focus();
  }
  changed();
});
for (const button of views.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    views.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    get('profile').hidden = button.getAttribute('aria-controls') !== 'profile';
    get('criteria').hidden = !get('profile').hidden;
    update();
  });
}

function restore(id) {
  const field = get(id);
  if (field.value !== saved[id] && !confirm('Заменить несохранённые правки в этом поле?')) return;
  field.value = saved.defaults[id];
  if (id === 'model') syncModel();
  changed();
}
get('restore').onclick = () => restore(get('profile').hidden ? 'criteria' : 'profile');
get('defaultModel').onclick = () => restore('model');

const errors = {
  INVALID_SETTINGS: 'Заполните профиль и промпт. Проверьте идентификатор модели.',
  SETTINGS_CHANGED: 'Настройки изменились. Скопируйте свои правки и нажмите «Обновить».',
  ASSESSMENT_BUSY: 'Дождитесь окончания оценки и снова нажмите «Сохранить».',
  PROFILE_UNAVAILABLE: 'Проверьте файлы профиля и настроек в папке profile.',
  SAVE_FAILED: 'Не удалось сохранить настройки. Проверьте права на запись в папку profile.',
  HOST_UNAVAILABLE: 'Нет связи с помощником. Проверьте подключение в расширении.'
};

async function request(write) {
  if (busy || (write && !dirty())) return;
  if (!write && dirty() && !confirm('Загрузить сохранённые настройки и потерять правки?')) return;
  busy = refresh.disabled = save.disabled = editor.disabled = true;
  message.textContent = write ? 'Сохранение…' : 'Загрузка…';
  try {
    const data = await chrome.runtime.sendMessage({
      type: 'LJTC_ASSESSMENT_REQUEST', action: write ? 'settings' : 'preview',
      values: write ? { revision: saved.revision, model: get('model').value.trim(),
        profile: get('profile').value, criteria: get('criteria').value } : undefined
    });
    if (!data.ok || !data.defaults) {
      message.textContent = errors[data.code] || errors.HOST_UNAVAILABLE;
      return;
    }
    saved = data;
    for (const field of fields) field.value = data[field.id];
    if (data.models) get('models').replaceChildren(...data.models.map(m => new Option(m.name, m.id)), new Option('Другая…', ''));
    syncModel();
    editor.hidden = views.hidden = false;
    message.textContent = write ? 'Сохранено. Изменения вступят в силу при следующей оценке.'
      : data.running ? 'Идёт оценка. Сохранение доступно после её завершения.' : 'Настройки следующей оценки';
  } catch {
    message.textContent = errors.HOST_UNAVAILABLE;
  } finally {
    busy = refresh.disabled = editor.disabled = false;
    if (saved) update();
  }
}
window.addEventListener('beforeunload', event => {
  if (dirty()) { event.preventDefault(); event.returnValue = true; }
});
refresh.onclick = () => request(false);
save.onclick = () => request(true);
request(false);
