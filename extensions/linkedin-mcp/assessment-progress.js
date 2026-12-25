(function(root) {
  function format(state, now = Date.now()) {
    const model = state.model ? ` · ${state.model} / ${state.reasoning}` : '';
    const seconds = Math.max(0, Math.floor((now - (state.stageStartedAt || now)) / 1000));
    if (state.status === 'idle') return 'Нажмите «Оценить страницу» в списке вакансий LinkedIn.';
    if (state.status === 'stopping') return 'Останавливаем…';
    if (state.status === 'running') {
      if (state.stage === 'evaluating') return `Оцениваем ${state.batchSize} вакансий · Пакет ${state.batch}/${state.batchCount} · ${seconds} с${model}`;
      if (state.stage === 'publishing') return `Показываем оценки: ${state.processed}/${state.total}${model}`;
      return `Собрано ${state.collected || 0}/${state.total ?? '…'}${state.currentJob ? ` · ${state.currentJob}` : ''} · ${seconds} с${model}`;
    }
    const label = { completed: 'Завершено', stopped: 'Остановлено', failed: 'Ошибка' }[state.status] || state.status;
    const usage = state.usage ? ` · Токены: вход ${state.usage.input_tokens}, кеш ${state.usage.cached_input_tokens}, выход ${state.usage.output_tokens}${state.usageComplete === false ? ' (неполные данные)' : ''}`
      : state.modelRequests ? ' · Расход токенов не получен' : '';
    return `${label}: оценено ${state.processed || 0}/${state.total || 0} · Из кеша ${state.cached || 0}${state.errors ? ` · Ошибок ${state.errors}` : ''}${state.error ? ` · ${state.error}` : ''}${model}${usage}`;
  }
  if (typeof module !== 'undefined') module.exports = { format };
  else root.LjtcAssessmentProgress = { format };
})(globalThis);
