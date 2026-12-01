import { describe, it, expect } from 'vitest';
import { safeFetch, FetchProblem, USER_AGENT } from '../src/lib/safe-fetch.js';
import { fakeNet, html, redirect } from './helpers.js';

const PUBLIC = { A: ['93.184.216.34'] };

describe('safeFetch', () => {
  it('fetches a normal page', async () => {
    const fetchImpl = fakeNet({ dns: { 'a.com': PUBLIC }, routes: { 'https://a.com/': () => html('<p>hi</p>') } });
    const res = await safeFetch('https://a.com/', { fetchImpl });
    expect(res.status).toBe(200);
    expect(res.body).toBe('<p>hi</p>');
    expect(res.finalUrl).toBe('https://a.com/');
  });

  it('identifies itself and never follows redirects automatically', async () => {
    let seen;
    const fetchImpl = fakeNet({
      dns: { 'a.com': PUBLIC },
      routes: { 'https://a.com/': (init) => { seen = init; return html('ok'); } },
    });
    await safeFetch('https://a.com/', { fetchImpl });
    expect(seen.headers['user-agent']).toBe(USER_AGENT);
    expect(seen.redirect).toBe('manual');
    expect(seen.signal).toBeDefined();
  });

  it('follows safe redirects', async () => {
    const fetchImpl = fakeNet({
      dns: { 'a.com': PUBLIC, 'www.a.com': PUBLIC },
      routes: {
        'https://a.com/': () => redirect('https://www.a.com/'),
        'https://www.a.com/': () => redirect('/home', 302),
        'https://www.a.com/home': () => html('home'),
      },
    });
    const res = await safeFetch('https://a.com/', { fetchImpl });
    expect(res.finalUrl).toBe('https://www.a.com/home');
    expect(res.chain).toHaveLength(3);
  });

  it.each([
    'http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://localhost/', 'file:///etc/passwd',
    'http://[::1]/', 'http://a.com:6379/',
  ])('refuses a redirect to %s', async (target) => {
    const fetchImpl = fakeNet({ dns: { 'a.com': PUBLIC }, routes: { 'https://a.com/': () => redirect(target) } });
    await expect(safeFetch('https://a.com/', { fetchImpl })).rejects.toMatchObject({ kind: 'unsafe' });
  });

  it('refuses a redirect to a name that points at a private address (DNS trick)', async () => {
    const fetchImpl = fakeNet({
      dns: { 'a.com': PUBLIC, 'sneaky.com': { A: ['10.0.0.1'] } },
      routes: { 'https://a.com/': () => redirect('https://sneaky.com/') },
    });
    await expect(safeFetch('https://a.com/', { fetchImpl })).rejects.toMatchObject({ kind: 'unsafe' });
    // and it never connected to sneaky.com
    expect(fetchImpl.calls.some((c) => c.url === 'https://sneaky.com/')).toBe(false);
  });

  it('can stop at the first redirect and report where it goes', async () => {
    const fetchImpl = fakeNet({ dns: { 'a.com': PUBLIC }, routes: { 'http://a.com/': () => redirect('https://a.com/') } });
    const res = await safeFetch('http://a.com/', { fetchImpl, stopAtRedirect: true });
    expect(res.status).toBe(301);
    expect(res.location).toBe('https://a.com/');
    expect(fetchImpl.calls.some((c) => c.url === 'https://a.com/')).toBe(false);
  });

  it('stops after 5 redirects', async () => {
    const routes = {};
    for (let i = 0; i < 10; i += 1) routes[`https://a.com/${i}`] = () => redirect(`/${i + 1}`);
    routes['https://a.com/'] = () => redirect('/0');
    const fetchImpl = fakeNet({ dns: { 'a.com': PUBLIC }, routes });
    await expect(safeFetch('https://a.com/', { fetchImpl })).rejects.toMatchObject({ kind: 'redirects' });
  });

  it('stops reading huge pages', async () => {
    const big = 'x'.repeat(50_000);
    const fetchImpl = fakeNet({ dns: { 'a.com': PUBLIC }, routes: { 'https://a.com/': () => html(big) } });
    const res = await safeFetch('https://a.com/', { fetchImpl, maxBytes: 10_000 });
    expect(res.truncated).toBe(true);
    expect(res.body.length).toBe(10_000);
  });

  it('does not read files that are not web pages', async () => {
    const fetchImpl = fakeNet({
      dns: { 'a.com': PUBLIC },
      routes: { 'https://a.com/': () => new Response('binary', { headers: { 'content-type': 'application/zip' } }) },
    });
    const res = await safeFetch('https://a.com/', { fetchImpl });
    expect(res.body).toBe('');
  });

  it.each([525, 526])('treats Cloudflare %i as a certificate problem', async (status) => {
    const fetchImpl = fakeNet({ dns: { 'a.com': PUBLIC }, routes: { 'https://a.com/': () => new Response('', { status }) } });
    await expect(safeFetch('https://a.com/', { fetchImpl })).rejects.toMatchObject({ kind: 'tls' });
  });

  it('classifies a thrown certificate error', async () => {
    const fetchImpl = fakeNet({
      dns: { 'a.com': PUBLIC },
      routes: { 'https://a.com/': () => { throw new Error('SSL certificate error'); } },
    });
    await expect(safeFetch('https://a.com/', { fetchImpl })).rejects.toMatchObject({ kind: 'tls' });
  });

  it('times out slow sites', async () => {
    const fetchImpl = fakeNet({
      dns: { 'a.com': PUBLIC },
      routes: {
        'https://a.com/': (init) => new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason));
        }),
      },
    });
    await expect(safeFetch('https://a.com/', { fetchImpl, timeoutMs: 50 })).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('says when the name does not resolve', async () => {
    const fetchImpl = fakeNet({ dns: {} });
    const err = await safeFetch('https://gone.com/', { fetchImpl }).catch((e) => e);
    expect(err).toBeInstanceOf(FetchProblem);
    expect(err.kind).toBe('dns');
  });

  it('only returns a few headers, never cookies', async () => {
    const fetchImpl = fakeNet({
      dns: { 'a.com': PUBLIC },
      routes: { 'https://a.com/': () => html('ok', 200, { 'set-cookie': 'secret=1' }) },
    });
    const res = await safeFetch('https://a.com/', { fetchImpl });
    expect(Object.keys(res.headers).sort()).toEqual(['cf-mitigated', 'content-type', 'server', 'strict-transport-security']);
  });
});
