// Local store for the prospector's outreach data, kept in the browser
// (chrome.storage.local) on the user's own machine. Today it quietly saves each draft
// into an outbox, and holds the do-not-contact and contacted lists.
//
// It's also the groundwork for sending/scheduling later, with no UI yet:
//   - a draft is saved with status 'draft'
//   - a future "send" step will mark chosen drafts 'queued'
//   - a future sender (e.g. the user's own Gmail) will read getQueued(), send each,
//     and call markStatus(id, 'sent'); it will skip anyone isSuppressed() or
//     hasBeenContacted(), and call recordContacted() after sending
// Nothing here sends anything or runs on a schedule yet.

const OUTBOX = 'outbox';         // drafts written, to review/send later
const DNC = 'doNotContact';      // emails/domains never to contact
const CONTACTED = 'contacted';   // who has been contacted, so no one is hit twice
const MAX_OUTBOX = 500;          // keep the store from growing without bound

// lower-case, trim, drop a leading mailto:
function tidy(s) {
  return String(s || '').trim().toLowerCase().replace(/^mailto:/, '');
}

// the domain of a url or an email, without a leading www.
function domainOf(value) {
  const v = tidy(value);
  if (!v) return '';
  if (v.includes('@')) return (v.split('@')[1] || '').replace(/^www\./, '');
  try {
    return new URL(v.startsWith('http') ? v : `http://${v}`).hostname.replace(/^www\./, '');
  } catch {
    return v.replace(/^www\./, '').split('/')[0];
  }
}

// the keys a lead is known by: its email (if any) and its website domain
export function leadKeys(lead) {
  const keys = new Set();
  if (lead.email) { keys.add(tidy(lead.email)); const d = domainOf(lead.email); if (d) keys.add(d); }
  if (lead.website) { const d = domainOf(lead.website); if (d) keys.add(d); }
  return [...keys];
}

async function get(name, fallback) {
  const got = await chrome.storage.local.get(name);
  return got[name] === undefined ? fallback : got[name];
}
async function set(name, value) {
  await chrome.storage.local.set({ [name]: value });
}

// --- do-not-contact ----------------------------------------------------------

export async function isSuppressed(lead) {
  const list = new Set(await get(DNC, []));
  return leadKeys(lead).some((k) => list.has(k));
}
export async function addDoNotContact(key) {
  const list = new Set(await get(DNC, []));
  list.add(tidy(key).replace(/^www\./, ''));
  await set(DNC, [...list]);
}

// --- contacted log -----------------------------------------------------------

export async function recordContacted(lead, how = 'drafted') {
  const log = await get(CONTACTED, []);
  log.push({ key: leadKeys(lead)[0] || '', name: lead.name || '', date: new Date().toISOString().slice(0, 10), how });
  await set(CONTACTED, log);
}
export async function hasBeenContacted(lead) {
  const log = await get(CONTACTED, []);
  const keys = new Set(leadKeys(lead));
  return log.some((e) => keys.has(e.key));
}

// --- outbox (saved drafts; the seam for future sending) ----------------------

export async function saveDraft(lead, email) {
  const box = await get(OUTBOX, []);
  box.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    key: leadKeys(lead)[0] || '',
    name: lead.name || '',
    website: lead.website || '',
    email,                        // the drafted message
    status: 'draft',              // future: 'queued' -> sender -> 'sent'
    createdAt: new Date().toISOString(),
  });
  // keep only the most recent, so the store doesn't grow forever
  await set(OUTBOX, box.slice(-MAX_OUTBOX));
}
export async function listOutbox() {
  return get(OUTBOX, []);
}

// a future sender reads these, sends each, then marks it 'sent'
export async function getQueued() {
  return (await get(OUTBOX, [])).filter((d) => d.status === 'queued');
}
export async function markStatus(id, status) {
  const box = await get(OUTBOX, []);
  const item = box.find((d) => d.id === id);
  if (!item) return;
  item.status = status;
  if (status === 'sent') item.sentAt = new Date().toISOString();
  await set(OUTBOX, box);
}
