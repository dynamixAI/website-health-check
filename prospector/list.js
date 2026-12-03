// Lists businesses in a place from OpenStreetMap: a first look at what the finder sees.
//   node prospector/list.js "Wigan"
//   node prospector/list.js "Wigan" --with-site        only ones that list a website
//   node prospector/list.js "Boston" --country us      (for the US)

import { geocode } from './geocode.js';
import { findBusinesses } from './find-osm.js';

const args = process.argv.slice(2);
const place = args.filter((a) => !a.startsWith('--'))[0];
const needWebsite = args.includes('--with-site');
const ci = args.indexOf('--country');
const country = ci !== -1 ? args[ci + 1] : 'gb';

if (!place) {
  console.error('Usage: node prospector/list.js "Place name" [--with-site] [--country gb]');
  process.exit(1);
}

const area = await geocode(place, { country });
if (!area) {
  console.error(`Couldn't find "${place}". Try a larger or more exact place name.`);
  process.exit(1);
}
console.log(`Area: ${area.place}\n`);

const businesses = await findBusinesses(area.bbox, { needWebsite });
if (!businesses) {
  console.error("OpenStreetMap didn't answer. Wait a minute and try again.");
  process.exit(1);
}

const withSite = businesses.filter((b) => b.website).length;
console.log(`Found ${businesses.length} businesses, ${withSite} with a website listed.\n`);
for (const b of businesses.slice(0, 40)) {
  console.log(`${b.name}  [${b.kind}]  ${b.website || 'no site'}  ${b.phone || ''}`.trim());
}
if (businesses.length > 40) console.log(`... and ${businesses.length - 40} more`);
