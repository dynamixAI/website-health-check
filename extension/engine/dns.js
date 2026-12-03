// DNS lookups over HTTPS, using Cloudflare's public resolver.
// Used to make sure a site points at a public address before we fetch it,
// and to read email records.

import { isBlockedIp } from './ip.js';

const DOH_URL = 'https://cloudflare-dns.com/dns-query';
const TYPES = { A: 1, AAAA: 28, MX: 15, TXT: 16, CNAME: 5 };

export class UnsafeHostError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsafeHostError';
  }
}

// Returns { status, answers } where status 0 = found, 3 = no such domain
export async function lookup(name, type, { fetchImpl = fetch, timeoutMs = 4000 } = {}) {
  const url = `${DOH_URL}?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`;
  const res = await fetchImpl(url, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`DNS lookup failed with ${res.status}`);
  const data = await res.json();
  const wanted = TYPES[type];
  const answers = Array.isArray(data.Answer)
    ? data.Answer.filter((a) => a && a.type === wanted && typeof a.data === 'string').map((a) => a.data)
    : [];
  return { status: Number(data.Status), answers };
}

// Finds every address the host points at and refuses private ones.
// Returns { exists: false } when the domain doesn't exist or has no address.
export async function resolvePublicHost(host, opts = {}) {
  const [a, aaaa] = await Promise.all([lookup(host, 'A', opts), lookup(host, 'AAAA', opts)]);
  const addresses = [...a.answers, ...aaaa.answers];
  if (a.status === 3 && aaaa.status === 3) return { exists: false, noSuchDomain: true, addresses: [] };
  if (addresses.length === 0) return { exists: false, noSuchDomain: false, addresses: [] };
  const bad = addresses.find((ip) => isBlockedIp(ip));
  if (bad) throw new UnsafeHostError('That address points to a private network, so we won\'t check it.');
  return { exists: true, addresses };
}

// Reads the email records for a domain: mail servers, SPF and DMARC
export async function emailRecords(domain, opts = {}) {
  const unquote = (t) => t.replace(/^"|"$/g, '').replace(/" "/g, '');
  const safe = async (name, type) => {
    try {
      return (await lookup(name, type, opts)).answers;
    } catch {
      return null; // unknown, not "missing"
    }
  };
  const [mx, txt, dmarc] = await Promise.all([
    safe(domain, 'MX'),
    safe(domain, 'TXT'),
    safe(`_dmarc.${domain}`, 'TXT'),
  ]);
  return {
    // "0 ." is a null MX: the domain says it takes no email
    hasMx: mx === null ? null : mx.some((m) => !/^0\s+\.?$/.test(m.trim())),
    hasSpf: txt === null ? null : txt.map(unquote).some((t) => /^v=spf1\b/i.test(t)),
    hasDmarc: dmarc === null ? null : dmarc.map(unquote).some((t) => /^v=DMARC1\b/i.test(t)),
  };
}
