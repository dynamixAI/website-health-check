import { describe, it, expect, vi } from 'vitest';
import { handleCheck } from '../src/api/check.js';
import worker from '../src/index.js';
import { fakeNet, publicSite, html, redirect } from './helpers.js';

const ENDPOINT = 'https://check.dynamixai.co.uk/api/check';
const allow = { limit: async () => ({ success: true }) };
const deny = { limit: async () => ({ success: false }) };
const prodEnv = (extra = {}) => ({
  ENVIRONMENT: 'production', TURNSTILE_SECRET: 'secret', CHECK_LIMITER: allow, TARGET_LIMITER: allow, ...extra,
});

function post(body, headers = {}) {
  return new Request(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.5', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const SITE = '<html><head><title>Smith Plumbing</title><meta name="description" content="Plumber"><meta name="viewport" content="width=device-width"></head>'
  + '<body>SECRET-MARKER-XYZ <a href="tel:01942">Call</a><form></form><footer>© 2026</footer></body></html>';

describe('handleCheck guards', () => {
  it('only accepts POST', async () => {
    const res = await handleCheck(new Request(ENDPOINT), prodEnv());
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('POST');
  });

  it('refuses other websites calling it from a browser', async () => {
    const res = await handleCheck(post({ url: 'a.com' }, { origin: 'https://evil.example' }), prodEnv());
    expect(res.status).toBe(403);
  });

  it('refuses a garbled origin', async () => {
    const res = await handleCheck(post({ url: 'a.com' }, { origin: 'not a url' }), prodEnv());
    expect(res.status).toBe(403);
  });

  it('needs JSON', async () => {
    const res = await handleCheck(post('url=a.com', { 'content-type': 'application/x-www-form-urlencoded' }), prodEnv());
    expect(res.status).toBe(415);
  });

  it('refuses large bodies, with or without a size header', async () => {
    const big = JSON.stringify({ url: 'a.com', pad: 'x'.repeat(10_000) });
    expect((await handleCheck(post(big), prodEnv())).status).toBe(413);
    const sneaky = new Request(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } }),
      duplex: 'half',
    });
    expect((await handleCheck(sneaky, prodEnv())).status).toBe(413);
  });

  it.each(['not json', '[1,2]', 'null', '"text"'])('refuses unreadable body %s', async (body) => {
    expect((await handleCheck(post(body), prodEnv())).status).toBe(400);
  });

  it('rate limits each visitor', async () => {
    const res = await handleCheck(post({ url: 'a.com', token: 'good-token' }), prodEnv({ CHECK_LIMITER: deny }));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
  });

  it('fails closed when the rate limiter is missing in production', async () => {
    const res = await handleCheck(post({ url: 'a.com', token: 'good-token' }), prodEnv({ CHECK_LIMITER: undefined }));
    expect(res.status).toBe(429);
  });

  it('fails closed when the limiter throws', async () => {
    const broken = { limit: async () => { throw new Error('x'); } };
    expect((await handleCheck(post({ url: 'a.com' }), prodEnv({ CHECK_LIMITER: broken }))).status).toBe(429);
  });

  it('refuses to run in production without the human test set up', async () => {
    const res = await handleCheck(post({ url: 'a.com' }), prodEnv({ TURNSTILE_SECRET: undefined }));
    expect(res.status).toBe(503);
  });

  it('refuses a failed human test', async () => {
    const fetchImpl = fakeNet();
    const res = await handleCheck(post({ url: 'a.com', token: 'bad' }), prodEnv(), { fetchImpl });
    expect(res.status).toBe(403);
  });

  it.each(['localhost', '127.0.0.1', 'http://169.254.169.254/', 'file:///etc/passwd', 'db.internal'])(
    'refuses unsafe address %s with a friendly message', async (url) => {
      const fetchImpl = fakeNet();
      const res = await handleCheck(post({ url, token: 'good-token' }), prodEnv(), { fetchImpl });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/[A-Z]/);
    },
  );

  it('refuses a public-looking name that points at a private address', async () => {
    const fetchImpl = fakeNet({ dns: { 'evil.com': { A: ['10.0.0.1'] } } });
    const res = await handleCheck(post({ url: 'evil.com', token: 'good-token' }), prodEnv(), { fetchImpl });
    expect(res.status).toBe(400);
    expect(fetchImpl.calls.some((c) => c.url === 'https://evil.com/')).toBe(false);
  });

  it('limits how often one website can be checked', async () => {
    const fetchImpl = fakeNet();
    const res = await handleCheck(post({ url: 'a.com', token: 'good-token' }), prodEnv({ TARGET_LIMITER: deny }), { fetchImpl });
    expect(res.status).toBe(429);
  });
});

