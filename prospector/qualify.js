// Decides whether one business is a lead, and why.
// Sorts its web presence into: no site, a social/directory page only, a broken site,
// a site with problems, or a clean site (not a lead). Reuses the Website Health Check's
// own reading code so the findings match the live tool. Runs locally, no browser step.

import { extractFacts } from '../src/lib/html-facts.js';
import { pageKind, needsBrowser } from '../src/lib/page-kind.js';
import { buildReport } from '../src/lib/findings.js';

// hosts that are never a business's own website: social pages, directories, order platforms
const SOCIAL_HOSTS = new Set([
  'facebook.com', 'm.facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'linktr.ee',
  'tiktok.com', 'twitter.com', 'x.com', 'linkedin.com', 'nextdoor.com', 'whatsapp.com', 'wa.me',
  'yell.com', 'checkatrade.com', 'mybuilder.com', 'trustatrade.com', 'ratedpeople.com', 'bark.com',
  'just-eat.co.uk', 'deliveroo.co.uk', 'ubereats.com', 'food-now.co.uk', 'g.page',
]);
// endings that mean a builder's free page or a directory, not their own domain
const SOCIAL_SUFFIX = ['business.site', 'food-now.co.uk'];

// 'own' = their own website, 'social' = a social/directory/order page, '' = no url
export function siteKind(url) {
  if (!url) return '';
  let host;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
  if (SOCIAL_HOSTS.has(host) || SOCIAL_SUFFIX.some((s) => host === s || host.endsWith(`.${s}`))) return 'social';
  // council and other directory listings aren't the business's own site
  if (host.startsWith('directory.') || host.endsWith('.gov.uk')) return 'social';
  return 'own';
}

// a short, friendly name for a social/order host, for the lead reason
export function platformName(url) {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('facebook') || host === 'fb.com') return 'Facebook';
    if (host.includes('instagram')) return 'Instagram';
    if (host.includes('just-eat')) return 'Just Eat';
    if (host.includes('deliveroo')) return 'Deliveroo';
    if (host.includes('ubereats')) return 'Uber Eats';
    if (host.endsWith('business.site')) return 'a free Google page';
    if (host.endsWith('.gov.uk') || host.startsWith('directory.')) return 'a directory listing';
    return 'a social or directory page';
  } catch {
    return 'a social or directory page';
  }
}

// a normal browser identity, so sites don't turn the reader away (this is an internal
// tool reading public pages; the public checker still identifies itself honestly)
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

