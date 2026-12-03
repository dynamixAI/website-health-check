// A do-not-contact list and a log of who we've already emailed.
// Both live as plain CSV under prospector/leads/ so you can open and edit them.
// Read before drafting: never draft to anyone on the do-not-contact list, and
// skip anyone already in the contacted log so no business gets hit twice.

import { readFileSync, appendFileSync, writeFileSync, existsSync } from 'node:fs';

export const DNC_FILE = 'prospector/leads/do-not-contact.csv';
export const LOG_FILE = 'prospector/leads/contacted.csv';

// lower-case, trim, drop a leading mailto:
function tidy(s) {
  return String(s || '').trim().toLowerCase().replace(/^mailto:/, '');
}

// the domain of a url or an email, without a leading www.
export function domainOf(value) {
  const v = tidy(value);
  if (!v) return '';
  if (v.includes('@')) return (v.split('@')[1] || '').replace(/^www\./, '');
  try {
    const u = new URL(v.startsWith('http') ? v : `http://${v}`);
    return u.hostname.replace(/^www\./, '');
  } catch {
    return v.replace(/^www\./, '').split('/')[0];
  }
}

// the keys a lead is known by: its email (if any) and its website domain.
// a match on either one counts.
export function leadKeys(lead) {
  const keys = new Set();
  if (lead.email) { keys.add(tidy(lead.email)); const d = domainOf(lead.email); if (d) keys.add(d); }
  if (lead.website) { const d = domainOf(lead.website); if (d) keys.add(d); }
  return keys;
}

// read a CSV into a Set of keys from the first column; skip header and blank lines
function loadKeysFrom(path) {
  const set = new Set();
  if (!existsSync(path)) return set;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const first = (line.split(',')[0] || '').replace(/^"|"$/g, '');
    const key = tidy(first).replace(/^www\./, '');
    if (!key || key === 'email' || key === 'domain' || key === 'key') continue; // header row
    set.add(key);
  }
  return set;
}

export function loadDoNotContact(path = DNC_FILE) { return loadKeysFrom(path); }
export function loadContacted(path = LOG_FILE) { return loadKeysFrom(path); }

// true if any of the lead's keys is in the set
export function matches(lead, set) {
  for (const k of leadKeys(lead)) if (set.has(k)) return true;
  return false;
}

// append one row to the contacted log, creating it with a header if new.
// how = 'drafted' or 'sent'; date is today.
export function recordContacted(lead, { town = '', how = 'drafted', path = LOG_FILE } = {}) {
  const key = [...leadKeys(lead)][0] || '';
  const cells = [key, lead.name || '', town, new Date().toISOString().slice(0, 10), how];
  const row = cells.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',');
  if (!existsSync(path)) writeFileSync(path, 'key,business,town,date,how\n');
  appendFileSync(path, `${row}\n`);
}
