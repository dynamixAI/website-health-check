// Drafts outreach emails for the best leads in a saved run, and saves them to read.
//   node prospector/draft-leads.js prospector/leads/wigan-2026-12-03.json
//   node prospector/draft-leads.js <file> --limit 10 --town Wigan --model gemini-flash
//   add --log to record each drafted business in the contacted log
// Only drafts the actionable leads (site-error, problems, social-only); the
// verify-first ones (dead-domain, unreachable) are left for you to check by hand.
// Skips anyone on the do-not-contact list and anyone already in the contacted log.
// Each lead's email is checked for deliverability, and flagged in the draft if it may bounce.

import { readFileSync, writeFileSync } from 'node:fs';
import { loadKey, listModels, pickModel, draftEmail } from './draft.js';
import { loadDoNotContact, loadContacted, matches, recordContacted } from './suppress.js';
import { verifyEmail } from './verify-email.js';

const args = process.argv.slice(2);
const file = args.filter((a) => !a.startsWith('--'))[0];
const val = (flag, def) => (args.indexOf(flag) !== -1 ? args[args.indexOf(flag) + 1] : def);
const has = (flag) => args.includes(flag);
const limit = Math.max(1, Number(val('--limit', '15')) || 15);
const town = val('--town', '');
const alsoLog = has('--log');

if (!file) { console.error('Usage: node prospector/draft-leads.js <leads json> [--limit 15] [--town Wigan] [--log]'); process.exit(1); }

const key = loadKey();
if (!key) { console.error('No Gemini key found. Save it to prospector/.env first.'); process.exit(1); }

const DRAFTABLE = new Set(['site-error', 'problems', 'social-only']);
const all = JSON.parse(readFileSync(file, 'utf8')).filter((l) => DRAFTABLE.has(l.leadType));

// drop anyone we must not contact, or have already contacted
const dnc = loadDoNotContact();
const done = loadContacted();
const skipped = [];
const kept = [];
for (const l of all) {
  if (matches(l, dnc)) { skipped.push(`${l.name} (do-not-contact)`); continue; }
  if (matches(l, done)) { skipped.push(`${l.name} (already contacted)`); continue; }
  kept.push(l);
}
if (skipped.length) console.error(`Skipping ${skipped.length}: ${skipped.join(', ')}`);

const leads = kept.slice(0, limit);
if (leads.length === 0) { console.error('No draftable leads left after the lists.'); process.exit(0); }

let model = val('--model', '') || pickModel(await listModels(key));
if (!model) { console.error('Could not find a usable model for this key.'); process.exit(1); }
console.error(`Using model: ${model}. Drafting ${leads.length} emails...`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
for (let i = 0; i < leads.length; i += 1) {
  const l = leads[i];
  let email = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      email = await draftEmail(l, { key, model, town, sender: 'Pius' });
      break;
    } catch (e) {
      if (e.useModel && e.useModel !== model) { console.error(`  switching model to ${e.useModel}`); model = e.useModel; continue; }
      if (e.status === 429 && attempt === 0) { console.error('  rate limit, waiting 30s...'); await sleep(30_000); continue; }
      email = `(draft failed: ${e.message})`;
    }
  }
  // check the address can actually receive mail, so you don't send to a bouncer
  if (l.email) { const v = await verifyEmail(l.email); l.emailOk = v.ok; l.emailReason = v.reason; }
  out.push({ l, email });
  // only log it if a draft was actually written and --log was asked for
  if (alsoLog && !email.startsWith('(draft failed')) recordContacted(l, { town, how: 'drafted' });
  console.error(`  ${i + 1}/${leads.length} ${l.name}`);
  await sleep(4000); // stay under the free rate limit
}

const block = ({ l, email }) => {
  const emailCell = l.email
    ? `Email: ${l.email}${l.emailOk === false ? `  (likely to bounce: ${l.emailReason}, find another)` : l.emailOk ? '  (deliverable)' : ''}`
    : '';
  const contact = [l.phone && `Phone: ${l.phone}`, emailCell].filter(Boolean).join('   ') || 'No contact found yet, look it up';
  const flag = l.verify ? '  **CHECK THEY ARE STILL TRADING FIRST**' : '';
  return `## ${l.name}  (${l.leadType})${flag}\n${l.website || ''}\n${contact}\nWhy: ${l.reason}\n\n${email}`;
};
const outFile = file.replace(/\.json$/, '-drafts.md');
writeFileSync(outFile, `# Outreach drafts\n\nRead each draft before you send it, and check it reads right and is true. Anything marked "check first" needs a quick look before you contact them.\n\n${out.map(block).join('\n\n---\n\n')}\n`);
console.log(`\nSaved ${out.length} drafts to ${outFile}`);