async function fetchOnce(url, fetchImpl, timeoutMs = 15000) {
  try {
    const res = await fetchImpl(url, {
      headers: { 'user-agent': BROWSER_UA, accept: 'text/html' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const type = (res.headers && res.headers.get && res.headers.get('content-type')) || 'html';
    const html = res.ok && /html/i.test(type) ? (await res.text()).slice(0, 1_000_000) : '';
    return { status: res.status, ok: res.ok, finalUrl: res.url || url, html };
  } catch (e) {
    return { error: (e && e.cause && e.cause.code) || (e && e.name) || 'error' };
  }
}

// a DNS failure means the domain itself doesn't resolve (often a closed business)
const DNS_DEAD = /ENOTFOUND|EAI_AGAIN|ENODATA|NXDOMAIN/;

// Tries a site's home page over https, its www/non-www twin, then http, and works out
// what happened. Returns one of:
//   { kind: 'loaded', html, finalUrl }   the home page loaded
//   { kind: 'site-error', status }       the server answered with an error (live, broken page)
//   { kind: 'dead-domain' }              nothing resolves (likely closed or lapsed)
//   { kind: 'unreachable' }              refused, timed out or a TLS fault, no reply
//   { kind: 'blocked' }                  turned our reader away
async function loadOnce(website, fetchImpl) {
  let hostname;
  try {
    hostname = new URL(website).hostname;
  } catch {
    return { kind: 'bad-url' };
  }
  const bare = hostname.replace(/^www\./, '');
  const twin = hostname.startsWith('www.') ? bare : `www.${bare}`;
  // always check the home page (root), never OSM's arbitrary deep link
  const urls = [`https://${hostname}/`, `https://${twin}/`, `http://${hostname}/`];

  let status = 0;
  let dns = 0;
  let other = 0;
  let blocked = false;
  for (const u of urls) {
    const r = await fetchOnce(u, fetchImpl);
    if (r.error) {
      if (DNS_DEAD.test(r.error)) dns += 1; else other += 1;
      continue;
    }
    if (r.status === 403 || r.status === 429) { blocked = true; continue; }
    if (r.ok && r.html) return { kind: 'loaded', html: r.html, finalUrl: r.finalUrl };
    if (r.status) status = status || r.status; // a 4xx/5xx: the server is alive but erroring
  }
  if (status) return { kind: 'site-error', status };
  if (blocked) return { kind: 'blocked' };
  if (dns && !other) return { kind: 'dead-domain' };
  return { kind: 'unreachable' };
}

// one retry, so a momentary timeout doesn't fake a dead site
async function loadSite(website, fetchImpl) {
  const first = await loadOnce(website, fetchImpl);
  if (first.kind !== 'unreachable') return first;
  await new Promise((r) => setTimeout(r, 2000));
  return loadOnce(website, fetchImpl);
}

// common places a contact email hides when it's not on the home page
const CONTACT_PATHS = ['/contact', '/contact-us', '/contact.html', '/about', '/about-us'];

// hrefs on the home page whose text or address mentions "contact"
function contactLinks(html, baseUrl) {
  const links = new Set();
  const re = /href=["']([^"']*contact[^"']*)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null && links.size < 5) {
    try {
      links.add(new URL(m[1], baseUrl).href);
    } catch {
      // ignore an href that isn't a valid url
    }
  }
  return [...links];
}

// Looks for an email on a couple of contact pages when the home page had none.
// Returns the first address found, or '' if none. Reuses the checker's extractor.
async function captureEmail(homeHtml, baseUrl, fetchImpl) {
  let root;
  try {
    root = new URL(baseUrl);
  } catch {
    return '';
  }
  const fromLinks = contactLinks(homeHtml || '', baseUrl);
  const fromPaths = CONTACT_PATHS.map((p) => `${root.origin}${p}`);
  const seen = new Set();
  const urls = [...fromLinks, ...fromPaths]
    .filter((u) => { if (seen.has(u)) return false; seen.add(u); return true; })
    .slice(0, 4);
  for (const u of urls) {
    const r = await fetchOnce(u, fetchImpl, 10000);
    if (!r || !r.ok || !r.html) continue;
    const emails = extractFacts(r.html).emails;
    if (emails && emails.length) return emails[0];
  }
  return '';
}

// Reads one website the checker's way: returns its findings, or how it failed.
export async function checkSite(url, { fetchImpl = fetch } = {}) {
  const got = await loadSite(url, fetchImpl);
  if (got.kind !== 'loaded') return { status: got.kind, code: got.status };

  const facts = extractFacts(got.html);
  const kind = pageKind(facts);
  const report = buildReport({
    host: (() => { try { return new URL(got.finalUrl).hostname; } catch { return url; } })(),
    dns: { exists: true },
    domain: { known: false },
    page: { ok: true, status: 200, finalUrl: got.finalUrl, timeMs: 0 },
    facts,
    email: null,
    reading: { kind, browser: needsBrowser(kind, facts) ? 'unavailable' : 'not-needed', raw: facts },
    now: new Date(),
  });
  const findings = [...report.findings.urgent, ...report.findings.soon, ...report.findings.nice];
  return {
    status: 'loaded',
    urgent: report.findings.urgent.length,
    soon: report.findings.soon.length,
    nice: report.findings.nice.length,
    findings: findings.map((f) => ({ id: f.id, title: f.title })),
    emails: facts.emails,
    holding: findings.some((f) => f.id === 'holding-page'),
    html: got.html,
    finalUrl: got.finalUrl,
  };
}

// how strong a lead each kind is: higher ranks first
const SCORE = {
  'site-error': 900,   // live server, broken home page: the gold mine
  unreachable: 600,    // no reply at all: likely down, worth a look
  'social-only': 250,
  'dead-domain': 220,  // domain gone: maybe closed, maybe needs a fresh site
  'no-website': 200,
};

// Returns a lead { ...business, leadType, reason, score, findings } or null if the
// site is clean (not a lead). leadType is one of:
// no-website, social-only, broken, problems.
export async function qualify(business, { fetchImpl = fetch } = {}) {
  const base = {
    name: business.name, kind: business.kind, website: business.website,
    phone: business.phone, email: business.email, address: business.address,
  };
  const kind = siteKind(business.website);

  if (kind === '') {
    return { ...base, leadType: 'no-website', reason: 'No website at all', score: SCORE['no-website'], findings: [] };
  }
  if (kind === 'social') {
    return {
      ...base, leadType: 'social-only',
      reason: `Only on ${platformName(business.website)}, no website of their own`,
      score: SCORE['social-only'], findings: [],
    };
  }

  const site = await checkSite(business.website, { fetchImpl });
  // turned our reader away, so we can't grade it: not a confident lead
  if (site.status === 'blocked' || site.status === 'bad-url') return null;
  if (site.status === 'dead-domain') {
    return { ...base, leadType: 'dead-domain', verify: true, findings: [],
      reason: "Domain doesn't resolve, so they may have closed", score: SCORE['dead-domain'] };
  }
  if (site.status === 'site-error') {
    return { ...base, leadType: 'site-error', verify: true, findings: [],
      reason: `Home page returns an error (code ${site.code})`, score: SCORE['site-error'] };
  }
  if (site.status === 'unreachable') {
    return { ...base, leadType: 'unreachable', verify: true, findings: [],
      reason: "Site didn't respond, check if it's down for good", score: SCORE.unreachable };
  }

  // problem sites sit between broken and the social/no-site leads, worst first
  const score = 300 + site.urgent * 80 + site.soon * 15 + site.nice * 2;
  // only a lead if there's something real to fix; trivial nice-to-haves alone don't count
  if (site.urgent === 0 && site.soon === 0) return null;

  let email = base.email || site.emails[0] || '';
  // nothing on the home page or in the listing: try the contact page before giving up
  if (!email) email = await captureEmail(site.html, site.finalUrl, fetchImpl);

  const reason = site.holding
    ? 'Holding or "coming soon" page'
    : `${site.urgent} urgent, ${site.soon} to fix soon`;
  return {
    ...base, email, leadType: 'problems', reason,
    score, urgent: site.urgent, soon: site.soon,
    findings: site.findings,
  };
}
