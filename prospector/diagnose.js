// Looks closely at the "broken" leads in a saved run, to see the real reason each
// site didn't load: a dead domain, a bad certificate, a block, a timeout, or truly down.
// Reads only; changes nothing.
//   node prospector/diagnose.js prospector/leads/wigan-2026-12-03.json

import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) { console.error('Usage: node prospector/diagnose.js <leads json>'); process.exit(1); }

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const leads = JSON.parse(readFileSync(file, 'utf8')).filter((l) => l.leadType === 'broken');

async function probe(url) {
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    return `HTTP ${res.status}`;
  } catch (e) {
    return (e.cause && (e.cause.code || e.cause.message)) || e.name;
  }
}

console.log(`Checking ${leads.length} "broken" sites one at a time...\n`);
const tally = {};
for (const l of leads) {
  let host;
  try { host = new URL(l.website).hostname; } catch { console.log(`${l.name}: bad url ${l.website}`); continue; }
  const bare = host.replace(/^www\./, '');
  const twin = host.startsWith('www.') ? bare : `www.${bare}`;
  const https = await probe(`https://${host}/`);
  const wwwRes = await probe(`https://${twin}/`);
  const http = await probe(`http://${host}/`);
  const verdict = `https:${https} | www:${wwwRes} | http:${http}`;
  tally[verdict] = (tally[verdict] || 0) + 1;
  console.log(`${(l.name || '').slice(0, 26).padEnd(27)} ${verdict}`);
}
console.log('\n--- grouped ---');
for (const [k, n] of Object.entries(tally).sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(2)}  ${k}`);
