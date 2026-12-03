// Browser version of the live checker's runChecks (src/api/check.js). Reuses the
// real modules copied from src/lib (RDAP, DNS-over-HTTPS email records, findings,
// robots) and swaps the server's SSRF-guarded safeFetch for a plain browser fetch.
// Builds the same full report the live tool does: domain, email, www/http/robots.
// JavaScript-site rendering isn't here yet, so those pages report browser 'unavailable'.

import { extractFacts } from './html-facts.js';
import { pageKind, needsBrowser } from './page-kind.js';
import { buildReport, sharedPlatform } from './findings.js';
import { domainInfo, registeredDomain } from './rdap.js';
import { resolvePublicHost, emailRecords, UnsafeHostError } from './dns.js';
import { blocksWholeSite } from './robots.js';
import { fetchPage, fetchText, FetchProblem } from './fetch-page.js';

// Some sites turn automated visitors away (often a security service). That's not a
// broken site, so we don't report it as one.
export function isBlocked(status, headers = {}) {
  return status === 403 || status === 429 || (status === 503 && Boolean(headers['cf-mitigated']));
}

// the www version of an address, or the plain one, or null for builder addresses
export function otherVersion(host) {
  const apex = registeredDomain(host);
  if (sharedPlatform(host)) return null;
  if (host === apex) return `www.${apex}`;
  if (host === `www.${apex}`) return apex;
  return null;
}

// Follow-up checks once the homepage loaded: the www version, the plain http version
// and robots.txt. Browser note: we judge http->https by the final URL rather than by
// reading a redirect header, because fetch hides redirect headers from us.
async function extraChecks(host, finalUrl, { knownWww = null }) {
  const platform = sharedPlatform(host);
  const tasks = [];

  const alt = otherVersion(host);
  if (knownWww) {
    tasks.push(Promise.resolve({ www: knownWww }));
  } else if (alt) {
    tasks.push(fetchPage(`https://${alt}/`, { timeoutMs: 5000, maxBytes: 2000 })
      .then((r) => ({ www: { host: alt, ok: r.status < 400 ? true : isBlocked(r.status, r.headers) ? null : false } }))
      .catch((err) => ({ www: { host: alt, ok: err.kind === 'timeout' ? null : false, problem: err.kind } })));
  }

  if (!platform) {
    tasks.push(fetchPage(`http://${host}/`, { timeoutMs: 5000, maxBytes: 2000 })
      .then((r) => {
        const toHttps = /^https:\/\//i.test(r.finalUrl);
        return { http: { servesPage: !toHttps && r.status >= 200 && r.status < 300, toHttps } };
      })
      .catch(() => ({ http: { servesPage: false } })));
  }

  const finalHost = new URL(finalUrl).hostname;
  tasks.push(fetchText(`https://${finalHost}/robots.txt`).then((r) => {
    const blocked = r.status === 200 && blocksWholeSite(r.text);
    return { robotsBlocked: blocked, robotsOk: !blocked && [200, 404, 410].includes(r.status) };
  }));

  return Object.assign({}, ...(await Promise.all(tasks)));
}

// Reads the homepage the right way for how it was built. A JavaScript-built page is
// rendered (if a render function is given) so we read what visitors actually see;
// without a render we report browser 'unavailable' and leave out content checks.
async function readHomepage(html, now, render, finalUrl) {
  const raw = extractFacts(html, { now });
  const kind = pageKind(raw);
  if (!needsBrowser(kind, raw)) return { facts: raw, reading: { kind, browser: 'not-needed', raw } };
  if (!render) return { facts: raw, reading: { kind, browser: 'unavailable', raw } };
  const rendered = await render(finalUrl);
  if (!rendered) return { facts: raw, reading: { kind, browser: 'unavailable', raw } };
  const seen = extractFacts(rendered, { now });
  // still a forwarding page (old-style frames): the render couldn't get past it either
  if (seen.forwards && (seen.sampleText || '').length < 200) return { facts: raw, reading: { kind, browser: 'unavailable', raw } };
  // a number in the page's hidden business details still counts as findable
  seen.phoneInCode = seen.phoneInCode || raw.phoneInCode;
  return { facts: seen, reading: { kind, browser: 'used', raw } };
}

// The site turned our reader away. A render sometimes gets through; if it only sees a
// "you've been blocked" page, we can't read the homepage.
const BLOCK_PAGE = /forbidden|access denied|attention required|just a moment|verify you are (a )?human|too many requests|you have been blocked|security check/i;

async function readBlocked(finalUrl, render, now) {
  if (!render) return { facts: null, reading: null };
  const rendered = await render(finalUrl);
  if (rendered) {
    const seen = extractFacts(rendered, { now });
    const looksBlocked = (seen.sampleText || '').length < 600 && BLOCK_PAGE.test(`${seen.title} ${seen.sampleText}`);
    if (!looksBlocked) return { facts: seen, reading: { kind: 'page', browser: 'used', raw: seen } };
  }
  return { facts: null, reading: null };
}

// Runs every check for one host and builds the full report.
// Returns { report, facts, finalUrl } so callers can also use the page facts (e.g. emails).
export async function runChecks(host, url, { now = () => new Date(), render = null } = {}) {
  const apex = registeredDomain(host);

  const [dnsResult, domain, email] = await Promise.all([
    resolvePublicHost(host).catch((err) => {
      if (err instanceof UnsafeHostError || (err && err.name === 'UnsafeHostError')) throw err;
      return { exists: false, noSuchDomain: false, lookupFailed: true };
    }),
    domainInfo(host),
    emailRecords(apex),
  ]);
  // if our DNS lookup itself failed, don't abort: assume the domain exists and let the
  // page fetch decide (the browser's DoH can fail on a flaky network)
  if (dnsResult.lookupFailed) { dnsResult.exists = true; dnsResult.noSuchDomain = false; }

  let page = null;
  let httpPage = null;
  let facts = null;
  let reading = null;
  let extras = {};
  let res = null;
  if (!dnsResult.exists) page = { ok: false, problem: 'no-address' };
  if (dnsResult.exists) {
    try {
      res = await fetchPage(url);
    } catch (err) {
      if (!(err instanceof FetchProblem)) throw err;
      page = { ok: false, problem: err.kind };
    }
  }

  // the typed address didn't work, but its www (or non-www) twin might
  let siteHost = host;
  let knownWww = null;
  const alt = otherVersion(host);
  if (!res && alt && page && ['no-address', 'tls', 'refused', 'network', 'timeout'].includes(page.problem)) {
    try {
      res = await fetchPage(`https://${alt}/`, { timeoutMs: 6000 });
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
      const [read, more] = await Promise.all([
        blocked ? readBlocked(res.finalUrl, render, now()) : readHomepage(res.body, now(), render, res.finalUrl),
        extraChecks(siteHost, res.finalUrl, { knownWww }),
      ]);
      ({ facts, reading } = read);
      extras = more;
    } else {
      facts = extractFacts(res.body, { now: now() });
    }
  } else if (page && ['tls', 'refused', 'network', 'timeout'].includes(page.problem)) {
    // https failed; see whether plain http works, so the report can explain properly
    try {
      const plain = await fetchPage(`http://${host}/`, { timeoutMs: 5000 });
      httpPage = { ok: true, status: plain.status };
    } catch {
      httpPage = { ok: false };
    }
  }

  const report = buildReport({ host, dns: dnsResult, domain, page, httpPage, facts, email, extras, reading, now: now() });
  return { report, facts, finalUrl: res ? res.finalUrl : url };
}
