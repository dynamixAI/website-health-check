// Works out whether an IP address is private, internal or reserved.
// We never fetch these, so the checker can't be pointed at internal systems.

// IPv4 ranges we refuse: [first address, prefix length]
const BLOCKED_V4 = [
  ['0.0.0.0', 8],        // "this network"
  ['10.0.0.0', 8],       // private
  ['100.64.0.0', 10],    // carrier-grade NAT
  ['127.0.0.0', 8],      // loopback
  ['169.254.0.0', 16],   // link-local, includes cloud metadata 169.254.169.254
  ['172.16.0.0', 12],    // private
  ['192.0.0.0', 24],     // protocol assignments
  ['192.0.2.0', 24],     // documentation
  ['192.88.99.0', 24],   // old 6to4 relay
  ['192.168.0.0', 16],   // private
  ['198.18.0.0', 15],    // benchmarking
  ['198.51.100.0', 24],  // documentation
  ['203.0.113.0', 24],   // documentation
  ['224.0.0.0', 4],      // multicast
  ['240.0.0.0', 4],      // reserved, includes broadcast
];

// strict dotted-quad, each part 0-255, no leading zeros
const V4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export function isIPv4(text) {
  return typeof text === 'string' && V4_RE.test(text);
}

function v4ToInt(ip) {
  return ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
}

export function isBlockedIPv4(ip) {
  if (!isIPv4(ip)) return true; // anything we can't read is treated as unsafe
  const n = v4ToInt(ip);
  return BLOCKED_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) === (v4ToInt(base) & mask);
  });
}

// Turns any valid IPv6 text into 8 numbers. Returns null if it isn't valid.
export function parseIPv6(text) {
  if (typeof text !== 'string' || text.length > 45) return null;
  let s = text.toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (s.includes('%')) return null; // zone ids aren't allowed

  // an IPv4 tail, as in ::ffff:1.2.3.4
  let tail = [];
  const lastColon = s.lastIndexOf(':');
  const maybeV4 = s.slice(lastColon + 1);
  if (maybeV4.includes('.')) {
    if (!isIPv4(maybeV4)) return null;
    const n = v4ToInt(maybeV4);
    tail = [n >>> 16, n & 0xffff];
    s = s.slice(0, lastColon + 1) + '0'; // placeholder, removed below
  }

  const halves = s.split('::');
  if (halves.length > 2) return null;
  const toGroups = (part) => (part === '' ? [] : part.split(':'));
  const head = toGroups(halves[0]);
  const rest = halves.length === 2 ? toGroups(halves[1]) : [];
  if (tail.length) {
    // drop the placeholder group we added
    if (halves.length === 2) rest.pop(); else head.pop();
  }
  const valid = (g) => /^[0-9a-f]{1,4}$/.test(g);
  if (![...head, ...rest].every(valid)) return null;

  const needed = 8 - tail.length;
  let groups;
  if (halves.length === 2) {
    const fill = needed - head.length - rest.length;
    if (fill < 1) return null;
    groups = [...head, ...Array(fill).fill('0'), ...rest];
  } else {
    if (head.length !== needed) return null;
    groups = head;
  }
  return [...groups.map((g) => parseInt(g, 16)), ...tail];
}

export function isIPv6(text) {
  return parseIPv6(text) !== null;
}

export function isBlockedIPv6(text) {
  const g = parseIPv6(text);
  if (!g) return true;
  const v4From = (hi, lo) => `${hi >>> 8}.${hi & 255}.${lo >>> 8}.${lo & 255}`;
  const allZero = (from, to) => g.slice(from, to).every((x) => x === 0);

  if (g.every((x) => x === 0)) return true;                       // ::
  if (allZero(0, 7) && g[7] === 1) return true;                    // ::1
  if (allZero(0, 5) && g[5] === 0xffff) return isBlockedIPv4(v4From(g[6], g[7])); // ::ffff:v4
  if (allZero(0, 6)) return true;                                  // old ::v4 form
  if (g[0] === 0x64 && g[1] === 0xff9b) return isBlockedIPv4(v4From(g[6], g[7])); // NAT64
  if ((g[0] & 0xfe00) === 0xfc00) return true;                     // fc00::/7 private
  if ((g[0] & 0xffc0) === 0xfe80) return true;                     // fe80::/10 link-local
  if ((g[0] & 0xff00) === 0xff00) return true;                     // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;             // documentation
  if (g[0] === 0x2002) return true;                                // 6to4 can hide any v4
  if (g[0] === 0x0100 && allZero(1, 4)) return true;               // discard prefix
  if (g[0] === 0x2001 && g[1] === 0) return true;                  // Teredo can hide any v4
  return false;
}

// True if the text is any kind of IP address
export function isIpLiteral(text) {
  return isIPv4(text) || isIPv6(text);
}

// One call for either kind
export function isBlockedIp(text) {
  if (isIPv4(text)) return isBlockedIPv4(text);
  if (isIPv6(text)) return isBlockedIPv6(text);
  return true;
}
