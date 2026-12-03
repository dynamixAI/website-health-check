// Finds every business in a place, qualifies each one, and saves a ranked list of leads.
//   node prospector/run.js "Wigan"
//   node prospector/run.js "Wigan" --has-site      only businesses that list a website
//   node prospector/run.js "Boston" --country us
//   node prospector/run.js "Wigan" --workers 4     gentler on the sites
// Leads are saved under prospector/leads/ as a .csv (for Sheets) and a .json (for the
// drafting step later). That folder is not committed; it's business contact data.

import { writeFileSync, mkdirSync } from 'node:fs';
import { geocode } from './geocode.js';
import { findBusinesses } from './find-osm.js';
import { qualify } from './qualify.js';

const args = process.argv.slice(2);
const place = args.filter((a) => !a.startsWith('--'))[0];
const hasSiteOnly = args.includes('--has-site');
const val = (flag, def) => (args.indexOf(flag) !== -1 ? args[args.indexOf(flag) + 1] : def);
const country = val('--country', 'gb');
const workers = Math.max(1, Number(val('--workers', '6')) || 6);

if (!place) {
  console.error('Usage: node prospector/run.js "Place name" [--has-site] [--country gb] [--workers 6]');
  process.exit(1);
}

const area = await geocode(place, { country });
if (!area) {
  console.error(`Couldn't find "${place}". Try a larger or more exact place name.`);
  process.exit(1);
}
console.error(`Area: ${area.place}`);

const businesses = await findBusinesses(area.bbox, { needWebsite: hasSiteOnly });
if (!businesses) {
  console.error("OpenStreetMap didn't answer. Wait a minute and try again.");
  process.exit(1);
}
console.error(`Found ${businesses.length} businesses. Checking their sites...`);

// qualify a few at a time, so we're gentle on the websites
const leads = [];
let done = 0;
const queue = [...businesses];
await Promise.all(Array.from({ length: workers }, async () => {
  for (let b = queue.shift(); b; b = queue.shift()) {
    try {
      const lead = await qualify(b);
      if (lead) leads.push(lead);
    } catch {
      // skip a business that errored, keep going
    }
    done += 1;
    if (done % 25 === 0) console.error(`checked ${done}/${businesses.length}`);
  }
}));

leads.sort((a, b) => b.score - a.score);

// save the leads: a CSV to work down, and the full JSON for drafting later
mkdirSync('prospector/leads', { recursive: true });
const slug = place.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const stamp = new Date().toISOString().slice(0, 10);
const base = `prospector/leads/${slug}-${stamp}`;
writeFileSync(`${base}.json`, JSON.stringify(leads, null, 2));

const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const header = ['name', 'lead', 'verify', 'why', 'score', 'phone', 'email', 'website', 'address', 'findings'];
const rows = leads.map((l) => [
  l.name, l.leadType, l.verify ? 'check first' : '', l.reason, l.score, l.phone, l.email, l.website, l.address,
  (l.findings || []).map((f) => f.title).join('; '),
].map(cell).join(','));
writeFileSync(`${base}.csv`, [header.map(cell).join(','), ...rows].join('\n'));

// summary to the screen
const byType = leads.reduce((m, l) => ({ ...m, [l.leadType]: (m[l.leadType] || 0) + 1 }), {});
console.log(`\n${leads.length} leads from ${businesses.length} businesses in ${place}`);
console.log(byType, '\n');
for (const l of leads.slice(0, 20)) {
  const flag = l.verify ? ' (check first)' : '';
  console.log(`${String(l.score).padStart(4)}  ${l.leadType.padEnd(12)} ${(l.name || '').slice(0, 26).padEnd(27)} ${l.reason}${flag}`);
}
console.log(`\nSaved ${leads.length} leads to ${base}.csv`);
