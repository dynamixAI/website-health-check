// Qualifies a single business by its website, to see how the tool reads it.
//   node prospector/one.js firedwokwigan.co.uk
//   node prospector/one.js "https://just-eat.co.uk/restaurants-x"

import { qualify } from './qualify.js';

const input = process.argv[2];
if (!input) {
  console.error('Usage: node prospector/one.js <website>');
  process.exit(1);
}
const website = /^https?:\/\//.test(input) ? input : `https://${input}`;

const lead = await qualify({ name: input, website });
if (!lead) {
  console.log(`${input}: clean site, not a lead`);
  process.exit(0);
}
console.log(`Lead type: ${lead.leadType}`);
console.log(`Why:       ${lead.reason}`);
console.log(`Score:     ${lead.score}`);
if (lead.email) console.log(`Email:     ${lead.email}`);
if (lead.findings && lead.findings.length) {
  console.log('Found:');
  for (const f of lead.findings) console.log(`  - ${f.title}`);
}
