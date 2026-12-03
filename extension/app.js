// The prospector's app page. Runs entirely on the user's machine:
//   - find leads in an area (OpenStreetMap -> check each site -> rank the worst first)
//   - or check one site on its own
// Uses the same checker engine as the live Website Health Check.

import { geocode } from './engine/geocode.js';
import { findBusinesses } from './engine/find-osm.js';
import { qualify } from './engine/qualify.js';
import { runChecks } from './engine/orchestrate.js';
import { renderInTab } from './engine/render-tab.js';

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

// --- find leads in an area ---------------------------------------------------

$('find-btn').addEventListener('click', findLeads);
$('area').addEventListener('keydown', (e) => { if (e.key === 'Enter') findLeads(); });

async function findLeads() {
  const area = $('area').value.trim();
  if (!area) return;
  const limit = Math.max(1, Number($('limit').value) || 40);
  $('leads').innerHTML = '';
  $('find-status').textContent = `Finding ${area}...`;

  const geo = await geocode(area, { country: 'gb' });
  if (!geo) { $('find-status').textContent = `Couldn't find "${area}".`; return; }

  $('find-status').textContent = 'Looking up businesses...';
  const businesses = await findBusinesses(geo.bbox);
  if (!businesses) { $('find-status').textContent = 'OpenStreetMap didn\'t answer, try again in a moment.'; return; }
  if (businesses.length === 0) { $('find-status').textContent = 'No businesses found there.'; return; }

  const batch = businesses.slice(0, limit);
  let done = 0;
  $('find-status').textContent = `Checking ${batch.length} businesses...`;
  const results = await pool(batch, async (b) => {
    let lead = null;
    try { lead = await qualify(b); } catch { lead = null; }
    done += 1;
    $('find-status').textContent = `Checked ${done}/${batch.length}...`;
    return lead;
  }, 6);

  const leads = results.filter(Boolean).sort((a, b) => b.score - a.score);
  renderLeads(leads, batch.length);
}

function renderLeads(leads, checked) {
  $('find-status').textContent = `Checked ${checked}, found ${leads.length} lead${leads.length === 1 ? '' : 's'}`;
  if (!leads.length) { $('leads').innerHTML = '<p>No leads - the sites all looked fine.</p>'; return; }
  const rows = leads.map((l) => {
    const site = l.website ? `<a href="${esc(l.website)}" target="_blank" rel="noopener">link</a>` : '';
    const flag = l.verify ? ' !' : '';
    return `<tr>
      <td>${esc(l.name)}</td>
      <td>${esc(l.leadType)}${flag}</td>
      <td>${esc(l.reason)}</td>
      <td>${site}</td>
      <td>${esc(l.email || l.phone || '')}</td>
    </tr>`;
  }).join('');
  $('leads').innerHTML = `<table><thead><tr>
    <th>Business</th><th>Type</th><th>Why</th><th>Site</th><th>Contact</th>
  </tr></thead><tbody>${rows}</tbody></table>
  <p class="muted">! means check the business is still trading before contacting.</p>`;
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
    render(report);
  } catch (e) {
    $('status').textContent = `Could not check that site (${e.message}).`;
  }
}

// one group of findings as a titled list, or nothing if the group is empty
function group(title, items) {
  if (!items.length) return '';
  const lis = items
    .map((f) => `<li><strong>${esc(f.title)}</strong><br><span class="muted">${esc(f.detail)}</span></li>`)
    .join('');
  return `<h3>${esc(title)}</h3><ul>${lis}</ul>`;
}

function render(report) {
  $('status').textContent = `Checked ${report.site}`;
  const findings = [
    group('Urgent', report.findings.urgent),
    group('Fix soon', report.findings.soon),
    group('Nice to have', report.findings.nice),
  ].join('') || '<p>No problems found.</p>';
  // what's working, same as the live tool shows
  const good = (report.good && report.good.length)
    ? `<h3>What's working</h3><ul>${report.good.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : '';
  // any notes (e.g. we couldn't fully read a JavaScript page)
  const notes = (report.notes && report.notes.length)
    ? report.notes.map((n) => `<p class="muted">${esc(n)}</p>`).join('') : '';
  $('results').innerHTML = findings + good + notes;
}

refreshAccess();
