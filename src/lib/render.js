// Opens a homepage in Cloudflare's browser (Browser Run) so content built by JavaScript
// can be read, the same way a visitor's browser shows it.
// Only used when reading the page code isn't enough (see page-kind.js).
// The rendered page is only read for facts. It's never sent to the visitor.

import { USER_AGENT } from './safe-fetch.js';

export const RENDER_TIMEOUT_MS = 12_000;
const MAX_HTML = 1_000_000;

// gives up after ms, so a slow page can't hold the whole check
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// The binding may hand back a Response or a string, depending on the version.
async function toHtml(result) {
  if (typeof result === 'string') return result;
  if (!result || typeof result.text !== 'function') return null;
  if (result.ok === false) return null;
  const text = await result.text();
  const type = (result.headers && result.headers.get && result.headers.get('content-type')) || '';
  if (type.includes('json')) {
    try {
      const data = JSON.parse(text);
      return typeof data.result === 'string' ? data.result : null;
    } catch {
      return null;
    }
  }
  return text;
}

// Returns the finished page's HTML, or null if the browser isn't available,
// is busy, ran out of its daily allowance, or the page didn't load in time.
export async function renderPage(browser, url, { timeoutMs = RENDER_TIMEOUT_MS } = {}) {
  if (!browser || typeof browser.quickAction !== 'function') return null;
  try {
    const html = await withTimeout(browser.quickAction('content', {
      url,
      userAgent: USER_AGENT,
      gotoOptions: { waitUntil: 'networkidle2', timeout: timeoutMs },
      // we only need the text and links, so skip the heavy files
      rejectResourceTypes: ['image', 'media', 'font', 'stylesheet'],
    }).then(toHtml), timeoutMs + 3000);
    if (typeof html !== 'string' || html.length === 0) return null;
    return html.slice(0, MAX_HTML);
  } catch {
    return null;
  }
}
