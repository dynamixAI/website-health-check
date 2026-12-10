// The prospector's app page. Runs entirely on the user's machine:
//   - find leads in an area (Google Places -> check each site -> rank the worst first)
//   - click a lead to see its full report, and draft from there
//   - or check one site on its own
// Uses the same checker engine as the live Website Health Check.

import { findBusinessesPlaces } from './engine/places.js';
import { qualify } from './engine/qualify.js';
import { runChecks } from './engine/orchestrate.js';
import { renderInTab } from './engine/render-tab.js';
import { saveDraft } from './engine/store.js';

// we ask for access to all sites at runtime, not at install, so the install stays clean
const ALL = { origins: ['<all_urls>'] };
const $ = (id) => document.getElementById(id);

// escape anything that came off a fetched page before putting it in the DOM
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// show either the grant prompt or the tool, depending on whether we have access
async function refreshAccess() {
  const ok = await chrome.permissions.contains(ALL);
  $('grant').style.display = ok ? 'none' : 'block';
  $('tool').style.display = ok ? 'block' : 'none';
}

// the request must come from a user click, or Chrome won't show the prompt
$('grant-btn').addEventListener('click', async () => {
  const granted = await chrome.permissions.request(ALL);
  if (granted) refreshAccess();
});

// the Worker endpoint that writes the email, using the owner's AI keys server-side.
// No key lives in the extension; the browser only sends the lead's public findings.
const DRAFT_URL = 'https://check.dynamixai.co.uk/api/draft';

// the leads from the last search, how many were checked, and the area searched
let currentLeads = [];
let checkedCount = 0;
let lastArea = '';
// paging for the leads table: how many rows per page, and which page we're on
let pageSize = 25;   // 0 means "all"
let currentPage = 1;
// which lead the open report popup is showing
let reportLeadIdx = -1;
// set when a search had to stop to ask for the key, so saving the key resumes it
let pendingFind = false;

// --- the Google Places API key -----------------------------------------------
// Kept in this page's own localStorage, so it stays on this computer. It is lightly
// obfuscated (reversible, NOT encryption) so it isn't readable plain text in storage;
// the real protection is the key's own limits in Google Cloud.
const KEY_STORE = 'dynamixai-places-key';
const OBF = 'dynamixai-prospector';   // fixed pad, not a secret - just hides the plain text

// xor each character against the pad, then base64; reverse of decodeKey
function encodeKey(s) {
  let x = '';
  for (let i = 0; i < s.length; i += 1) x += String.fromCharCode(s.charCodeAt(i) ^ OBF.charCodeAt(i % OBF.length));
  try { return btoa(x); } catch { return ''; }
}
function decodeKey(b) {
  let x;
  try { x = atob(b); } catch { return ''; }
  let s = '';
  for (let i = 0; i < x.length; i += 1) s += String.fromCharCode(x.charCodeAt(i) ^ OBF.charCodeAt(i % OBF.length));
  return s;
}
function getPlacesKey() {
  try { return decodeKey(localStorage.getItem(KEY_STORE) || '').trim(); } catch { return ''; }
}
function setPlacesKey(v) {
  try { localStorage.setItem(KEY_STORE, encodeKey((v || '').trim())); } catch { /* storage off */ }
}

// the key popup: shown on the first search, or again if the key is rejected
function openKeyModal(msg) {
  $('key-msg').textContent = msg || "Paste your key once. It's saved on this computer only.";
  $('key-input').value = getPlacesKey();
  $('key-modal').classList.add('show');
  $('key-input').focus();
}
function closeKeyModal() { $('key-modal').classList.remove('show'); }

$('key-save').addEventListener('click', () => {
  const k = $('key-input').value.trim();
  if (!k) return;
  setPlacesKey(k);
  closeKeyModal();
  if (pendingFind) { pendingFind = false; findLeads(); }   // resume the search they started
});
$('key-cancel').addEventListener('click', () => { pendingFind = false; closeKeyModal(); });
$('key-modal').addEventListener('click', (e) => { if (e.target.id === 'key-modal') { pendingFind = false; closeKeyModal(); } });