describe('handleCheck results', () => {
  it('returns a report with strict headers and none of the page content', async () => {
    const fetchImpl = fakeNet(publicSite('smith.co.uk', SITE));
    const res = await handleCheck(post({ url: 'smith.co.uk', token: 'good-token' }), prodEnv(), { fetchImpl, now: () => new Date('2026-11-30T12:00:00Z') });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const text = await res.text();
    expect(text).not.toContain('SECRET-MARKER-XYZ');
    const report = JSON.parse(text);
    expect(report.site).toBe('smith.co.uk');
    expect(report.findings.urgent).toEqual([]);
    expect(report.good).toContain('Google is allowed to look at your site.');
    expect(report.good).toContain('Visitors who type http:// are sent to the secure version.');
  });

  it('opens an empty JavaScript shell in a browser before judging it', async () => {
    const shell = '<html><head><title>Agha</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>';
    const finished = `<html><body>${'<a href="/menu">Menu</a>'.repeat(10)}<p>${'Fresh Indian food in Wigan, delivered hot. '.repeat(8)}</p>
      <a href="tel:01942111222">01942 111222</a><p>WN5 9AB</p><a href="/contact">Contact</a></body></html>`;
    const fetchImpl = fakeNet(publicSite('agha.co.uk', shell));
    const browser = { calls: 0, quickAction() { this.calls += 1; return Promise.resolve(new Response(finished)); } };
    const res = await handleCheck(post({ url: 'agha.co.uk', token: 'good-token' }), prodEnv({ BROWSER: browser }), { fetchImpl, now: () => new Date('2026-11-30T12:00:00Z') });
    const report = await res.json();
    const all = [...report.findings.urgent, ...report.findings.soon, ...report.findings.nice].map((f) => f.id);
    expect(browser.calls).toBe(1);
    expect(all).toContain('hidden-from-ai');
    expect(all).not.toContain('no-phone');
    expect(all).not.toContain('no-contact');
    expect(report.good).toContain('Customers can tap your phone number to call you.');
    expect(JSON.stringify(report)).not.toContain('WN5 9AB');
  });

  it('confirms a missing phone number in a browser before reporting it', async () => {
    const app = `<html><head><title>Inns</title></head><body><script src="/app.js"></script><div id="root">${'<a href="/pub">Pub</a>'.repeat(30)}<p>${'Country pubs with rooms across the Peak District. '.repeat(6)}</p></div></body></html>`;
    const withFooter = app.replace('</div></body>', '<footer><a href="tel:01629000111">Call us</a><a href="/contact">Customer support</a><p>DE45 1AA</p></footer></div></body>');
    const fetchImpl = fakeNet(publicSite('inns.co.uk', app));
    const browser = { quickAction: () => Promise.resolve(new Response(withFooter)) };
    const res = await handleCheck(post({ url: 'inns.co.uk', token: 'good-token' }), prodEnv({ BROWSER: browser }), { fetchImpl, now: () => new Date('2026-11-30T12:00:00Z') });
    const report = await res.json();
    const all = [...report.findings.urgent, ...report.findings.soon, ...report.findings.nice].map((f) => f.id);
    expect(all).not.toContain('no-phone');
    expect(all).not.toContain('no-contact');
    expect(all).toContain('phone-hidden-from-ai');
  });

  it('leaves out page checks honestly when the browser is unavailable', async () => {
    const app = `<html><body><script src="/app.js"></script><div id="root">${'<a href="/pub">Pub</a>'.repeat(30)}<p>${'Country pubs with rooms across the Peak District. '.repeat(6)}</p></div></body></html>`;
    const fetchImpl = fakeNet(publicSite('inns.co.uk', app));
    const browser = { quickAction: () => Promise.reject(new Error('limit reached')) };
    const res = await handleCheck(post({ url: 'inns.co.uk', token: 'good-token' }), prodEnv({ BROWSER: browser }), { fetchImpl });
    const report = await res.json();
    const all = [...report.findings.urgent, ...report.findings.soon, ...report.findings.nice].map((f) => f.id);
    expect(all).not.toContain('no-phone');
    expect(all).not.toContain('no-contact');
    expect(report.notes[0]).toContain('couldn\'t fully read');
  });

  it('doesn\'t open a normal page in a browser', async () => {
    const fetchImpl = fakeNet(publicSite('smith.co.uk', SITE));
    const browser = { calls: 0, quickAction() { this.calls += 1; return Promise.resolve(''); } };
    await handleCheck(post({ url: 'smith.co.uk', token: 'good-token' }), prodEnv({ BROWSER: browser }), { fetchImpl });
    expect(browser.calls).toBe(0);
  });

  it('reports a lapsed domain', async () => {
    const fetchImpl = fakeNet({ dns: {}, rdap: {} });
    const res = await handleCheck(post({ url: 'gone.co.uk', token: 'good-token' }), prodEnv(), { fetchImpl });
    const report = await res.json();
    expect(report.findings.urgent.map((f) => f.id)).toEqual(['domain-gone']);
  });

  it('reports a security warning and checks plain http', async () => {
    const net = publicSite('warn.co.uk', SITE);
    net.routes['https://warn.co.uk/'] = () => new Response('', { status: 526 });
    net.routes['http://warn.co.uk/'] = () => html(SITE);
    const fetchImpl = fakeNet(net);
    const report = await (await handleCheck(post({ url: 'warn.co.uk', token: 'good-token' }), prodEnv(), { fetchImpl })).json();
    expect(report.findings.urgent.map((f) => f.id)).toEqual(['security-warning']);
  });

  it('runs the follow-up checks and reports what they find', async () => {
    const net = publicSite('mess.co.uk', SITE);
    delete net.dns['www.mess.co.uk'];
    net.routes['http://mess.co.uk/'] = () => html(SITE);
    net.routes['https://mess.co.uk/robots.txt'] = () => new Response('User-agent: *\nDisallow: /', { headers: { 'content-type': 'text/plain' } });
    const fetchImpl = fakeNet(net);
    const report = await (await handleCheck(post({ url: 'mess.co.uk', token: 'good-token' }), prodEnv(), { fetchImpl })).json();
    expect(report.findings.urgent.map((f) => f.id).sort()).toEqual(['robots-blocked', 'www-broken']);
    expect(report.findings.soon.map((f) => f.id)).toContain('no-https-redirect');
  });

  it('keeps every check under Cloudflare\'s 50 outside requests, even with long redirect chains', async () => {
    const net = publicSite('chain.co.uk', SITE);
    // the homepage (5 redirects), the www version and robots.txt all redirect as far as allowed
    net.dns['www.chain.co.uk'] = { A: ['93.184.216.34'] };
    for (let i = 0; i < 4; i += 1) net.routes[`https://chain.co.uk/${i}`] = () => redirect(`/${i + 1}`);
    net.routes['https://chain.co.uk/'] = () => redirect('/0');
    net.routes['https://chain.co.uk/4'] = () => html(SITE);
    net.routes['https://www.chain.co.uk/'] = () => redirect('https://www.chain.co.uk/a');
    net.routes['https://www.chain.co.uk/a'] = () => redirect('https://www.chain.co.uk/b');
    net.routes['https://www.chain.co.uk/b'] = () => redirect('https://www.chain.co.uk/c');
    net.routes['https://chain.co.uk/robots.txt'] = () => redirect('https://chain.co.uk/robots2.txt');
    net.routes['https://chain.co.uk/robots2.txt'] = () => redirect('https://chain.co.uk/robots3.txt');
    const fetchImpl = fakeNet(net);
    const res = await handleCheck(post({ url: 'chain.co.uk', token: 'good-token' }), prodEnv(), { fetchImpl });
    expect(res.status).toBe(200);
    // prove every limit was really reached, so the count means something
    const asked = (url) => fetchImpl.calls.some((c) => c.url === url);
    expect(asked('https://chain.co.uk/4')).toBe(true);
    expect(asked('https://www.chain.co.uk/b')).toBe(true);
    expect(asked('https://chain.co.uk/robots2.txt')).toBe(true);
    expect(asked('http://chain.co.uk/')).toBe(true);
    expect(fetchImpl.calls.length).toBeLessThanOrEqual(44);
  });

  it('gives up politely when checks take too long', async () => {
    const net = publicSite('slow.co.uk', SITE);
    net.routes['https://slow.co.uk/'] = () => new Promise(() => {});
    const fetchImpl = fakeNet(net);
    const res = await handleCheck(post({ url: 'slow.co.uk', token: 'good-token' }), prodEnv(), { fetchImpl, overallLimitMs: 50 });
    expect(res.status).toBe(504);
  });

  it('hides internal errors', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImpl = fakeNet(publicSite('boom.co.uk', SITE));
    const resolveImpl = async () => ({ exists: true, addresses: ['93.184.216.34'] });
    const res = await handleCheck(post({ url: 'boom.co.uk', token: 'good-token' }), prodEnv(), {
      fetchImpl, resolveImpl, now: () => { throw new Error('internal detail /secret/path'); },
    });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret');
    expect(text).not.toContain('stack');
    spy.mockRestore();
  });

  it('works in local development without the limiter or human test', async () => {
    const fetchImpl = fakeNet(publicSite('dev.co.uk', SITE));
    const res = await handleCheck(post({ url: 'dev.co.uk' }), { ENVIRONMENT: 'development' }, { fetchImpl });
    expect(res.status).toBe(200);
  });
});

