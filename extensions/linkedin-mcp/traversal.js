// DOM-only LinkedIn traversal. Fail closed when the layout cannot prove identity.
(function (root) {
  const pendingDescriptions = new Map();
  const LIST = '.jobs-search-results-list, .scaffold-layout__list, [data-testid="job-search-results-list"], [componentkey="SearchResultsMainContent"]';
  const CARD = '[data-occludable-job-id], [data-job-id], [componentkey^="job-card-component-ref-"]';
  const PANEL = '.jobs-search__job-details--wrapper, .jobs-details, [data-testid="job-details"], [data-sdui-screen="com.linkedin.sdui.flagshipnav.jobs.SemanticJobDetails"]';
  const DESCRIPTION = '#job-details, .jobs-description__content, [data-testid="expandable-text-box"]';
  const text = (node) => (node?.innerText || node?.textContent || '').trim();
  const idOf = (node) => node?.getAttribute('data-occludable-job-id') || node?.getAttribute('data-job-id')
    || node?.getAttribute('componentkey')?.match(/^job-card-component-ref-(\d+)$/)?.[1];
  const linkId = (node) => node?.getAttribute('href')?.match(/\/jobs\/view\/(\d+)(?:\/|\?|$)/)?.[1];
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  function descriptionText(node) {
    if (!node?.cloneNode) return text(node);
    const clone = node.cloneNode(true);
    clone.querySelectorAll('button, script, style, .ljtc-copy-button, [data-testid="expandable-text-button"]').forEach((item) => item.remove());
    return (clone.textContent || '').trim();
  }
  function cardApplied(node) {
    // LinkedIn renders footer statuses as p, span or li depending on the layout.
    // Match complete labels so titles such as "Applied Materials" stay unknown.
    const isStatus = value => /^(?:Applied(?:\s+on\b.*)?|Application submitted|Solicitud enviada|Candidatura enviada|Bewerbung gesendet|Beworben|Candidature envoyée)[.!]?(?:\s*[·•].*)?$/i
      .test(value.replace(/\s+/g, ' ').trim());
    return [...node.querySelectorAll('p, span, li, time, .job-card-container__footer-item')].some(item => isStatus(text(item)))
      || text(node).split(/\r?\n/).some(isStatus) ? true : 'unknown';
  }
  function cards(doc) {
    const list = doc.querySelector(LIST);
    if (!list) return [];
    const seen = new Set();
    return [...list.querySelectorAll(CARD)].flatMap((node, index) => {
      const jobId = idOf(node);
      if (!/^\d+$/.test(jobId || '') || seen.has(jobId)) return [];
      seen.add(jobId);
      const paragraphs = [...node.querySelectorAll('p')];
      const title = node.querySelector('a[href*="/jobs/view/"]') || paragraphs[0];
      const dismiss = node.querySelector('button[aria-label*="ismiss"], button[aria-label*="Hide"]');
      const position = Number(node.getAttribute('aria-posinset')) || null;
      return [{ jobId, title: (text(title?.querySelector?.('[aria-hidden="true"]')) || text(title)).replace(/^Selected,\s*/, ''), company: text(node.querySelector('.job-card-container__primary-description, .artdeco-entity-lockup__subtitle') || paragraphs[1]),
        location: text(node.querySelector('.job-card-container__metadata-item, .artdeco-entity-lockup__caption') || paragraphs[2]),
        selected: node.matches('.jobs-search-results__list-item--active, .job-card-container--clickable[aria-current="true"]') || node.getAttribute('aria-selected') === 'true' || /^Selected,/.test(text(title)) ? true : 'unknown',
        applied: cardApplied(node),
        dismissed: dismiss ? (/job is dismissed,\s*undo/i.test(dismiss.getAttribute('aria-label') || '') ? true : false) : 'unknown',
        position, mountedIndex: index + 1, setSize: Number(node.getAttribute('aria-setsize')) || null }];
    });
  }
  function pagination(doc) {
    const next = doc.querySelector('button[aria-label="View next page"], button[aria-label="Next"], .artdeco-pagination__button--next, [data-testid="pagination-controls-next-button-visible"]');
    const active = doc.querySelector('.artdeco-pagination__indicator--number.active, [aria-current="page"], [data-testid^="pagination-indicator-"][aria-current="true"]');
    return { next, nextPageAvailable: doc.querySelector('[data-testid="pagination-controls-next-button-hidden"]') ? false : next ? !next.disabled && next.getAttribute('aria-disabled') !== 'true' : 'unknown', page: text(active) || null };
  }
  function scrollRoot(list) {
    return list.querySelector('.jobs-search-results-list__list')?.parentElement || list;
  }
  async function scanResults(doc, expiresAt, visit, isCurrent = () => true) {
    const list = doc.querySelector(LIST);
    if (!list) return false;
    const scroll = scrollRoot(list);
    const canVisit = () => list.isConnected !== false && isCurrent();
    scroll.scrollTop = 0;
    for (let step = 0; step < 60 && Date.now() < expiresAt - 500; step++) {
      await wait(150);
      if (!canVisit()) return false;
      await visit(list);
      if (!canVisit()) return false;
      if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2) {
        await wait(300);
        if (!canVisit()) return false;
        await visit(list);
        if (!canVisit()) return false;
        if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2) return true;
      }
      scroll.scrollTop += Math.max(100, scroll.clientHeight * 0.7);
    }
    return false;
  }
  async function listJobs(doc, expiresAt) {
    if (!doc.querySelector(LIST)) return { ok: false, code: 'RESULTS_LIST_NOT_FOUND' };
    const collected = new Map();
    const bottom = await scanResults(doc, expiresAt, () => {
      cards(doc).forEach((card) => collected.set(card.jobId, card));
    });
    const jobs = [...collected.values()];
    const positioned = jobs.length > 0 && jobs.every((job) => job.position !== null);
    if (positioned) jobs.sort((a, b) => a.position - b.position);
    jobs.forEach((job, index) => { job.encounterOrder = index + 1; });
    const size = jobs[0]?.setSize;
    const complete = bottom && positioned && size > 0 && jobs.length === size
      && jobs.every((job, index) => job.position === index + 1 && job.setSize === size);
    const page = pagination(doc);
    return { ok: true, jobs, page: page.page, nextPageAvailable: page.nextPageAvailable,
      complete, scope: 'current_page', orderVerified: positioned,
      limitation: complete ? null : 'DOM scan only; missing positions, virtualization or delayed cards may leave gaps. Not the entire search.', reachedBottom: bottom };
  }
  function panelSnapshot(doc, allowLoading = false) {
    const panel = doc.querySelector(PANEL);
    if (!panel || (!allowLoading && panel.querySelector('[aria-busy="true"], .jobs-details__loading'))) return null;
    const heading = panel.querySelector('h1 a[href*="/jobs/view/"], .job-details-jobs-unified-top-card__job-title a[href*="/jobs/view/"], a[href*="/jobs/view/"]');
    const jobId = linkId(heading);
    const description = panel.querySelector(DESCRIPTION);
    const collapsed = panel.querySelector('button[aria-expanded="false"][aria-controls*="description"], [data-testid="expandable-text-button"][aria-expanded="false"]');
    if (!jobId || !descriptionText(description) || (!allowLoading && collapsed)) return null;
    return { jobId, description: descriptionText(description), node: description, panel,
      title: text(heading), company: text(panel.querySelector('.job-details-jobs-unified-top-card__company-name, a[href*="/company/"]')),
      location: text(panel.querySelector('.job-details-jobs-unified-top-card__tertiary-description-container')) || [...panel.querySelectorAll('p')].map(text).find(t => /[\u00b7\u2022]/.test(t) && !/followers|employees/i.test(t)) || '',
      applied: nativeApplied(panel) };
  }
  function nativeApplied(panel) {
    return appliedStatus(panel) ? true : 'unknown';
  }
  function appliedStatus(panel) {
    const candidates = [...panel.querySelectorAll('[componentkey*="ApplicationStatus"], .jobs-s-apply__applied, .jobs-details-top-card__apply-error, button')];
    // SDUI does not always give its native status block a stable component key.
    // Limit prose matching to the small block headed Application status.
    for (const heading of panel.querySelectorAll('h2')) {
      if (!/^Application status$/i.test(text(heading))) continue;
      const block = heading.parentElement?.parentElement;
      if (!block || block === panel || block.querySelector(DESCRIPTION)) continue;
      candidates.push(...block.querySelectorAll('p, span'));
    }
    return candidates.find(node => /^(?:Applied(?:\s+on\b.*)?|Application submitted)[.!]?$/i.test(text(node))) || null;
  }
  async function openJob(doc, jobId, expiresAt) {
    const before = panelSnapshot(doc, true);
    const baseline = doc.querySelector(PANEL)?.querySelector(DESCRIPTION);
    const baselineText = descriptionText(baseline);
    const previousPending = pendingDescriptions.get(jobId);
    let card = [...(doc.querySelector(LIST)?.querySelectorAll(CARD) || [])].find((node) => idOf(node) === jobId);
    if (!card) {
      await listJobs(doc, Math.min(expiresAt, Date.now() + 12000));
      const list = doc.querySelector(LIST);
      if (list) {
        scrollRoot(list).scrollTop = 0;
        for (let step = 0; step < 60 && Date.now() < expiresAt - 3000; step++) {
          await wait(120);
          card = [...list.querySelectorAll(CARD)].find((node) => idOf(node) === jobId);
          if (card) break;
          scrollRoot(list).scrollTop += Math.max(100, scrollRoot(list).clientHeight * 0.7);
        }
      }
    }
    const link = card?.querySelector('a[href*="/jobs/view/"]') || (card?.getAttribute('role') === 'button' ? card : null);
    if (!link || (link !== card && linkId(link) !== jobId)) return { ok: false, code: 'JOB_CARD_NOT_FOUND', jobId };
    pendingDescriptions.set(jobId, previousPending ?? baselineText);
    link.click();
    let descriptionWasAbsent = !doc.querySelector(PANEL)?.querySelector(DESCRIPTION);
    let stable = '', count = 0;
    while (Date.now() < expiresAt - 200) {
      await wait(150);
      const panel = doc.querySelector(PANEL);
      if (!descriptionWasAbsent && !panel?.querySelector(DESCRIPTION)) descriptionWasAbsent = true;
      panel?.querySelector('button[aria-expanded="false"][aria-controls*="description"], [data-testid="expandable-text-button"][aria-expanded="false"]')?.click();
      const current = panelSnapshot(doc);
      // A changed title/URL alone is insufficient: the previous description may still be mounted.
      // If we observed the old body clear, a newly populated node can legitimately have identical text.
      const bodyReloaded = descriptionWasAbsent && current && current.node !== baseline;
      const fresh = bodyReloaded || (previousPending !== undefined
        ? current && current.description !== previousPending
        : (before?.jobId === jobId) || !baseline || (current && current.description !== baselineText));
      if (!current || current.jobId !== jobId || !fresh) { count = 0; continue; }
      const urlId = doc.location && (new URLSearchParams(doc.location.search).get('currentJobId')
        || doc.location.pathname.match(/\/jobs\/view\/(\d+)/)?.[1]);
      if (urlId && urlId !== jobId) { count = 0; continue; }
      const signature = JSON.stringify([current.jobId, current.description, current.title]);
      count = signature === stable ? count + 1 : 0; stable = signature;
      if (count < 3) continue;
      pendingDescriptions.delete(jobId);
      const observed = cards(doc).find((item) => item.jobId === jobId);
      return { ok: true, jobId, url: `https://www.linkedin.com/jobs/view/${jobId}/`, title: current.title,
        company: current.company, location: current.location, description: current.description,
        text: [current.company, current.title, current.location, current.description].filter(Boolean).join('\n\n'),
        descriptionComplete: true, applied: observed?.applied === true ? true : current.applied, dismissed: observed?.dismissed ?? 'unknown' };
    }
    return { ok: false, code: 'JOB_PANEL_NOT_CONFIRMED', jobId, detail: 'ID, fresh complete description or loading state could not be confirmed.' };
  }
  async function readJob(doc, jobId, expiresAt) {
    let last = '', stable = 0;
    while (Date.now() < expiresAt - 200) {
      await wait(150);
      const current = panelSnapshot(doc);
      if (!current || current.jobId !== jobId || pendingDescriptions.get(jobId) === current.description) {
        stable = 0; continue;
      }
      const signature = JSON.stringify([current.jobId, current.description]);
      stable = signature === last ? stable + 1 : 0; last = signature;
      if (stable < 3) continue;
      const observed = cards(doc).find((item) => item.jobId === jobId);
      return { ok: true, jobId, url: `https://www.linkedin.com/jobs/view/${jobId}/`, title: current.title,
        company: current.company, location: current.location, description: current.description,
        text: [current.company, current.title, current.location, current.description].filter(Boolean).join('\n\n'),
        descriptionComplete: true, applied: observed?.applied === true ? true : current.applied, dismissed: observed?.dismissed ?? 'unknown' };
    }
    return { ok: false, code: 'JOB_PANEL_NOT_CONFIRMED', jobId };
  }
  async function nextPage(doc, expiresAt) {
    const page = pagination(doc);
    if (page.nextPageAvailable === false) return { ok: true, status: 'end_of_results' };
    if (!page.next) return { ok: false, code: 'PAGINATION_UNKNOWN' };
    const before = await listJobs(doc, Math.min(expiresAt - 2000, Date.now() + 12000));
    const oldIds = new Set((before.jobs || []).map((job) => job.jobId));
    if (!oldIds.size || Date.now() >= expiresAt - 2000) return { ok: false, code: 'PAGINATION_UNKNOWN' };
    page.next.click(); // Exactly once; never retry an uncertain navigation.
    let last = '', stable = 0;
    while (Date.now() < expiresAt - 1500) {
      await wait(200);
      const jobs = cards(doc);
      const ids = jobs.map((job) => job.jobId).join(',');
      const after = pagination(doc);
      if (!ids || jobs.every((job) => oldIds.has(job.jobId)) || (page.page && after.page === page.page)) continue;
      stable = ids === last ? stable + 1 : 0; last = ids;
      if (stable >= 3) return { ...await listJobs(doc, expiresAt), status: 'page_changed' };
    }
    return { ok: false, code: 'RESULT_UNKNOWN', detail: 'Page transition unconfirmed. Inspect/list before another next_page.' };
  }
  const api = { hasResultsList: doc => Boolean(doc.querySelector(LIST)), appliedStatus, scanResults,
    cards, pagination, panelSnapshot, listJobs, openJob, readJob, nextPage };
  if (typeof module !== 'undefined') module.exports = api;
  else root.LjtcTraversal = api;
})(globalThis);