// add https:// if the user just typed a bare domain
function tidyUrl(raw) {
  const s = (raw || '').trim();
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

// run up to `size` jobs at once over a list, keeping results in order
async function pool(items, worker, size = 6) {
  const out = [];
  let i = 0;
  async function next() {
    while (i < items.length) {
      const idx = i;
      i += 1;
      out[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, next));
  return out;
}

// --- the loading overlay -----------------------------------------------------
// a dim scrim over the page, with the glossy ring (loader-ring.js) and a worker.
// the ring spins while we wait, then lights up as the percentage climbs.

let ringMounted = false;

// mount the ring into its canvas the first time we need it
function ensureRing() {
  if (ringMounted) return;
  ringMounted = true;
  if (window.LoaderRing) window.LoaderRing.mount($('load-canvas'));
}
function showOverlay() {
  ensureRing();
  $('load-overlay').classList.add('show');
}
// the status line inside the overlay (which stage we're on)
function loadStage(text) { $('load-stage').textContent = text; }

// while we wait on a stage we can't measure: ring whole, pick tapping, no number
function barIndeterminate() {
  showOverlay();
  $('load-pct').textContent = '';
  if (window.LoaderRing) window.LoaderRing.spin();
}
// chip the ring away as the percentage climbs, for the checking stage
function barProgress(frac) {
  const f = Math.max(0, Math.min(1, frac));
  showOverlay();
  $('load-pct').textContent = `${Math.round(f * 100)}%`;
  if (window.LoaderRing) window.LoaderRing.setProgress(f);
}
function barHide() {
  $('load-overlay').classList.remove('show');
  if (window.LoaderRing) window.LoaderRing.stop();
}

// --- find leads in an area ---------------------------------------------------

$('find-btn').addEventListener('click', findLeads);
$('area').addEventListener('keydown', (e) => { if (e.key === 'Enter') findLeads(); });

async function findLeads() {
  const area = $('area').value.trim();
  if (!area) return;
  const trade = $('trade').value.trim();
  if (!trade) { $('find-status').textContent = 'Enter a business type, e.g. plumber.'; return; }
  // the finder needs the key; on the first run, ask for it then resume
  const key = getPlacesKey();
  if (!key) {
    pendingFind = true;
    openKeyModal('First, paste your Google Places API key. Saved on this computer only.');
    return;
  }
  lastArea = area;
  const limit = Math.max(1, Number($('limit').value) || 40);
  const region = $('country').value.trim();
  $('leads').innerHTML = '';
  $('find-status').textContent = '';
  barIndeterminate();
  loadStage(trade ? `Looking up ${trade}s in ${area}...` : `Looking up businesses in ${area}...`);

  const found = await findBusinessesPlaces(area, { trade, region, key, limit });
  // key was rejected: ask for it again and resume on save
  if (found === 'auth') {
    barHide();
    pendingFind = true;
    openKeyModal('That key was rejected. Check it and paste it again.');
    return;
  }
  if (!found) { $('find-status').textContent = "Google Places didn't answer, try again in a moment."; barHide(); return; }
  if (found.length === 0) { $('find-status').textContent = 'No businesses found there.'; barHide(); return; }

  const batch = found.slice(0, limit);
  let done = 0;
  loadStage(`Checking ${batch.length} businesses...`);
  barProgress(0);
  const results = await pool(batch, async (b) => {
    let lead = null;
    try { lead = await qualify(b); } catch { /* a business that errored out isn't a lead */ }
    done += 1;
    loadStage(`Checked ${done}/${batch.length}...`);
    barProgress(done / batch.length);
    return lead;
  }, 6);

  barHide();
  const leads = results.filter(Boolean).sort((a, b) => b.score - a.score);
  renderLeads(leads, batch.length);
}

function renderLeads(leads, checked) {
  currentLeads = leads;
  checkedCount = checked;
  currentPage = 1;
  $('draft-out').innerHTML = '';
  if (!leads.length) {
    $('filters').style.display = 'none';
    $('pager').style.display = 'none';
    $('find-status').textContent = `Checked ${checked}, found 0 leads`;
    $('leads').innerHTML = '<p>No leads - the sites all looked fine.</p>';
    return;
  }
  // build the type dropdown from the types we actually found
  const types = [...new Set(leads.map((l) => l.leadType))].sort();
  $('f-type').innerHTML = `<option value="">All types</option>${types.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}`;
  $('filters').style.display = '';
  applyFilters();
}

// one table row for a lead; i is its index in the full list, so Draft/click still map
function rowHtml(l, i) {
  const site = l.website ? `<a href="${esc(l.website)}" target="_blank" rel="noopener">link</a>` : '';
  const flag = l.verify ? ' !' : '';
  return `<tr data-row="${i}">
    <td>${esc(l.name)}</td>
    <td>${esc(l.leadType)}${flag}</td>
    <td>${esc(l.reason)}</td>
    <td>${site}</td>
    <td>${esc(l.email || l.phone || '')}</td>
    <td><button data-draft="${i}">Draft</button></td>
  </tr>`;
}

// a lead counts as urgent if the site is broken, or a problem site has an urgent issue
function isUrgent(l) {
  if (['site-error', 'dead-domain', 'unreachable'].includes(l.leadType)) return true;
  return (l.urgent || 0) > 0;
}

// does a lead pass the current filter controls?
function matchesFilter(l) {
  const text = $('f-text').value.trim().toLowerCase();
  const type = $('f-type').value;
  if (type && l.leadType !== type) return false;
  if ($('f-urgent').checked && !isUrgent(l)) return false;
  if (text) {
    const hay = `${l.name} ${l.website || ''} ${l.email || ''} ${l.reason || ''}`.toLowerCase();
    if (!hay.includes(text)) return false;
  }
  return true;
}

// redraw the table for the current filters and page, keeping original indices
function applyFilters() {
  // everything matching the filters, with each lead's original index kept
  const matched = [];
  currentLeads.forEach((l, i) => { if (matchesFilter(l)) matched.push([l, i]); });
  const total = matched.length;

  // work out the slice for the current page (pageSize 0 means show all)
  const perPage = pageSize === 0 ? Math.max(1, total) : pageSize;
  const pages = Math.max(1, Math.ceil(total / perPage));
  if (currentPage > pages) currentPage = pages;
  if (currentPage < 1) currentPage = 1;
  const from = (currentPage - 1) * perPage;
  const slice = matched.slice(from, from + perPage);

  const rows = slice.map(([l, i]) => rowHtml(l, i)).join('');
  const n = currentLeads.length;
  const note = total !== n ? ` (${total} match filter)` : '';
  $('find-status').textContent = `Checked ${checkedCount}, found ${n} lead${n === 1 ? '' : 's'}${note}`;

  $('leads').innerHTML = rows
    ? `<div class="leads-scroll"><table><thead><tr>
        <th>Business</th><th>Type</th><th>Why</th><th>Site</th><th>Contact</th><th></th>
      </tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted">Click a row for the full report. ! means check the business is still trading before contacting.</p>`
    : '<p class="muted">No leads match that filter.</p>';

  renderPager(total, pages, from, slice.length);
}

// the Prev / page x of y / Next bar under the table
function renderPager(total, pages, from, count) {
  const pager = $('pager');
  if (!total || pages <= 1) { pager.style.display = 'none'; return; }
  pager.style.display = 'flex';
  $('page-info').textContent = `${from + 1}-${from + count} of ${total}  -  page ${currentPage}/${pages}`;
  $('prev-page').disabled = currentPage <= 1;
  $('next-page').disabled = currentPage >= pages;
}

// turn the leads matching the current filter into a CSV and download it
// (exports the whole filtered set, not just the page on screen)
function exportCsv() {
  const rows = currentLeads.filter(matchesFilter);
  if (!rows.length) return;
  const cols = ['Business', 'Category', 'Lead type', 'Urgent', 'Score', 'Reason',
    'Website', 'Phone', 'Email', 'Address', 'Check first'];
  // quote a value only when it contains a comma, quote or newline
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.join(',')];
  rows.forEach((l) => {
    lines.push([
      l.name, l.kind || '', l.leadType, isUrgent(l) ? 'Yes' : 'No',
      (l.score === undefined || l.score === null) ? '' : l.score, l.reason || '', l.website || '',
      l.phone || '', l.email || '', l.address || '', l.verify ? 'Yes' : 'No',
    ].map(cell).join(','));
  });
  // BOM so Excel reads the UTF-8 correctly
  const blob = new Blob([String.fromCharCode(0xFEFF) + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const area = (lastArea || 'leads').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.href = url;
  a.download = `dynamixai-leads-${area}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
$('export-csv').addEventListener('click', exportCsv);

// changing any filter jumps back to the first page
function onFilterChange() { currentPage = 1; applyFilters(); }
['f-text', 'f-type', 'f-urgent'].forEach((id) => {
  $(id).addEventListener('input', onFilterChange);
  $(id).addEventListener('change', onFilterChange);
});

// how many rows to show per page
$('f-page-size').addEventListener('change', () => {
  pageSize = $('f-page-size').value === 'all' ? 0 : Number($('f-page-size').value);
  currentPage = 1;
  applyFilters();
});

// page controls
$('prev-page').addEventListener('click', () => { currentPage -= 1; applyFilters(); });
$('next-page').addEventListener('click', () => { currentPage += 1; applyFilters(); });

// one delegated listener: Draft button drafts; a link opens the site; the rest of a
// row opens that lead's full report
$('leads').addEventListener('click', (e) => {
  const draftBtn = e.target.closest('button[data-draft]');
  if (draftBtn) { draftLead(Number(draftBtn.dataset.draft), draftBtn); return; }
  if (e.target.closest('a')) return;              // let the Site link do its thing
  const row = e.target.closest('tr[data-row]');
  if (row) openReport(Number(row.dataset.row));
});

// --- the draft request, shared by the row button and the report popup --------

async function requestDraft(lead) {
  const res = await fetch(DRAFT_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      lead: { name: lead.name, kind: lead.kind, website: lead.website, reason: lead.reason, findings: lead.findings },
      town: lastArea,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.email) throw new Error((data && data.error) || `error ${res.status}`);
  return data.email;
}

// draft from a row's Draft button; shows the email under the table
async function draftLead(idx, btn) {
  const lead = currentLeads[idx];
  if (!lead) return;
  btn.disabled = true;
  btn.textContent = 'Drafting...';
  $('draft-out').textContent = `Drafting for ${lead.name}...`;
  try {
    const email = await requestDraft(lead);
    showDraftInto($('draft-out'), email, lead.name);
    saveDraft(lead, email).catch(() => {});   // groundwork: keep the draft in the local outbox
  } catch (err) {
    $('draft-out').textContent = `Couldn't draft that one (${err.message}).`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Draft';
  }
}

// put a draft into an editable box with a copy button
function showDraftInto(target, email, name) {
  target.innerHTML = '';
  if (name) {
    const h = document.createElement('h3');
    h.textContent = `Draft for ${name}`;
    target.append(h);
  }
  const box = document.createElement('textarea');
  box.value = email;
  box.rows = 14;
  const copy = document.createElement('button');
  copy.textContent = 'Copy';
  copy.style.marginTop = '0.5rem';
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(box.value); } catch { box.select(); document.execCommand('copy'); }
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
  });
  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = 'Read it before sending, and check it reads right and is true.';
  target.append(box, copy, note);
}

