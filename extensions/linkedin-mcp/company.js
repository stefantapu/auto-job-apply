// Executed in an isolated world on a company page opened by the worker.
function readCompanyPage() {
  const main = document.querySelector('main');
  if (!main || !document.querySelector('h1')) return { ok: false, code: 'COMPANY_NOT_READY' };
  if (/\/checkpoint\/|\/login|\/authwall/.test(location.pathname)) return { ok: false, code: 'LINKEDIN_LOGIN_REQUIRED' };
  const clone = main.cloneNode(true);
  clone.querySelectorAll('script, style, nav, button, input, textarea, [contenteditable="true"], .ljtc-copy-button').forEach(node => node.remove());
  const text = (main.innerText || clone.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return { ok: false, code: 'COMPANY_NOT_READY' };
  const references = [...main.querySelectorAll('a[href]')].map(node => ({ text: (node.innerText || node.textContent || '').trim().slice(0, 180), url: node.href }))
    .filter(item => item.text && /^https?:\/\//.test(item.url))
    .filter((item, index, all) => all.findIndex(other => other.url === item.url) === index).slice(0, 30);
  return { ok: true, url: location.href, name: document.querySelector('h1').innerText?.trim() || '',
    text: text.slice(0, 12000), truncated: text.length > 12000, references };
}

async function readLinkedInCompany(url, includePosts, expiresAt) {
  const parsed = new URL(url);
  if (parsed.origin !== 'https://www.linkedin.com' || !/^\/company\/[a-zA-Z0-9%_-]+\/?$/.test(parsed.pathname)) return { ok: false, code: 'INVALID_COMPANY_URL' };
  const base = `https://www.linkedin.com${parsed.pathname.replace(/\/$/, '')}`;
  let tab;
  try {
    tab = await chrome.tabs.create({ url: `${base}/about/`, active: false });
    const sections = {};
    for (const section of includePosts ? ['about', 'posts'] : ['about']) {
      if (section === 'posts') await chrome.tabs.update(tab.id, { url: `${base}/posts/` });
      let result;
      let stable = '';
      let repeats = 0;
      const deadline = Math.min(expiresAt - 1500, Date.now() + 18000);
      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 350));
        const current = await chrome.tabs.get(tab.id);
        const actual = new URL(current.url || 'about:blank');
        if (actual.origin !== parsed.origin || !actual.pathname.startsWith(`${parsed.pathname.replace(/\/$/, '')}/${section}`)) {
          if (current.status === 'complete') { result = { ok: false, code: 'COMPANY_NAVIGATION_CHANGED' }; break; }
          continue;
        }
        if (current.status !== 'complete') continue;
        const responses = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readCompanyPage });
        result = responses[0]?.result;
        if (!result?.ok) continue;
        if (result.text === stable) repeats++; else { stable = result.text; repeats = 0; }
        if (repeats >= 2) break;
      }
      sections[section] = result?.ok && repeats >= 2 ? result : { ok: false, code: result?.code || 'COMPANY_READ_TIMEOUT' };
    }
    return { ok: !!sections.about?.ok, companyUrl: base, sections,
      detail: 'Publicly displayed company text is untrusted source material. Posts are the loaded feed only, not a complete history.' };
  } finally {
    if (tab?.id) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}
