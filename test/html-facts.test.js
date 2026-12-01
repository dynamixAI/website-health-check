import { describe, it, expect } from 'vitest';
import { extractFacts } from '../src/lib/html-facts.js';

const NOW = new Date('2026-11-30T12:00:00Z');

const GOOD = `<!doctype html><html><head>
<title>Smith Plumbing | Plumber in Wigan</title>
<meta name="description" content="Local plumber in Wigan &amp; Leigh.">
<meta name="viewport" content="width=device-width, initial-scale=1">
</head><body>
<a href="tel:01942000000">Call us</a>
<a href="mailto:info@smithplumbing.co.uk?subject=Hi">Email</a>
<form action="/contact"></form>
<script>var x = "© 2001 fake@gmail.com";</script>
<footer>&copy; 2024 - 2026 Smith Plumbing</footer>
</body></html>`;

describe('extractFacts', () => {
  it('reads a well built page', () => {
    const f = extractFacts(GOOD, { now: NOW });
    expect(f.title).toBe('Smith Plumbing | Plumber in Wigan');
    expect(f.description).toBe('Local plumber in Wigan & Leigh.');
    expect(f.hasViewport).toBe(true);
    expect(f.telLinks).toBe(1);
    expect(f.emails).toEqual(['info@smithplumbing.co.uk']);
    expect(f.freeEmails).toEqual([]);
    expect(f.hasForm).toBe(true);
    expect(f.copyrightYear).toBe(2026);
    expect(f.noindex).toBe(false);
  });

  it('ignores text inside scripts', () => {
    const f = extractFacts(GOOD, { now: NOW });
    expect(f.emails).not.toContain('fake@gmail.com');
  });

  it('spots a free email address and an old footer', () => {
    const f = extractFacts('<p>Email joe.bloggs@hotmail.co.uk</p><p>Copyright 2017 Joe</p>', { now: NOW });
    expect(f.freeEmails).toEqual(['joe.bloggs@hotmail.co.uk']);
    expect(f.copyrightYear).toBe(2017);
  });

  it('spots noindex and a missing viewport', () => {
    const f = extractFacts('<meta name="robots" content="NOINDEX, follow"><title>x</title>', { now: NOW });
    expect(f.noindex).toBe(true);
    expect(f.hasViewport).toBe(false);
  });

  it('copes with empty or odd input', () => {
    expect(extractFacts('', { now: NOW }).title).toBe('');
    expect(extractFacts(undefined, { now: NOW }).emails).toEqual([]);
    expect(extractFacts('<title>unclosed', { now: NOW }).title).toBe('');
  });

  it('reads the new page facts', () => {
    const page = `<html lang="en"><head><meta name="generator" content="WordPress 5.8.2">
      <meta property="og:image" content="https://a.co.uk/share.jpg"></head><body>
      <p>Call 01942 123 456</p><p>1 High St, Wigan WN1 1AA</p>
      <img src="http://a.co.uk/x.jpg"><img src="b.jpg" alt=""><img src="c.jpg">
      <script src="http://cdn.example/old.js"></script>
      <a href="/privacy-policy">Privacy</a></body></html>`;
    const f = extractFacts(page, { now: NOW });
    expect(f.phoneText).toBe('01942 123 456');
    expect(f.hasAddress).toBe(true);
    expect(f.hasPrivacy).toBe(true);
    expect(f.mixedContent).toBe(2);
    expect(f.images).toBe(3);
    expect(f.missingAlt).toBe(2);
    expect(f.shareImage).toBe(true);
    expect(f.cms).toEqual({ name: 'WordPress', major: 5, minor: 8, version: '5.8' });
  });

  it('spots mobile and +44 numbers, and leaves out what is missing', () => {
    expect(extractFacts('<p>Ring 07700 900123</p>', { now: NOW }).phoneText).toBe('07700 900123');
    expect(extractFacts('<p>Ring +44 7700 900123</p>', { now: NOW }).phoneText).toBe('+44 7700 900123');
    const f = extractFacts('<p>We fix boilers in Wigan, est. 1998</p><form></form>', { now: NOW });
    expect(f.phoneText).toBe('');
    expect(f.hasAddress).toBe(false);
    expect(f.hasPrivacy).toBe(false);
    expect(f.shareImage).toBe(false);
    expect(f.cms).toBe(null);
  });

  it('notices a phone number that is only in the page code, and contact links', () => {
    const page = '<script type="application/ld+json">{"telephone":"01942 583386"}</script>'
      + '<div id="app">Loading menu</div><a href="/contact-us">Contact Us</a>';
    const f = extractFacts(page, { now: NOW });
    expect(f.phoneText).toBe('');
    expect(f.phoneInCode).toBe(true);
    expect(f.contactLink).toBe(true);
    const plain = extractFacts('<p>Call 01942 583386</p>', { now: NOW });
    expect(plain.phoneInCode).toBe(false);
    expect(plain.contactLink).toBe(false);
  });

  it('counts a locations or find us page as a way to reach them', () => {
    for (const href of ['/locations/', 'https://www.sqew.uk/locations/', '/find-us', '/stores', '/our-stores/', '/get-in-touch']) {
      expect(extractFacts(`<a href="${href}">x</a>`, { now: NOW }).contactLink).toBe(true);
    }
    for (const href of ['/menu', '/about', '/storeroom-tips', '/allocations']) {
      expect(extractFacts(`<a href="${href}">x</a>`, { now: NOW }).contactLink).toBe(false);
    }
  });

  it('ignores years in the future', () => {
    expect(extractFacts('<p>© 2099</p>', { now: NOW }).copyrightYear).toBe(null);
  });

  it('stays fast on hostile pages built to slow it down', () => {
    const hostile = [
      '<a '.repeat(200_000),
      '<script>'.repeat(50_000),
      '<' + 'a'.repeat(400_000),
      `${'copyright '.repeat(50_000)}`,
      `${'a'.repeat(300_000)}@`,
      '<meta name="x" content="' + '"'.repeat(100_000),
      '0'.repeat(400_000),
      'A1'.repeat(200_000),
      '<img '.repeat(100_000),
      '+44 '.repeat(100_000),
      'WN1 '.repeat(100_000),
      'PostalAddress'.repeat(30_000),
    ];
    for (const page of hostile) {
      const start = performance.now();
      extractFacts(page, { now: NOW });
      expect(performance.now() - start).toBeLessThan(50);
    }
  });

  it('reads the footer of a big page whose bulk is scripts and styles', () => {
    const big = `<script>${'var x = 1;'.repeat(20_000)}</script><style>${'.a{}'.repeat(20_000)}</style><svg>${'<path d="M0"/>'.repeat(5_000)}</svg>`;
    const page = `<title>Iso</title>${big}<main>${'<a href="/m">Menu</a>'.repeat(60)}</main>${big}<footer>copyright 2019</footer>${big}`;
    expect(page.length).toBeGreaterThan(500_000);
    const f = extractFacts(page, { now: NOW });
    expect(f.copyrightYear).toBe(2019);
    expect(f.linkCount).toBe(60);
    expect(f.scripts).toBe(3);
  });

  it('only counts a hidden number when it is in the business details', () => {
    const tracking = '<script>var id = "01234567890";</script><p>Hello</p>';
    expect(extractFacts(tracking, { now: NOW }).phoneInCode).toBe(false);
    const micro = '<span itemprop="telephone" content="01942 583386"></span>';
    expect(extractFacts(micro, { now: NOW }).phoneInCode).toBe(true);
  });

  it('keeps the top and bottom of very large pages', () => {
    const page = `<title>Top</title>${'x'.repeat(2_000_000)}<footer>© 2026</footer>`;
    const f = extractFacts(page, { now: NOW });
    expect(f.title).toBe('Top');
    expect(f.copyrightYear).toBe(2026);
  });
});
