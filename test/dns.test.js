import { describe, it, expect } from 'vitest';
import { resolvePublicHost, emailRecords, lookup, UnsafeHostError } from '../src/lib/dns.js';
import { fakeNet } from './helpers.js';

describe('resolvePublicHost', () => {
  it('accepts a public address', async () => {
    const fetchImpl = fakeNet({ dns: { 'example.com': { A: ['93.184.216.34'] } } });
    await expect(resolvePublicHost('example.com', { fetchImpl })).resolves.toMatchObject({ exists: true });
  });

  it.each([['A', '127.0.0.1'], ['A', '10.1.2.3'], ['A', '169.254.169.254'], ['AAAA', '::1'], ['AAAA', 'fd00::1']])(
    'refuses a name pointing at private %s %s', async (type, ip) => {
      const fetchImpl = fakeNet({ dns: { 'evil.com': { [type]: [ip] } } });
      await expect(resolvePublicHost('evil.com', { fetchImpl })).rejects.toBeInstanceOf(UnsafeHostError);
    },
  );

  it('refuses when even one of several addresses is private', async () => {
    const fetchImpl = fakeNet({ dns: { 'mixed.com': { A: ['93.184.216.34', '192.168.0.10'] } } });
    await expect(resolvePublicHost('mixed.com', { fetchImpl })).rejects.toBeInstanceOf(UnsafeHostError);
  });

  it('reports a domain that does not exist', async () => {
    const fetchImpl = fakeNet({ dns: {} });
    await expect(resolvePublicHost('gone.co.uk', { fetchImpl })).resolves.toMatchObject({ exists: false, noSuchDomain: true });
  });

  it('reports a domain with no address', async () => {
    const fetchImpl = fakeNet({ dns: { 'parked.com': { A: [], AAAA: [] } } });
    await expect(resolvePublicHost('parked.com', { fetchImpl })).resolves.toMatchObject({ exists: false, noSuchDomain: false });
  });

  it('encodes the name safely in the lookup address', async () => {
    const fetchImpl = fakeNet({ dns: {} });
    await lookup('a&type=TXT', 'A', { fetchImpl });
    expect(fetchImpl.calls[0].url).toContain('name=a%26type%3DTXT&type=A');
  });
});

describe('emailRecords', () => {
  it('finds MX, SPF and DMARC', async () => {
    const fetchImpl = fakeNet({
      dns: {
        'example.com': { MX: ['10 mx.example.com.'], TXT: ['"v=spf1 include:_spf.google.com ~all"'] },
        '_dmarc.example.com': { TXT: ['"v=DMARC1; p=none"'] },
      },
    });
    await expect(emailRecords('example.com', { fetchImpl })).resolves.toEqual({ hasMx: true, hasSpf: true, hasDmarc: true });
  });

  it('notices missing records', async () => {
    const fetchImpl = fakeNet({ dns: { 'example.com': { MX: ['10 mx.example.com.'], TXT: ['"google-site-verification=x"'] } } });
    await expect(emailRecords('example.com', { fetchImpl })).resolves.toEqual({ hasMx: true, hasSpf: false, hasDmarc: false });
  });

  it('treats a null MX record as no email', async () => {
    const fetchImpl = fakeNet({ dns: { 'example.com': { MX: ['0 .'], TXT: [] } } });
    await expect(emailRecords('example.com', { fetchImpl })).resolves.toMatchObject({ hasMx: false });
  });

  it('says unknown when the lookup service fails', async () => {
    const fetchImpl = async () => { throw new Error('down'); };
    await expect(emailRecords('example.com', { fetchImpl })).resolves.toEqual({ hasMx: null, hasSpf: null, hasDmarc: null });
  });
});
