// Fetches a web page safely:
// - every address, including each redirect, is checked before we connect
// - redirects are followed by hand, at most 5
// - each request has a time limit
// - we stop reading after a size limit
// - only text pages are read

import { checkRedirectTarget } from './url-guard.js';
import { resolvePublicHost } from './dns.js';

export const USER_AGENT = 'DynamixAI-WebsiteHealthCheck/1.0 (+https://check.dynamixai.co.uk/about.html)';
const DEFAULTS = { timeoutMs: 8000, maxBytes: 1_000_000, maxRedirects: 5 };

export class FetchProblem extends Error {
  // kind is one of: tls, timeout, dns, refused, redirects, unsafe, network
  constructor(kind, message) {
    super(message);
    this.name = 'FetchProblem';
    this.kind = kind;
  }
}

// Reads a body up to maxBytes, then stops
async function readCapped(res, maxBytes) {
  if (!res.body) return { text: '', truncated: false };
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let received = 0;
  let text = '';
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      const keep = value.byteLength - (received - maxBytes);
      text += decoder.decode(value.subarray(0, Math.max(0, keep)), { stream: true });
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return { text, truncated };
}

function classify(err) {
  const msg = String(err && err.message ? err.message : err);
  if (err && err.name === 'TimeoutError') return new FetchProblem('timeout', 'The site took too long to respond.');
  if (err && err.name === 'AbortError') return new FetchProblem('timeout', 'The site took too long to respond.');
  if (/ssl|tls|certificate|handshake/i.test(msg)) return new FetchProblem('tls', 'The site\'s security certificate isn\'t valid.');
  if (/refused|reset/i.test(msg)) return new FetchProblem('refused', 'The site refused the connection.');
  return new FetchProblem('network', 'We couldn\'t connect to the site.');
}

// Fetches url and follows redirects safely.
// Returns { finalUrl, status, headers, body, truncated, chain, timeMs }
export async function safeFetch(startUrl, options = {}) {
  const { fetchImpl = fetch, resolveImpl = resolvePublicHost, now = () => Date.now() } = options;
  const { timeoutMs, maxBytes, maxRedirects } = { ...DEFAULTS, ...options };
  const chain = [];
  let current = checkRedirectTarget(startUrl, undefined);
  const started = now();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    // check where the name points before connecting
    let resolved;
    try {
      resolved = await resolveImpl(current.host, { fetchImpl });
    } catch (err) {
      if (err && err.name === 'UnsafeHostError') throw new FetchProblem('unsafe', err.message);
      throw new FetchProblem('dns', 'We couldn\'t look up that web address.');
    }
    if (!resolved.exists) throw new FetchProblem('dns', 'That web address doesn\'t point to a website.');

    let res;
    try {
      res = await fetchImpl(current.url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'accept-language': 'en-GB,en;q=0.8',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw classify(err);
    }

    // Cloudflare answers 525 or 526 when the far end's certificate fails
    if (res.status === 525 || res.status === 526) {
      throw new FetchProblem('tls', 'The site\'s security certificate isn\'t valid.');
    }

    chain.push({ url: current.url, status: res.status });

    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      // used to see where plain http sends people, without following it
      if (options.stopAtRedirect) {
        await res.body?.cancel().catch(() => {});
        return { finalUrl: current.url, status: res.status, location: res.headers.get('location'), headers: {}, body: '', truncated: false, chain, timeMs: now() - started };
      }
      if (hop === maxRedirects) throw new FetchProblem('redirects', 'The site redirects too many times.');
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      try {
        current = checkRedirectTarget(location, current.url);
      } catch (err) {
        throw new FetchProblem('unsafe', err.message);
      }
      continue;
    }

    const type = (res.headers.get('content-type') || '').toLowerCase();
    let body = '';
    let truncated = false;
    if (type === '' || type.includes('text/html') || type.includes('xhtml') || type.includes('text/plain')) {
      ({ text: body, truncated } = await readCapped(res, maxBytes));
    } else {
      await res.body?.cancel().catch(() => {});
    }

    // only the headers we use, never the whole set
    const headers = {
      'content-type': res.headers.get('content-type') || '',
      'strict-transport-security': res.headers.get('strict-transport-security') || '',
      server: res.headers.get('server') || '',
      'cf-mitigated': res.headers.get('cf-mitigated') || '',
    };
    return { finalUrl: current.url, status: res.status, headers, body, truncated, chain, timeMs: now() - started };
  }
  throw new FetchProblem('redirects', 'The site redirects too many times.');
}
