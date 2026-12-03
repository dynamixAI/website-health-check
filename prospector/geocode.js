// Turns a place name like "Wigan" into a map bounding box, using OSM's free Nominatim.
// Country-aware: pass country "gb" for the UK (default), "us" for the United States.

import { USER_AGENT } from '../src/lib/safe-fetch.js';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';

// { place, bbox: [south, west, north, east], lat, lon }, or null if not found
export async function geocode(place, { country = 'gb', fetchImpl = fetch } = {}) {
  const params = new URLSearchParams({ q: place, format: 'json', limit: '1' });
  if (country) params.set('countrycodes', country);
  let res;
  try {
    res = await fetchImpl(`${NOMINATIM}?${params}`, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) return null;
  const top = data[0];
  // Nominatim gives the box as [south, north, west, east]; Overpass wants [south, west, north, east]
  const bb = (top.boundingbox || []).map(Number);
  if (bb.length !== 4 || bb.some(Number.isNaN)) return null;
  const [south, north, west, east] = bb;
  return { place: top.display_name, bbox: [south, west, north, east], lat: Number(top.lat), lon: Number(top.lon) };
}
