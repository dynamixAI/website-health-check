// Records a run's leads in the contacted log, so they won't be drafted again.
// Run this after you've actually sent that run's emails:
//   node prospector/mark-sent.js prospector/leads/wigan-2026-12-03.json --town Wigan
// Mirrors draft-leads.js: same draftable leads, same skipping, same limit, so the
// log matches what you sent. Sends nothing itself.

import { readFileSync } from 'node:fs';
import { loadDoNotContact, loadContacted, matches, recordContacted } from './suppress.js';

const args = process.argv.slice(2);
const file = args.filter((a) => !a.startsWith('--'))[0];
const val = (flag, def) => (args.indexOf(flag) !== -1 ? args[args.indexOf(flag) + 1] : def);
const limit = Math.max(1, Number(val('--limit', '15')) || 15);
const town = val('--town', '');

if (!file) { console.error('Usage: node prospector/mark-sent.js <leads json> [--limit 15] [--town Wigan]'); process.exit(1); }

const DRAFTABLE = new Set(['site-error', 'problems', 'social-only']);
const all = JSON.parse(readFileSync(file, 'utf8')).filter((l) => DRAFTABLE.has(l.leadType));

// same order as the drafter: drop the lists first, then take the limit
const dnc = loadDoNotContact();
const done = loadContacted();
const batch = all.filter((l) => !matches(l, dnc) && !matches(l, done)).slice(0, limit);

for (const l of batch) recordContacted(l, { town, how: 'sent' });
console.log(`Marked ${batch.length} as sent in prospector/leads/contacted.csv`);
