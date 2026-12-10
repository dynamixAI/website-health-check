// Finds businesses from Google Places (New) - the finder's single source.
// Returns the same business shape qualify() expects, so qualify does the site
// check, scoring and email crawl itself. The key is the user's own, stored on
// their machine and passed in here.

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';

// the fields we ask Google for; this header is required or the call is rejected
const FIELD_MASK = [
  'places.displayName',
  'places.formattedAddress',
  'places.websiteUri',
  'places.nationalPhoneNumber',
  'places.rating',
  'places.userRatingCount',
  'places.primaryType',
  'places.businessStatus',
  'places.location',
  'nextPageToken',
].join(',');

// pull a clean http(s) URL out of a messy value (no scheme, stray characters)
function cleanUrl(raw) {
  const s = (raw || '').trim();
  const m = s.match(/https?:\/\/[^\s)\]]+/i);
  if (m) return m[0];
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(s)) return `https://${s.replace(/^\/+/, '')}`;
  return '';
}

// one Places record -> our business shape (same keys the checker expects)
function toBusiness(p) {
  const name = ((p.displayName && p.displayName.text) || '').trim();
  if (!name) return null;
  // skip anything Google marks as permanently closed: not a live lead
  if (p.businessStatus === 'CLOSED_PERMANENTLY') return null;
  const loc = p.location || {};
  return {
    name,
    website: cleanUrl(p.websiteUri || ''),
    phone: (p.nationalPhoneNumber || '').trim(),
    email: '',                 // Places never returns email; qualify crawls the site for it
    address: (p.formattedAddress || '').trim(),
    postcode: '',
    lat: loc.latitude ?? null,
    lon: loc.longitude ?? null,
    kind: (p.primaryType || '').replace(/_/g, ' '),
  };
}

// one page of results. Returns { places, token }, or { authError: true } when the
// key is wrong or not allowed, or null for any other failure.
async function fetchPage(query, key, pageToken, fetchImpl) {
  const body = { textQuery: query, pageSize: 20 };
  if (pageToken) body.pageToken = pageToken;
  let res;
  try {
    res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    return null;
  }
  if (!res.ok) {
    // 400/401/403 almost always mean the key is wrong, disabled or restricted
    if (res.status === 400 || res.status === 401 || res.status === 403) return { authError: true };
    return null;
  }
  const data = await res.json().catch(() => null);
  if (!data) return null;
  return {
    places: Array.isArray(data.places) ? data.places : [],
    token: data.nextPageToken || '',
  };
}

// Finds businesses for a trade in an area. `region` ("UK"/"USA") is appended to
// the query so Places lands in the right country. Returns the de-duped list, the
// string 'auth' if the key was rejected, or null if Google didn't answer.
export async function findBusinessesPlaces(area, { trade = '', region = '', key = '', limit = 40, fetchImpl = fetch } = {}) {
  if (!key) return 'auth';
  // "plumber in Richmond, VA, USA"
  const where = [area, region].filter(Boolean).join(', ');
  const query = [trade, trade ? 'in' : '', where].filter(Boolean).join(' ').trim() || where;
  const seen = new Set();
  const out = [];
  let token = '';
  for (let page = 0; page < 3; page += 1) {
    // a fresh nextPageToken takes a moment to become valid, so wait before paging
    if (page > 0) await new Promise((r) => setTimeout(r, 2000));
    const got = await fetchPage(query, key, token, fetchImpl);
    if (!got) return out.length ? out : null;
    if (got.authError) return out.length ? out : 'auth';
    for (const p of got.places) {
      const b = toBusiness(p);
      if (!b) continue;
      const dedupe = `${b.name}|${b.website}`.toLowerCase();
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      out.push(b);
    }
    token = got.token;
    if (!token || out.length >= limit) break;
  }
  return out;
}