// --- the full-report popup ---------------------------------------------------

// lead types that have the business's own site to run the full check on
const RUNNABLE = new Set(['problems', 'site-error', 'dead-domain', 'unreachable']);

function showModal() { $('report-modal').classList.add('show'); }
function hideModal() { $('report-modal').classList.remove('show'); reportLeadIdx = -1; }

$('report-close').addEventListener('click', hideModal);
$('report-modal').addEventListener('click', (e) => { if (e.target.id === 'report-modal') hideModal(); });
$('report-draft').addEventListener('click', () => { if (reportLeadIdx >= 0) draftInModal(reportLeadIdx); });

// open the popup and run the full check for one lead
async function openReport(idx) {
  const lead = currentLeads[idx];
  if (!lead) return;
  reportLeadIdx = idx;
  $('report-head').innerHTML = `<h3>${esc(lead.name)}</h3><p class="muted">${esc(lead.website || lead.reason)}</p>`;
  showModal();

  // social-only and no-website leads have no own site to check; just show why
  if (!RUNNABLE.has(lead.leadType) || !lead.website) {
    $('report-body').innerHTML = `<p>${esc(lead.reason)}</p>`;
    return;
  }
  $('report-body').innerHTML = '<p class="muted">Running the full check... (a tab may flash for JavaScript sites)</p>';
  try {
    const url = tidyUrl(lead.website);
    const host = new URL(url).hostname;
    const { report } = await runChecks(host, url, { render: renderInTab });
    // the report could arrive after the user closed the popup or opened another
    if (reportLeadIdx !== idx) return;
    $('report-body').innerHTML = reportHtml(report);
  } catch (err) {
    if (reportLeadIdx === idx) $('report-body').innerHTML = `<p class="muted">Couldn't run the full check (${esc(err.message)}).</p>`;
  }
}

