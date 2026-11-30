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
    ];
    for (const page of hostile) {
      const start = performance.now();
      extractFacts(page, { now: NOW });
      expect(performance.now() - start).toBeLessThan(50);
    }
  });

  it('keeps the top and bottom of very large pages', () => {
    const page = `<title>Top</title>${'x'.repeat(2_000_000)}<footer>© 2026</footer>`;
    const f = extractFacts(page, { now: NOW });
    expect(f.title).toBe('Top');
    expect(f.copyrightYear).toBe(2026);
  });
});
