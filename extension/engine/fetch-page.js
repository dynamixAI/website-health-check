// Plain-fetch page loader for the browser, shaped like the server's safeFetch result
// so the orchestration can stay close to the live checker. No SSRF guard here: the
// extension has host permission and there's no server to protect.
// The browser can't tell TLS / refused / DNS apart from a plain fetch, so a failed
// request is reported as 'timeout' (aborted) or 'network' (everything else).

export class FetchProblem extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'FetchProblem';
    this.kind = kind;
  }
}

const MAX_BYTES = 1_000_000;

// read a response body as text, stopping at maxBytes
async function readCapped(res, maxBytes) {
  if (!res.body || !res.body.getReader) return (await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    text += decoder.decode(value, { stream: true });
    if (received > maxBytes) { await reader.cancel().catch(() => {}); break; }
  }
  return text;
}

// the few response headers the checker cares about, as a plain object
function headerObj(res) {
  const out = {};
  for (const k of ['content-type', 'cf-mitigated', 'location']) {
    const v = res.headers.get(k);
    if (v) out[k] = v;
  }
  return out;
}

// Fetches a page. On success: { status, finalUrl, timeMs, headers, body, location }.
// body is only read for HTML responses (like the server). Throws FetchProblem on failure.
export async function fetchPage(url, { timeoutMs = 8000, maxBytes = MAX_BYTES } = {}) {
  const started = Date.now();
  let res;
  try {
    res = await fetch(url, {
      redirect: 'follow',
      headers: { accept: 'text/html' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if (e && e.name === 'TimeoutError') throw new FetchProblem('timeout', 'timed out');
    throw new FetchProblem('network', 'could not connect');
  }
  const headers = headerObj(res);
  const type = headers['content-type'] || '';
  const body = res.ok && /html/i.test(type) ? await readCapped(res, maxBytes) : '';
  return {
    status: res.status,
    finalUrl: res.url || url,
    timeMs: Date.now() - started,
    headers,
    body,
    location: headers.location || '',
  };
}

// Fetches plain text (robots.txt), returning { status, text } or { status: 0, text: '' }.
export async function fetchText(url, { timeoutMs = 5000, maxBytes = 50_000 } = {}) {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    const text = res.status === 200 ? (await res.text()).slice(0, maxBytes) : '';
    return { status: res.status, text };
  } catch {
    return { status: 0, text: '' };
  }
}