// draft from inside the popup; shows the email in the popup body
async function draftInModal(idx) {
  const lead = currentLeads[idx];
  if (!lead) return;
  const body = $('report-body');
  body.innerHTML = `<p class="muted">Drafting for ${esc(lead.name)}...</p>`;
  try {
    const email = await requestDraft(lead);
    showDraftInto(body, email);
    saveDraft(lead, email).catch(() => {});   // groundwork: keep the draft in the local outbox
  } catch (err) {
    body.innerHTML = `<p class="muted">Couldn't draft that one (${esc(err.message)}).</p>`;
  }
}

// --- check one site ----------------------------------------------------------

$('check-btn').addEventListener('click', run);
$('url').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });

async function run() {
  const url = tidyUrl($('url').value);
  if (!url) return;
  let host;
  try { host = new URL(url).hostname; } catch { $('status').textContent = 'That doesn\'t look like a web address.'; return; }
  $('results').innerHTML = '';
  $('status').textContent = 'Checking...';
  try {
    // the full check: domain, email records, www/http/robots, same as the live tool
    const { report } = await runChecks(host, url, { render: renderInTab });
    $('status').textContent = `Checked ${report.site}`;
    $('results').innerHTML = reportHtml(report);
  } catch (e) {
    $('status').textContent = `Could not check that site (${e.message}).`;
  }
}

