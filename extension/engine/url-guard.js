// Checks what a visitor typed and turns it into one safe homepage address.
// Anything that could point at an internal system is refused.

import { isIpLiteral } from './ip.js';

export const MAX_INPUT_LENGTH = 253; // longest possible domain name

// Names that only exist inside private networks or are reserved
const BLOCKED_SUFFIXES = [
  'localhost', 'local', 'localdomain', 'internal', 'intranet', 'lan', 'home',
  'corp', 'private', 'test', 'example', 'invalid', 'onion', 'arpa', 'home.arpa',
];

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputError';
  }
}

// one DNS label: letters, digits, hyphens, not starting or ending with a hyphen
const LABEL_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

function checkHostname(host) {
  if (!host || host.length > 253) throw new InputError('That web address is too long.');
  if (isIpLiteral(host) || host.startsWith('[')) {
    throw new InputError('Please enter a web address like example.co.uk, not an IP address.');
  }
  const labels = host.split('.');
  if (labels.length < 2) throw new InputError('Please enter a full web address, like example.co.uk.');
  if (!labels.every((l) => LABEL_RE.test(l))) throw new InputError('That web address has characters we can\'t check.');
  const tld = labels[labels.length - 1];
  if (/^\d+$/.test(tld)) throw new InputError('Please enter a web address like example.co.uk, not an IP address.');
  for (const suffix of BLOCKED_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      throw new InputError('That address isn\'t a public website.');
    }
  }
}

// True when a hostname is a normal public name (not an IP, not an internal suffix).
// Used to vet redirect targets we reach without going through safeFetch.
export function isPublicHostname(host) {
  try {
    checkHostname(host);
    return true;
  } catch {
    return false;
  }
}

// Turns visitor input into { host, url } where url is always the homepage.
// Throws InputError with a message that's safe to show the visitor.
export function normaliseInput(raw) {
  if (typeof raw !== 'string') throw new InputError('Please enter a web address.');
  const text = raw.trim();
  if (!text) throw new InputError('Please enter a web address.');
  if (text.length > MAX_INPUT_LENGTH + 20) throw new InputError('That web address is too long.');
  // no spaces, control characters or backslashes anywhere
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  if (/[\s\u0000-\u001f\u007f\\]/.test(text)) throw new InputError('That web address has characters we can\'t check.');

  // add https:// when the visitor left it off
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text);
  if (hasScheme && !/^https?:\/\//i.test(text)) {
    throw new InputError('Only web addresses starting with http or https can be checked.');
  }
  let parsed;
  try {
    parsed = new URL(hasScheme ? text : `https://${text}`);
  } catch {
    throw new InputError('That doesn\'t look like a web address.');
  }
  if (parsed.username || parsed.password) throw new InputError('Please remove any username or password from the address.');
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new InputError('Only normal web addresses can be checked, without a port number.');
  }

  // the URL parser already turns accents into punycode and decimal IPs into dotted ones
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  checkHostname(host);
  return { host, url: `https://${host}/` };
}

// The same rules for addresses we meet while following redirects.
// Redirects may use http or https on 80 or 443 and any public host.
export function checkRedirectTarget(location, base) {
  let next;
  try {
    next = new URL(location, base);
  } catch {
    throw new InputError('The site redirected to an address we can\'t read.');
  }
  if (next.protocol !== 'https:' && next.protocol !== 'http:') {
    throw new InputError('The site redirected somewhere that isn\'t a web page.');
  }
  if (next.username || next.password) throw new InputError('The site redirected to an address with a password in it.');
  if (next.port && next.port !== '80' && next.port !== '443') {
    throw new InputError('The site redirected to an unusual port, so we stopped.');
  }
  const host = next.hostname.toLowerCase().replace(/\.$/, '');
  checkHostname(host);
  next.hash = '';
  return { host, url: next.toString() };
}
