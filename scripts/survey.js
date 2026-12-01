// Runs the checker's page reading over a list of real websites, to catch mistakes
// before visitors do. Not part of the live site.
//
//   npm run survey -- ~/whc-corpus           fetch pages not saved yet (or that failed), then report
//   npm run survey -- ~/whc-corpus --fresh   fetch every page again
//
// The folder needs a sites.txt with one address per line. Each homepage is saved twice,
// a few seconds apart, and read both times. Anything worth a human look is flagged:
//   DIFFERS   the two reads gave different answers (pages that change, or a reading bug)
//   BROWSER   built by JavaScript, so the live checker would open it in a browser
//   NO-WAY-IN a finished page we'd say has no way to contact them, worth checking by eye
//   ELSEWHERE the address sends visitors to a different website (the live checker reports this)
//   BLOCKED   the site turned us away (the live checker tries its browser, then says so)
//   FAILED    the page couldn't be fetched, even with or without www
// Results go in results.json. On the next run, any site whose results changed is listed,
// so a code change that breaks something shows up straight away.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { extractFacts } from '../src/lib/html-facts.js';
import { pageKind, needsBrowser, missingDetails } from '../src/lib/page-kind.js';
import { buildReport } from '../src/lib/findings.js';
import { USER_AGENT } from '../src/lib/safe-fetch.js';
import { registeredDomain } from '../src/lib/rdap.js';

const dir = resolve(process.argv[2] || '.');
const fresh = process.argv.includes('--fresh');
const pagesDir = join(dir, 'pages');
mkdirSync(pagesDir, { recursive: true });

const sites = readFileSync(join(dir, 'sites.txt'), 'utf8')
  .split('\n').map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const NOW = new Date();

// saves one copy of a homepage, or notes why it failed
// like the live checker, if the address fails we try the www (or non-www) version
async function save(host, n) {
  const file = join(pagesDir, `${host}-${n}.html`);
  // pages that failed last time are tried again
  if (!fresh && existsSync(file)) {
    const saved = readFileSync(file, 'utf8');
    if (!(saved.length < 200 && saved.startsWith('<!--'))) return;
  }
  const alt = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
  let note = '';
  for (const h of [host, alt]) {
    try {
      const res = await fetch(`https://${h}/`, {
        headers: { 'user-agent': USER_AGENT, accept: 'text/html' },
        signal: AbortSignal.timeout(15_000),
      });
      const html = (await res.text()).slice(0, 1_000_000);
      if ([403, 429].includes(res.status)) { note = `blocked ${res.status}`; break; }
      const finalHost = new URL(res.url).hostname;
      if (registeredDomain(finalHost) !== registeredDomain(host)) { note = `elsewhere ${finalHost}`; break; }
      if (res.ok) { writeFileSync(file, h === alt ? `<!-- via ${alt} -->\n${html}` : html); return; }
      note = `status ${res.status}`;
      break;
    } catch (err) {
      note = `failed ${(err.cause && err.cause.code) || err.name}`;
    }
  }
  writeFileSync(file, `<!-- ${note} -->`);
}

// the facts that matter for findings, so two reads can be compared
function keyFacts(f) {
  return {
    phone: f.telLinks > 0 ? 'tap' : f.phoneText ? 'text' : f.phoneInCode ? 'hidden' : 'none',
    contact: f.contactLink || f.hasForm || f.emails.length > 0,
    address: f.hasAddress,
    copyright: f.copyrightYear,
    privacy: f.hasPrivacy,
  };
}

function readSite(host) {
  const reads = [1, 2].map((n) => {
    const file = join(pagesDir, `${host}-${n}.html`);
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  });
  const bad = reads.find((h) => h.length < 200 && h.startsWith('<!--'));
  if (bad !== undefined) {
    const note = bad.slice(5, -4).trim();
    const flag = note.startsWith('blocked') ? 'BLOCKED' : note.startsWith('elsewhere') ? 'ELSEWHERE' : 'FAILED';
    return { host, flags: [flag], note };
  }
  const facts = reads.map((h) => extractFacts(h, { now: NOW }));
  const kind = pageKind(facts[0]);
  const report = buildReport({
    host,
    dns: { exists: true },
    domain: { known: false },
    page: { ok: true, status: 200, finalUrl: `https://${host}/`, timeMs: 500 },
    facts: facts[0],
    email: null,
    reading: { kind, browser: needsBrowser(kind, facts[0]) ? 'unavailable' : 'not-needed', raw: facts[0] },
    now: NOW,
  });
  const findings = [...report.findings.urgent, ...report.findings.soon, ...report.findings.nice].map((f) => f.id);
  const [a, b] = facts.map(keyFacts);
  const flags = [];
  const differs = Object.keys(a).filter((k) => a[k] !== b[k]);
  if (differs.length) flags.push('DIFFERS');
  if (needsBrowser(kind, facts[0])) flags.push('BROWSER');
  if (kind === 'page' && findings.includes('no-contact')) flags.push('NO-WAY-IN');
  return {
    host, kind, sizes: reads.map((h) => h.length), facts: a, findings, flags,
    note: differs.length ? `differs: ${differs.map((k) => `${k} ${a[k]}/${b[k]}`).join(', ')}`
      : kind !== 'page' ? `missing in code: ${missingDetails(facts[0]).join(', ') || 'nothing'}` : '',
  };
}

// fetch five sites at a time; the second copy a few seconds after the first
let done = 0;
const queue = [...sites];
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let host = queue.shift(); host; host = queue.shift()) {
    await save(host, 1);
    await wait(3000);
    await save(host, 2);
    done += 1;
    if (done % 20 === 0) console.log(`saved ${done} of ${sites.length}`);
  }
}));

const results = sites.map(readSite);

// what changed since last time
const resultsFile = join(dir, 'results.json');
const before = existsSync(resultsFile) ? JSON.parse(readFileSync(resultsFile, 'utf8')) : [];
const old = new Map(before.map((r) => [r.host, r]));
const changed = results.filter((r) => old.has(r.host)
  && JSON.stringify(old.get(r.host).findings) !== JSON.stringify(r.findings));
writeFileSync(resultsFile, JSON.stringify(results, null, 2));

// summary
const count = (flag) => results.filter((r) => r.flags.includes(flag)).length;
const kinds = results.reduce((m, r) => ({ ...m, [r.kind || 'failed']: (m[r.kind || 'failed'] || 0) + 1 }), {});
console.log(`\n${results.length} sites:`, kinds);
console.log(`FAILED ${count('FAILED')}  BLOCKED ${count('BLOCKED')}  ELSEWHERE ${count('ELSEWHERE')}  DIFFERS ${count('DIFFERS')}  BROWSER ${count('BROWSER')}  NO-WAY-IN ${count('NO-WAY-IN')}\n`);
for (const flag of ['DIFFERS', 'NO-WAY-IN', 'BROWSER']) {
  for (const r of results.filter((x) => x.flags.includes(flag))) {
    console.log(`${flag.padEnd(9)} ${r.host.padEnd(40)} ${r.note || r.findings.join(' ')}`);
  }
}
if (before.length) {
  console.log(`\n${changed.length} site(s) changed since the last run`);
  for (const r of changed) {
    const was = old.get(r.host).findings || [];
    const added = (r.findings || []).filter((f) => !was.includes(f));
    const gone = was.filter((f) => !(r.findings || []).includes(f));
    console.log(`  ${r.host}: ${added.map((f) => `+${f}`).concat(gone.map((f) => `-${f}`)).join(' ')}`);
  }
}
