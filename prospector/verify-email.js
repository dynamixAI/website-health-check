// Checks whether an email can receive mail at all, without sending anything.
// Two free, local checks: valid syntax, and the domain actually runs a mail server
// (MX records, or an A record as a fallback). This catches typos and dead domains,
// the biggest causes of bounces. It cannot confirm a single mailbox exists; that
// needs an SMTP probe, which is unreliable and risky from a home connection.

import { promises as dns } from 'node:dns';

// a basic but strict-enough shape: something@domain.tld
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

export function validSyntax(email) {
  return EMAIL_RE.test(String(email || '').trim());
}

// remember each domain's result, so 200 leads sharing a few domains = a few lookups
const mxCache = new Map();

// true if the domain can receive mail: has MX records, or at least an A/AAAA record
export async function domainAcceptsMail(domain) {
  const d = String(domain || '').trim().toLowerCase();
  if (!d) return false;
  if (mxCache.has(d)) return mxCache.get(d);
  let ok = false;
  try {
    const mx = await dns.resolveMx(d);
    ok = Array.isArray(mx) && mx.length > 0;
  } catch {
    // no MX; some small domains still accept mail on their plain A record
    try {
      const a = await dns.resolve(d);
      ok = Array.isArray(a) && a.length > 0;
    } catch {
      // no MX and no A record: the domain can't receive mail
    }
  }
  mxCache.set(d, ok);
  return ok;
}

// Checks one address. Returns { ok, reason }:
//   ok:true,  reason:'ok'              looks deliverable (valid + domain takes mail)
//   ok:false, reason:'bad-syntax'      not a valid address
//   ok:false, reason:'no-mail-server'  domain can't receive mail (will bounce)
export async function verifyEmail(email) {
  const addr = String(email || '').trim();
  if (!validSyntax(addr)) return { ok: false, reason: 'bad-syntax' };
  const domain = addr.split('@')[1];
  const takes = await domainAcceptsMail(domain);
  return takes ? { ok: true, reason: 'ok' } : { ok: false, reason: 'no-mail-server' };
}
