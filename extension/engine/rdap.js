// Looks up when a domain was registered and when it expires, using RDAP,
// the public replacement for WHOIS. Only fixed, trusted lookup services are called.

import { isPublicHostname } from './url-guard.js';

// Second-level endings where the registered name is three labels long
const THREE_LABEL_ENDINGS = new Set([
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk', 'ac.uk', 'gov.uk', 'nhs.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'org.nz', 'co.za', 'com.ng', 'org.ng', 'co.in', 'com.br',
]);

// shop.example.co.uk -> example.co.uk
export function registeredDomain(host) {
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join('.');
  const take = THREE_LABEL_ENDINGS.has(lastTwo) ? 3 : 2;
  return labels.slice(-take).join('.');
}

function lookupUrl(domain) {
  if (domain.endsWith('.uk')) return `https://rdap.nominet.uk/uk/domain/${encodeURIComponent(domain)}`;
  return `https://rdap.org/domain/${encodeURIComponent(domain)}`;
}

// Returns { known, registered, expires } where expires is an ISO date or null.
// known is false when the lookup service couldn't answer.
export async function domainInfo(host, { fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  const domain = registeredDomain(host);
  try {
    let res = await fetchImpl(lookupUrl(domain), {
      headers: { accept: 'application/rdap+json, application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    // rdap.org sends us on to the registry; only follow one https redirect
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location') || '';
      // only follow a redirect to a normal public https address, never an internal one
      let nextHost;
      try {
        nextHost = new URL(next).hostname.toLowerCase().replace(/\.$/, '');
      } catch {
        return { known: false, domain };
      }
      if (!next.startsWith('https://') || !isPublicHostname(nextHost)) return { known: false, domain };
      res = await fetchImpl(next, {
        headers: { accept: 'application/rdap+json, application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    }
    if (res.status === 404) return { known: true, registered: false, expires: null, domain };
    if (!res.ok) return { known: false, domain };
    const text = await res.text();
    if (text.length > 200_000) return { known: false, domain };
    const data = JSON.parse(text);
    const events = Array.isArray(data.events) ? data.events : [];
    const expiry = events.find((e) => e && /expir/i.test(e.eventAction || ''));
    const date = expiry && !Number.isNaN(Date.parse(expiry.eventDate)) ? new Date(expiry.eventDate).toISOString() : null;
    return { known: true, registered: true, expires: date, domain };
  } catch {
    return { known: false, domain };
  }
}
