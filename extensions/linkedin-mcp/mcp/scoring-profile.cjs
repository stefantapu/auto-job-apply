// Derive the scoring-only view each run, so the maintained profile stays authoritative.
function scoringProfile(source) {
  const sections = source.split(/^## /m), selected = [];
  for (const section of sections) {
    const [heading, ...lines] = section.split('\n');
    const bullets = lines.join('\n').split(/(?=^- )/m).filter(line => line.startsWith('- ')).map(line => line.split(/\n\s*\n/)[0].trim());
    if (/^Факты из CV|^Фильтры, прямо/.test(heading)) {
      selected.push(...bullets.filter(line => !/^- (Имя:|Телефон:|Почта CV:|LinkedIn:|GitHub:|Проект:|Зарплата:)/.test(line)));
    } else if (/^Актуальное дополнение/.test(heading)) {
      selected.push(...bullets.filter(line => /^- (Фактическое проживание|Германия:|PDF диплома|Опыт React|Обычные графики|География:)/.test(line)));
    } else if (/^Уточнения пользователя/.test(heading)) {
      selected.push(...bullets.filter(line => /^- (Только EU passport|Русский)/.test(line)));
    }
  }
  // Test/custom profiles without the maintained headings remain usable, never silently blank.
  return selected.length ? selected.join('\n').replace(/\*\*/g, '') : source;
}
module.exports = { scoringProfile };
