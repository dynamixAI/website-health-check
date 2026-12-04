// Finds businesses in an area from OpenStreetMap, free and worldwide.
// Returns each business with whatever contact details OSM holds: name, website,
// phone and address. The checker decides later which of them are leads.
// Country-agnostic: it takes a bounding box, so it works anywhere, not just the UK.
// Browser build: no user-agent header (browsers set their own and forbid changing it).

// public Overpass servers; any one can be busy, so we shuffle and fall through them
const SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
];

// a shuffled copy, so load spreads across mirrors instead of always hitting the first
function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// tags where almost every record is a real business
const CORE_TAGS = ['shop', 'craft', 'office', 'healthcare'];
// "amenity" covers a lot that isn't a business, so we keep only these kinds
const AMENITY_KINDS = new Set([
  'restaurant', 'cafe', 'fast_food', 'pub', 'bar', 'pharmacy', 'dentist',
  'veterinary', 'clinic', 'doctors', 'childcare', 'driving_school', 'fuel', 'bank',
]);
// "tourism" is mostly parks, artwork and signs, so we keep only places that take bookings
const TOURISM_KINDS = new Set([
  'hotel', 'guest_house', 'motel', 'hostel', 'bed_and_breakfast', 'apartment', 'chalet', 'caravan_site',
]);
// every tag we ask OpenStreetMap for; the kinds above are filtered back out after
const QUERY_TAGS = [...CORE_TAGS, 'amenity', 'tourism'];

// Builds the Overpass query for a bounding box.
// bbox is [south, west, north, east]. needWebsite keeps only businesses that
// already list a website (for checking sites); leave it off to also get the
// businesses with none (those are "build them a site" leads).
export function buildQuery(bbox, { needWebsite = false, trade = '' } = {}) {
  const area = bbox.join(',');
  const web = needWebsite ? '["website"]' : '';
  // a trade filter: keep letters, numbers and spaces so it's safe in the regex
  const t = String(trade || '').toLowerCase().replace(/[^a-z0-9 ]+/g, '').trim();
  if (t) {
    // match the trade in a tag's value (shop=plumber, craft=plumber...) or in the name
    const tagLines = QUERY_TAGS.map((tag) => `  nwr["${tag}"~"${t}",i]["name"]${web}(${area});`).join('\n');
    const nameLine = `  nwr["name"~"${t}",i]${web}(${area});`;
    return `[out:json][timeout:60];\n(\n${tagLines}\n${nameLine}\n);\nout tags center 2000;`;
  }
  const lines = QUERY_TAGS.map((tag) => `  nwr["${tag}"]["name"]${web}(${area});`).join('\n');
  return `[out:json][timeout:60];\n(\n${lines}\n);\nout tags center 3000;`;
}

// is this OSM record a business we'd sell to?
function isBusiness(t) {
  if (CORE_TAGS.some((k) => t[k])) return true;
  if (t.amenity && AMENITY_KINDS.has(t.amenity)) return true;
  if (t.tourism && TOURISM_KINDS.has(t.tourism)) return true;
  return false;
}

// pulls a clean URL out of a messy OSM website value (some have markdown or no scheme)
export function cleanUrl(raw) {
  const s = (raw || '').trim();
  const m = s.match(/https?:\/\/[^\s)\]]+/i);
  if (m) return m[0];
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(s)) return `https://${s.replace(/^\/+/, '')}`;
  return '';
}

// one OSM record -> our tidy business shape, or null if it isn't a business we want
export function toBusiness(el) {
  const t = el.tags || {};
  if (!isBusiness(t)) return null;
  if (t.brand || t['brand:wikidata']) return null; // skip chains; they aren't our customers
  const addr = [t['addr:housenumber'], t['addr:street'], t['addr:city'], t['addr:postcode']]
    .filter(Boolean).join(', ');
  return {
    name: (t.name || '').trim(),
    website: cleanUrl(t.website || t['contact:website']),
    phone: (t.phone || t['contact:phone'] || '').trim(),
    email: (t.email || t['contact:email'] || '').trim(),
    address: addr,
    postcode: t['addr:postcode'] || '',
    lat: el.lat ?? (el.center && el.center.lat) ?? null,
    lon: el.lon ?? (el.center && el.center.lon) ?? null,
    kind: t.shop || t.craft || t.office || t.healthcare || t.amenity || t.tourism || '',
  };
}

// Overpass sometimes answers 200 with an empty list and a "rate_limited" or
// "timed out" note instead of data; that's a miss, not a real empty result.
const BUSY = /rate_limited|timed out|runtime error/i;

async function tryOnce(query, fetchImpl) {
  for (const url of shuffled(SERVERS)) {
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (!Array.isArray(data.elements)) continue;
      if (data.elements.length === 0 && BUSY.test(data.remark || '')) continue;
      return data.elements;
    } catch {
      // try the next server
    }
  }
  return null;
}

async function run(query, fetchImpl) {
  // a few rounds through the mirrors, waiting a little longer each time they're all busy
  const waits = [0, 3000, 6000];
  for (const wait of waits) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const got = await tryOnce(query, fetchImpl);
    if (got) return got;
  }
  return null;
}

// Returns a de-duplicated list of businesses in the box, or null if OSM didn't answer.
export async function findBusinesses(bbox, { needWebsite = false, trade = '', fetchImpl = fetch } = {}) {
  const elements = await run(buildQuery(bbox, { needWebsite, trade }), fetchImpl);
  if (!elements) return null;
  const seen = new Set();
  const out = [];
  for (const el of elements) {
    const b = toBusiness(el);
    if (!b || !b.name) continue;
    const key = `${b.name}|${b.website}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(b);
  }
  return out;
}
