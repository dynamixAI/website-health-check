// POST /api/check
// Guards run in this order, cheapest first:
// method, origin, content type, body size, rate limit, human test, input rules,
// then the checks themselves under one overall time limit.

import { json, problem } from '../lib/http.js';
import { normaliseInput, InputError } from '../lib/url-guard.js';
import { resolvePublicHost, emailRecords, UnsafeHostError } from '../lib/dns.js';
import { safeFetch, FetchProblem } from '../lib/safe-fetch.js';
import { domainInfo, registeredDomain } from '../lib/rdap.js';
import { extractFacts } from '../lib/html-facts.js';
import { buildReport, sharedPlatform } from '../lib/findings.js';
import { blocksWholeSite } from '../lib/robots.js';
import { pageKind, needsBrowser } from '../lib/page-kind.js';
import { renderPage, RENDER_TIMEOUT_MS } from '../lib/render.js';
import { verifyTurnstile } from '../lib/turnstile.js';

export const MAX_BODY_BYTES = 4096;
export const OVERALL_LIMIT_MS = 25_000;

// Reads the request body but stops at a small limit
async function readSmallBody(request) {
  const declared = Number(request.headers.get('content-length') || '0');
  if (declared > MAX_BODY_BYTES) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

const isDev = (env) => env && env.ENVIRONMENT === 'development';

async function underLimit(limiter, key, env) {
  if (!limiter) return isDev(env); // no limiter outside development means refuse
  try {
    const { success } = await limiter.limit({ key });
    return success;
  } catch {
    return false;
  }
}

// Some sites turn away automated visitors, often with a security service. That's not
// a broken site, so we don't report it as one.
export function isBlocked(status, headers = {}) {
  return status === 403 || status === 429 || (status === 503 && Boolean(headers['cf-mitigated']));
}

// The www version of an address, or the plain one, or null for builder addresses
export function otherVersion(host) {
  const apex = registeredDomain(host);
  if (sharedPlatform(host)) return null;
  if (host === apex) return `www.${apex}`;
  if (host === `www.${apex}`) return apex;
  return null;
}

// Follow-up checks once the homepage has loaded: the www version, the plain http
// version and robots.txt. They run side by side with small limits, so a whole check
// stays under Cloudflare's 50 outside requests (see docs/security.md).
export async function extraChecks(host, finalUrl, { fetchImpl, resolveImpl, knownWww = null }) {
  const platform = sharedPlatform(host);
  const small = { fetchImpl, resolveImpl, timeoutMs: 5000, maxBytes: 2000 };
  const tasks = [];

  // www and non-www should both work; builder addresses don't have a www version
  const alt = otherVersion(host);
  if (knownWww) {
    // we already know: the address typed didn't work
    tasks.push(Promise.resolve({ www: knownWww }));
  } else if (alt) {
    tasks.push(safeFetch(`https://${alt}/`, { ...small, maxRedirects: 2 })
      // a site that turns us away isn't proof it's broken, so we say nothing
      .then((r) => ({ www: { host: alt, ok: r.status < 400 ? true : isBlocked(r.status, r.headers) ? null : false } }))
      // a slow or refused-as-unsafe reply isn't proof it's broken either
      .catch((err) => ({ www: { host: alt, ok: ['timeout', 'unsafe'].includes(err.kind) ? null : false, problem: err.kind } })));
  }

  // plain http should send people to https; we only look at the first reply
  if (!platform) {
    tasks.push(safeFetch(`http://${host}/`, { ...small, stopAtRedirect: true })
      .then((r) => ({ http: {
        servesPage: r.status >= 200 && r.status < 300,
        toHttps: r.status >= 300 && r.status < 400 && /^https:\/\//i.test(r.location || ''),
      } }))
      .catch(() => ({ http: { servesPage: false } })));
  }

  // robots.txt on the host the visitor actually ends up on
  const finalHost = new URL(finalUrl).hostname;
  tasks.push(safeFetch(`https://${finalHost}/robots.txt`, { ...small, maxRedirects: 1, maxBytes: 50_000 })
    .then((r) => {
      const blocked = r.status === 200 && blocksWholeSite(r.body);
      return { robotsBlocked: blocked, robotsOk: !blocked && (r.status === 200 || r.status === 404 || r.status === 410) };
    })
    .catch(() => ({ robotsBlocked: false, robotsOk: false })));

  return Object.assign({}, ...(await Promise.all(tasks)));
}

// Reads the homepage the right way for how it was built (see page-kind.js).
// Returns the facts to report on, plus how we read them.
async function readHomepage(html, finalUrl, browser, now, timeLeftMs) {
  const raw = extractFacts(html, { now });
  const kind = pageKind(raw);
  if (!needsBrowser(kind, raw)) return { facts: raw, reading: { kind, browser: 'not-needed', raw } };
  // the browser has to finish before the whole check runs out of time
  const timeoutMs = Math.min(RENDER_TIMEOUT_MS, timeLeftMs - 5000);
  const rendered = timeoutMs >= 4000 ? await renderPage(browser, finalUrl, { timeoutMs }) : null;
  if (!rendered) return { facts: raw, reading: { kind, browser: 'unavailable', raw } };
  const seen = extractFacts(rendered, { now });
  // still a forwarding page (old-style frames): the browser couldn't get past it either
  if (seen.forwards && (seen.sampleText || '').length < 200) return { facts: raw, reading: { kind, browser: 'unavailable', raw } };
  // a number in the page's hidden business details still counts as findable
  seen.phoneInCode = seen.phoneInCode || raw.phoneInCode;
  return { facts: seen, reading: { kind, browser: 'used', raw } };
}

// The site turned our checker away. Cloudflare's browser sometimes gets through;
// if it only sees a "you've been blocked" page, we can't read the homepage.
const BLOCK_PAGE = /forbidden|access denied|attention required|just a moment|verify you are (a )?human|too many requests|you have been blocked|security check/i;

async function readBlocked(finalUrl, browser, now, timeLeftMs) {
  const timeoutMs = Math.min(RENDER_TIMEOUT_MS, timeLeftMs - 5000);
  const rendered = timeoutMs >= 4000 ? await renderPage(browser, finalUrl, { timeoutMs }) : null;
  if (rendered) {
    const seen = extractFacts(rendered, { now });
    const looksBlocked = (seen.sampleText || '').length < 600 && BLOCK_PAGE.test(`${seen.title} ${seen.sampleText}`);
    // raw is the same page: we never saw the code, so we make no claims about AI
    if (!looksBlocked) return { facts: seen, reading: { kind: 'page', browser: 'used', raw: seen } };
  }
  return { facts: null, reading: null };
}

// Runs every check for one host and builds the report
export async function runChecks(host, url, deps = {}) {
  const { fetchImpl = fetch, now = () => new Date(), resolveImpl = resolvePublicHost, browser = null } = deps;
  const started = Date.now();
  const timeLeft = () => (deps.overallLimitMs || OVERALL_LIMIT_MS) - (Date.now() - started);
  const opts = { fetchImpl };
  const apex = registeredDomain(host);

  const [dnsResult, domain, email] = await Promise.all([
    resolveImpl(host, opts).catch((err) => {
      if (err instanceof UnsafeHostError || (err && err.name === 'UnsafeHostError')) throw err;
      return { exists: false, noSuchDomain: false, lookupFailed: true };
    }),
    domainInfo(host, opts),
    emailRecords(apex, opts),
  ]);

  // our own lookup service failed, so we can't say anything reliable
  if (dnsResult.lookupFailed) throw new Error('dns-unavailable');

  let page = null;
  let httpPage = null;
  let facts = null;
  let reading = null;
  let extras = {};
  let res = null;
  if (!dnsResult.exists) page = { ok: false, problem: 'no-address' };
  if (dnsResult.exists) {
    try {
      res = await safeFetch(url, { fetchImpl, resolveImpl });
    } catch (err) {
      if (!(err instanceof FetchProblem)) throw err;
      page = { ok: false, problem: err.kind };
    }
  }

  // the address typed doesn't work, but the www (or non-www) version might:
  // then we check that, and say the typed one is broken
  let siteHost = host;
  let knownWww = null;
  const alt = otherVersion(host);
  if (!res && alt && ['no-address', 'tls', 'refused', 'network', 'timeout'].includes(page.problem)) {
    try {
      res = await safeFetch(`https://${alt}/`, { fetchImpl, resolveImpl, timeoutMs: 6000, maxRedirects: 2 });
      knownWww = { host, ok: false, problem: page.problem };
      siteHost = alt;
    } catch (err) {
      if (!(err instanceof FetchProblem)) throw err;
    }
  }

  if (res) {
    const blocked = isBlocked(res.status, res.headers);
    page = { ok: true, status: res.status, finalUrl: res.finalUrl, timeMs: res.timeMs, blocked };
    if (res.status < 400 || blocked) {
      // the follow-up checks and the browser (if needed) run side by side
      const [read, more] = await Promise.all([
        blocked ? readBlocked(res.finalUrl, browser, now(), timeLeft())
          : readHomepage(res.body, res.finalUrl, browser, now(), timeLeft()),
        extraChecks(siteHost, res.finalUrl, { fetchImpl, resolveImpl, knownWww }),
      ]);
      ({ facts, reading } = read);
      extras = more;
    } else {
      facts = extractFacts(res.body, { now: now() });
    }
  } else if (['tls', 'refused', 'network', 'timeout'].includes(page.problem)) {
    // if https failed, see whether plain http works, so we can explain properly
    try {
      const plain = await safeFetch(`http://${host}/`, { fetchImpl, resolveImpl, timeoutMs: 5000 });
      httpPage = { ok: true, status: plain.status };
    } catch {
      httpPage = { ok: false };
    }
  }

  return buildReport({ host, dns: dnsResult, domain, page, httpPage, facts, email, extras, reading, now: now() });
}

export async function handleCheck(request, env = {}, deps = {}) {
  if (request.method !== 'POST') return problem(405, 'Use POST.', { allow: 'POST' });

  // only our own page may call this from a browser
  const origin = request.headers.get('origin');
  if (origin) {
    let sameSite;
    try {
      sameSite = new URL(origin).host === new URL(request.url).host;
    } catch {
      sameSite = false;
    }
    if (!sameSite) return problem(403, 'Not allowed.');
  }

  const type = (request.headers.get('content-type') || '').toLowerCase();
  if (!type.startsWith('application/json')) return problem(415, 'Send JSON.');

  const raw = await readSmallBody(request);
  if (raw === null) return problem(413, 'Request too large.');
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return problem(400, 'That request wasn\'t readable.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return problem(400, 'That request wasn\'t readable.');

  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await underLimit(env.CHECK_LIMITER, `ip:${ip}`, env))) {
    return problem(429, 'You\'ve run a lot of checks. Please wait a minute and try again.', { 'retry-after': '60' });
  }

  // human test: required everywhere except local development
  if (env.TURNSTILE_SECRET) {
    const human = await verifyTurnstile(body.token, env.TURNSTILE_SECRET, ip, { fetchImpl: deps.fetchImpl || fetch });
    if (!human) return problem(403, 'Please complete the "I\'m human" check and try again.');
  } else if (!isDev(env)) {
    return problem(503, 'The checker isn\'t set up yet. Please try again later.');
  }

  let target;
  try {
    target = normaliseInput(body.url);
  } catch (err) {
    if (err instanceof InputError) return problem(400, err.message);
    throw err;
  }

  // stop lots of people pointing the checker at the same site
  if (!(await underLimit(env.TARGET_LIMITER, `host:${target.host}`, env))) {
    return problem(429, 'That site has been checked a lot just now. Please try again in a minute.', { 'retry-after': '60' });
  }

  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('deadline')), deps.overallLimitMs || OVERALL_LIMIT_MS);
  });
  try {
    const report = await Promise.race([runChecks(target.host, target.url, { browser: env.BROWSER, ...deps }), deadline]);
    return json(report);
  } catch (err) {
    if (err instanceof UnsafeHostError || (err && err.name === 'UnsafeHostError')) return problem(400, err.message);
    if (err && err.message === 'deadline') return problem(504, 'The check took too long. Please try again.');
    if (err && err.message === 'dns-unavailable') return problem(503, 'We couldn\'t look that address up just now. Please try again.');
    console.error('check failed:', err && err.name);
    return problem(500, 'Something went wrong on our side. Please try again.');
  } finally {
    clearTimeout(timer);
  }
}
