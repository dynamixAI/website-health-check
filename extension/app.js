// The prospector's app page. Runs entirely on the user's machine:
//   - find leads in an area (OpenStreetMap -> check each site -> rank the worst first)
//   - click a lead to see its full report, and draft from there
//   - or check one site on its own
// Uses the same checker engine as the live Website Health Check.

import { geocode } from './engine/geocode.js';
import { findBusinesses } from './engine/find-osm.js';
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
// which lead the open report popup is showing
let reportLeadIdx = -1;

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

// --- the find progress bar ---------------------------------------------------

// an animated "working" bar for the stages where we can't know how long they'll take
function barIndeterminate() {
  $('find-bar').classList.add('show', 'indeterminate');
  $('find-fill').style.width = '';
}
// a real filling bar for the checking stage, where we know done-out-of-total
function barProgress(frac) {
  $('find-bar').classList.add('show');
  $('find-bar').classList.remove('indeterminate');
  $('find-fill').style.width = `${Math.max(2, Math.round(frac * 100))}%`;
}
function barHide() {
  $('find-bar').classList.remove('show', 'indeterminate');
  $('find-fill').style.width = '0%';
}

// --- find leads in an area ---------------------------------------------------

$('find-btn').addEventListener('click', findLeads);
$('area').addEventListener('keydown', (e) => { if (e.key === 'Enter') findLeads(); });

async function findLeads() {
  const area = $('area').value.trim();
  if (!area) return;
  lastArea = area;
  const trade = $('trade').value.trim();
  const limit = Math.max(1, Number($('limit').value) || 40);
  $('leads').innerHTML = '';
  $('find-status').textContent = `Finding ${area}...`;
  barIndeterminate();

  const geo = await geocode(area, { country: 'gb' });
  if (!geo) { $('find-status').textContent = `Couldn't find "${area}".`; barHide(); return; }

  $('find-status').textContent = trade ? `Looking up ${trade}s...` : 'Looking up businesses...';
  const businesses = await findBusinesses(geo.bbox, { trade });
  if (!businesses) { $('find-status').textContent = 'OpenStreetMap didn\'t answer, try again in a moment.'; barHide(); return; }
  if (businesses.length === 0) { $('find-status').textContent = 'No businesses found there.'; barHide(); return; }

  const batch = businesses.slice(0, limit);
  let done = 0;
  $('find-status').textContent = `Checking ${batch.length} businesses...`;
  barProgress(0);
  const results = await pool(batch, async (b) => {
    let lead = null;
    try { lead = await qualify(b); } catch { /* a business that errored out isn't a lead */ }
    done += 1;
    $('find-status').textContent = `Checked ${done}/${batch.length}...`;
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
  $('draft-out').innerHTML = '';
  if (!leads.length) {
    $('filters').style.display = 'none';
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

// redraw the table for whatever matches the filters, keeping original indices
function applyFilters() {
  const rows = currentLeads.map((l, i) => (matchesFilter(l) ? rowHtml(l, i) : '')).join('');
  const shown = currentLeads.filter(matchesFilter).length;
  $('find-status').textContent = `Checked ${checkedCount}, found ${currentLeads.length} lead${currentLeads.length === 1 ? '' : 's'} (showing ${shown})`;
  $('leads').innerHTML = rows
    ? `<table><thead><tr>
        <th>Business</th><th>Type</th><th>Why</th><th>Site</th><th>Contact</th><th></th>
      </tr></thead><tbody>${rows}</tbody></table>
      <p class="muted">Click a row for the full report. ! means check the business is still trading before contacting.</p>`
    : '<p class="muted">No leads match that filter.</p>';
}

// filter controls update the table live
['f-text', 'f-type', 'f-urgent'].forEach((id) => {
  $(id).addEventListener('input', applyFilters);
  $(id).addEventListener('change', applyFilters);
});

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
