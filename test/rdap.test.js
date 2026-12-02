import { describe, it, expect } from 'vitest';
import { domainInfo, registeredDomain } from '../src/lib/rdap.js';
import { fakeNet } from './helpers.js';

describe('registeredDomain', () => {
  it.each([
    ['example.co.uk', 'example.co.uk'],
    ['www.example.co.uk', 'example.co.uk'],
    ['shop.example.com', 'example.com'],
    ['example.com', 'example.com'],
    ['a.b.example.org.uk', 'example.org.uk'],
  ])('%s -> %s', (host, out) => expect(registeredDomain(host)).toBe(out));
});

describe('domainInfo', () => {
  it('reads the expiry date for a .uk domain from Nominet', async () => {
    const fetchImpl = fakeNet({ rdap: { 'example.co.uk': { expires: '2027-03-01T00:00:00Z' } } });
    const info = await domainInfo('www.example.co.uk', { fetchImpl });
    expect(info).toMatchObject({ known: true, registered: true, expires: '2027-03-01T00:00:00.000Z' });
    expect(fetchImpl.calls[0].url).toBe('https://rdap.nominet.uk/uk/domain/example.co.uk');
  });

  it('reports an unregistered domain', async () => {
    const fetchImpl = fakeNet({ rdap: {} });
    await expect(domainInfo('gone.co.uk', { fetchImpl })).resolves.toMatchObject({ known: true, registered: false });
  });

  it('says unknown when the service fails', async () => {
    const fetchImpl = fakeNet({ rdap: { 'x.com': { status: 500 } } });
    await expect(domainInfo('x.com', { fetchImpl })).resolves.toMatchObject({ known: false });
  });

  it('follows one https redirect from rdap.org only', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      if (url.startsWith('https://rdap.org/')) return new Response(null, { status: 302, headers: { location: 'http://insecure.example/' } });
      return new Response('{}');
    };
    await expect(domainInfo('x.com', { fetchImpl })).resolves.toMatchObject({ known: false });
    expect(calls).toHaveLength(1);
  });

  it('refuses an https redirect to an internal address', async () => {
    for (const bad of ['https://127.0.0.1/', 'https://localhost/', 'https://[::1]/', 'https://169.254.169.254/', 'https://internal.lan/']) {
      const calls = [];
      const fetchImpl = async (url) => {
        calls.push(url);
        if (url.startsWith('https://rdap.org/')) return new Response(null, { status: 302, headers: { location: bad } });
        return new Response('{}');
      };
      await expect(domainInfo('x.com', { fetchImpl })).resolves.toMatchObject({ known: false });
      expect(calls).toHaveLength(1); // the redirect was never followed
    }
  });

  it('follows an https redirect to a normal registry address', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      if (url.startsWith('https://rdap.org/')) return new Response(null, { status: 302, headers: { location: 'https://rdap.verisign.com/com/v1/domain/x.com' } });
      return new Response(JSON.stringify({ events: [{ eventAction: 'expiration', eventDate: '2027-01-01T00:00:00Z' }] }));
    };
    await expect(domainInfo('x.com', { fetchImpl })).resolves.toMatchObject({ known: true, registered: true });
    expect(calls).toHaveLength(2);
  });
});
