// The registered (apex) part of a hostname, e.g. shop.example.co.uk -> example.co.uk.
// A small pure copy of the same function in src/lib/rdap.js, with no network code,
// so the engine can run in the browser. Keep the two in step if the endings change.

// second-level endings where the registered name is three labels long
const THREE_LABEL_ENDINGS = new Set([
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk', 'ac.uk', 'gov.uk', 'nhs.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'org.nz', 'co.za', 'com.ng', 'org.ng', 'co.in', 'com.br',
]);

export function registeredDomain(host) {
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join('.');
  const take = THREE_LABEL_ENDINGS.has(lastTwo) ? 3 : 2;
  return labels.slice(-take).join('.');
}