// one finding as a card, with its source and fix if present
function findingCard(f) {
  const from = f.from ? `<span class="from">${esc(f.from)}</span>` : '';
  const fix = f.fix ? `<p class="fix"><b>How to fix</b>${esc(f.fix)}</p>` : '';
  return `<article class="finding"><h3>${esc(f.title)}</h3>${from}<p>${esc(f.detail)}</p>${fix}</article>`;
}

// a group of findings (urgent/soon/nice) as a titled section, or '' if empty
function groupSection(cls, title, items) {
  if (!items.length) return '';
  return `<section class="group ${cls}"><div class="label">${esc(title)}</div><div class="findings">${items.map(findingCard).join('')}</div></section>`;
}

// the full report as HTML: findings, what's working, and any notes
function reportHtml(report) {
  const groups = [
    groupSection('urgent', 'Urgent', report.findings.urgent),
    groupSection('soon', 'Fix soon', report.findings.soon),
    groupSection('nice', 'Nice to have', report.findings.nice),
  ].join('');
  const good = (report.good && report.good.length)
    ? `<section class="group good"><div class="label">What's working</div><ul class="good-list">${report.good.map((g) => `<li>${esc(g)}</li>`).join('')}</ul></section>`
    : '';
  const notes = (report.notes && report.notes.length)
    ? `<section class="group note"><div class="label">Note</div>${report.notes.map((n) => `<p class="note-text">${esc(n)}</p>`).join('')}</section>`
    : '';
  return (groups + good + notes) || '<p class="muted">No problems found.</p>';
}

refreshAccess();