describe('worker routes', () => {
  const env = { TURNSTILE_SITE_KEY: 'site-key', ASSETS: { fetch: async () => new Response('static') } };

  it('shares only the public site key', async () => {
    const res = await worker.fetch(new Request('https://check.dynamixai.co.uk/api/config'), { ...env, TURNSTILE_SECRET: 'secret' });
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ turnstileSiteKey: 'site-key' });
    expect(text).not.toContain('secret');
  });

  it('returns 404 for unknown API paths', async () => {
    const res = await worker.fetch(new Request('https://check.dynamixai.co.uk/api/nope'), env);
    expect(res.status).toBe(404);
  });

  it('passes everything else to the static files', async () => {
    const res = await worker.fetch(new Request('https://check.dynamixai.co.uk/about.html'), env);
    expect(await res.text()).toBe('static');
  });
});

describe('handleCheck on awkward sites', () => {
  const ids = (r) => [...r.findings.urgent, ...r.findings.soon, ...r.findings.nice].map((f) => f.id);
  const check = async (host, net, env = {}) => (await handleCheck(post({ url: host, token: 'good-token' }), prodEnv(env), { fetchImpl: fakeNet(net) })).json();

  it('checks the www version when the plain address isn\'t connected, and says so', async () => {
    const net = publicSite('www.boxing.co.uk', SITE);
    net.dns = { 'www.boxing.co.uk': { A: ['93.184.216.34'] }, 'boxing.co.uk': { A: [] } };
    net.rdap = { 'boxing.co.uk': { expires: '2028-01-01T00:00:00Z' } };
    const report = await check('boxing.co.uk', net);
    expect(ids(report)).not.toContain('no-address');
    expect(ids(report)).not.toContain('domain-gone');
    const www = report.findings.urgent.find((f) => f.id === 'www-broken');
    expect(www.title).toBe('boxing.co.uk doesn\'t work');
    expect(www.detail).toContain('isn\'t connected');
    expect(report.good).toContain('Your site loads over a secure connection.');
  });

  it('checks the www version when the plain address has a bad certificate', async () => {
    const net = publicSite('flowers.co.uk', SITE);
    net.routes['https://flowers.co.uk/'] = () => { throw new TypeError('fetch failed: certificate has expired'); };
    net.routes['https://www.flowers.co.uk/'] = () => html(SITE);
    const report = await check('flowers.co.uk', net);
    expect(ids(report)).not.toContain('security-warning');
    expect(report.findings.urgent.find((f) => f.id === 'www-broken').detail).toContain('security warning');
  });

  it('doesn\'t call a site broken when it turns our checker away', async () => {
    const net = publicSite('shy.co.uk', SITE);
    net.routes['https://shy.co.uk/'] = () => html('<title>Just a moment...</title>', 403);
    net.routes['https://www.shy.co.uk/'] = () => html('no', 403);
    const report = await check('shy.co.uk', net);
    expect(ids(report)).not.toContain('site-error');
    expect(ids(report)).not.toContain('www-broken');
    expect(report.notes[0]).toContain('turned our checker away');
  });

  it('reads a site that turns our checker away when the browser gets through', async () => {
    const net = publicSite('shy.co.uk', SITE);
    net.routes['https://shy.co.uk/'] = () => html('<title>Just a moment...</title>', 403);
    const page = `<html><body>${'<a href="/x">x</a>'.repeat(10)}<p>${'Handmade gifts from Bolton. '.repeat(12)}</p><a href="tel:01204000000">Call</a></body></html>`;
    const browser = { quickAction: () => Promise.resolve(new Response(page)) };
    const report = await check('shy.co.uk', net, { BROWSER: browser });
    expect(report.notes).toEqual([]);
    expect(report.good).toContain('Customers can tap your phone number to call you.');
    expect(ids(report)).not.toContain('hidden-from-ai');
  });

  it('gives up honestly when the browser is turned away too', async () => {
    const net = publicSite('shy.co.uk', SITE);
    net.routes['https://shy.co.uk/'] = () => html('<title>Just a moment...</title>', 403);
    const browser = { quickAction: () => Promise.resolve(new Response('<title>Attention Required! | Cloudflare</title><p>You have been blocked</p>')) };
    const report = await check('shy.co.uk', net, { BROWSER: browser });
    expect(ids(report)).not.toContain('no-phone');
    expect(report.notes[0]).toContain('turned our checker away');
  });

  it('still reports a real error page', async () => {
    const net = publicSite('broken.co.uk', SITE);
    net.routes['https://broken.co.uk/'] = () => html('oops', 500);
    expect(ids(await check('broken.co.uk', net))).toContain('site-error');
  });

  it('keeps the www fallback under Cloudflare\'s 50 outside requests', async () => {
    const net = publicSite('far.co.uk', SITE);
    for (let i = 0; i < 4; i += 1) net.routes[`https://far.co.uk/${i}`] = () => redirect(`/${i + 1}`);
    net.routes['https://far.co.uk/'] = () => redirect('/0');
    net.routes['https://far.co.uk/4'] = () => { throw new TypeError('fetch failed: certificate has expired'); };
    net.routes['https://www.far.co.uk/'] = () => redirect('https://www.far.co.uk/a');
    net.routes['https://www.far.co.uk/a'] = () => redirect('https://www.far.co.uk/b');
    net.routes['https://www.far.co.uk/b'] = () => html(SITE);
    net.routes['https://www.far.co.uk/robots.txt'] = () => redirect('https://www.far.co.uk/r2.txt');
    net.routes['https://www.far.co.uk/r2.txt'] = () => new Response('', { status: 404 });
    net.routes['http://www.far.co.uk/'] = () => redirect('https://www.far.co.uk/');
    const fetchImpl = fakeNet(net);
    const res = await handleCheck(post({ url: 'far.co.uk', token: 'good-token' }), prodEnv(), { fetchImpl });
    const report = await res.json();
    expect(report.findings.urgent.map((f) => f.id)).toContain('www-broken');
    expect(fetchImpl.calls.some((c) => c.url === 'https://far.co.uk/4')).toBe(true);
    expect(fetchImpl.calls.length).toBeLessThanOrEqual(44);
  });
});
