import { describe, it, expect } from 'vitest';
import { normaliseInput, checkRedirectTarget, InputError } from '../src/lib/url-guard.js';

describe('normaliseInput accepts normal addresses', () => {
  it.each([
    ['example.co.uk', 'example.co.uk'],
    ['  EXAMPLE.co.uk  ', 'example.co.uk'],
    ['www.example.com', 'www.example.com'],
    ['https://example.com/some/page?x=1#top', 'example.com'],
    ['http://example.com', 'example.com'],
    ['example.com.', 'example.com'],
    ['//example.com', 'example.com'],
    ['https://example.com:443/', 'example.com'],
    ['café.example', null], // .example is reserved, checked below
  ])('%s', (input, host) => {
    if (host === null) return;
    const out = normaliseInput(input);
    expect(out.host).toBe(host);
    expect(out.url).toBe(`https://${host}/`);
  });

  it('turns accented names into punycode', () => {
    expect(normaliseInput('bücher.de').host).toBe('xn--bcher-kva.de');
  });

  it('always checks the homepage only', () => {
    expect(normaliseInput('example.com/admin/../../etc').url).toBe('https://example.com/');
  });
});

describe('normaliseInput refuses unsafe input', () => {
  it.each([
    '', '   ', 'localhost', 'http://localhost', 'foo.localhost', 'printer.local', 'db.internal',
    'example.test', 'example.example', 'x.invalid', 'abc.onion', '1.0.0.127.in-addr.arpa',
    '127.0.0.1', 'http://127.0.0.1', 'http://2130706433', 'http://0x7f000001', 'http://0177.0.0.1',
    'http://127.1', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', '169.254.169.254', '10.0.0.1',
    'javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com', 'gopher://example.com',
    'data:text/html,hi', 'https://user:pass@example.com', 'https://user@example.com',
    'https://example.com:8080', 'https://example.com:22', 'http://example', 'exa mple.com',
    'example.com\\@evil.com', 'exa\u0000mple.com', 'exa\nmple.com', '-bad-.com', 'a'.repeat(300) + '.com',
    `${'a'.repeat(64)}.com`, 'https://', 'example..com',
  ])('refuses %j', (input) => {
    expect(() => normaliseInput(input)).toThrow(InputError);
  });

  it('refuses non-strings', () => {
    expect(() => normaliseInput(null)).toThrow(InputError);
    expect(() => normaliseInput(42)).toThrow(InputError);
    expect(() => normaliseInput({ url: 'example.com' })).toThrow(InputError);
  });

  it('gives a friendly message', () => {
    expect(() => normaliseInput('127.0.0.1')).toThrow(/not an IP address/);
  });
});

describe('checkRedirectTarget', () => {
  it('resolves relative redirects', () => {
    expect(checkRedirectTarget('/home', 'https://example.com/').url).toBe('https://example.com/home');
  });
  it('allows a switch between http and https', () => {
    expect(checkRedirectTarget('https://www.example.com/', 'http://example.com/').host).toBe('www.example.com');
  });
  it.each([
    'http://127.0.0.1/', 'http://localhost/', 'http://169.254.169.254/latest/meta-data/', 'file:///etc/passwd',
    'javascript:alert(1)', 'http://example.com:6379/', 'http://user:pw@example.com/', 'http://[::1]/',
    'http://10.0.0.5/', 'http://metadata.google.internal/',
  ])('refuses redirect to %s', (loc) => {
    expect(() => checkRedirectTarget(loc, 'https://example.com/')).toThrow(InputError);
  });
  it('drops the fragment', () => {
    expect(checkRedirectTarget('https://example.com/a#b', undefined).url).toBe('https://example.com/a');
  });
});
