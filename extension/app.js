// The prospector's app page. Proving step: take one URL, fetch it on the user's
// machine, run the copied checker engine, and show the findings. This is the same
// engine as the live Website Health Check, running here in the browser.

import { extractFacts } from './engine/html-facts.js';
import { pageKind, needsBrowser } from './engine/page-kind.js';
import { buildReport } from './engine/findings.js';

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

$('check-btn').addEventListener('click', run);
$('url').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });

async function run() {
  const url = tidyUrl($('url').value);
  if (!url) return;
  $('results').innerHTML = '';
  $('status').textContent = 'Checking…';
  try {
    const res = await fetch(url, { redirect: 'follow' });
    const html = await res.text();
    const facts = extractFacts(html);
    const kind = pageKind(facts);
    const report = buildReport({
      host: new URL(res.url).hostname,
      dns: { exists: true },
      domain: { known: false },
      page: { ok: true, status: res.status, finalUrl: res.url, timeMs: 0 },
      facts,
      email: null,
      reading: { kind, browser: needsBrowser(kind, facts) ? 'unavailable' : 'not-needed', raw: facts },
      now: new Date(),
    });
    render(report);
  } catch (e) {
    $('status').textContent = `Could not read that site (${e.message}).`;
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
  const html = [
    group('Urgent', report.findings.urgent),
    group('Fix soon', report.findings.soon),
    group('Nice to have', report.findings.nice),
  ].join('') || '<p>No problems found.</p>';
  $('results').innerHTML = html;
}

refreshAccess();
