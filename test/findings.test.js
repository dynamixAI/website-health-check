import { describe, it, expect } from 'vitest';
import { buildReport, sharedPlatform } from '../src/lib/findings.js';

const NOW = new Date('2026-11-30T12:00:00Z');
const ids = (list) => list.map((f) => f.id);
const okFacts = {
  title: 'Smith Plumbing', description: 'Plumber in Wigan', hasViewport: true, noindex: false,
  telLinks: 1, emails: ['info@smith.co.uk'], freeEmails: [], hasForm: true, copyrightYear: 2026,
  sampleText: 'Smith Plumbing, your local plumber in Wigan. '.repeat(10),
};
const base = {
  host: 'smith.co.uk',
  dns: { exists: true },
  domain: { known: true, registered: true, expires: '2028-01-01T00:00:00Z' },
  page: { ok: true, status: 200, finalUrl: 'https://smith.co.uk/', timeMs: 400 },
  facts: okFacts,
  email: { hasMx: true, hasSpf: true, hasDmarc: true },
  now: NOW,
};

describe('buildReport', () => {
  it('gives a clean report for a healthy site', () => {
    const r = buildReport(base);
    expect(r.summary).toEqual({ urgent: 0, soon: 0, nice: 0 });
    expect(r.good.length).toBeGreaterThan(2);
    expect(r.site).toBe('smith.co.uk');
  });

  it('flags a domain that no longer exists and nothing else about the site', () => {
    const r = buildReport({ ...base, dns: { exists: false, noSuchDomain: true }, domain: { known: true, registered: false }, page: null, facts: null });
    expect(ids(r.findings.urgent)).toEqual(['domain-gone']);
  });

  it('warns when the domain expires within 30 days', () => {
    const r = buildReport({ ...base, domain: { known: true, registered: true, expires: '2026-12-10T00:00:00Z' } });
    expect(ids(r.findings.urgent)).toContain('domain-expiring');
    expect(r.findings.urgent[0].detail).toContain('10 December 2026');
  });

  it('puts an expiry in 60 days under fix soon', () => {
    const r = buildReport({ ...base, domain: { known: true, registered: true, expires: '2027-01-29T00:00:00Z' } });
    expect(ids(r.findings.soon)).toContain('domain-expiring');
  });

  it('explains a certificate problem', () => {
    const r = buildReport({ ...base, page: { ok: false, problem: 'tls' }, facts: null });
    expect(ids(r.findings.urgent)).toEqual(['security-warning']);
  });

  it('explains a site with no secure version', () => {
    const r = buildReport({ ...base, page: { ok: false, problem: 'refused' }, httpPage: { ok: true, status: 200 }, facts: null });
    expect(ids(r.findings.urgent)).toEqual(['no-https']);
  });

  it('flags a site that sends visitors to someone else', () => {
    const r = buildReport({ ...base, page: { ...base.page, finalUrl: 'https://riverside-roofing.com/' } });
    expect(ids(r.findings.urgent)).toContain('sends-elsewhere');
  });

  it('does not flag a move to www or https on the same domain', () => {
    const r = buildReport({ ...base, page: { ...base.page, finalUrl: 'https://www.smith.co.uk/home' } });
    expect(ids(r.findings.urgent)).not.toContain('sends-elsewhere');
  });

  it('flags holding pages', () => {
    const r = buildReport({ ...base, facts: { ...okFacts, title: 'Website coming soon' } });
    expect(ids(r.findings.urgent)).toContain('holding-page');
  });

  it('collects the fix-soon problems', () => {
    const r = buildReport({
      ...base,
      facts: { ...okFacts, telLinks: 0, hasForm: false, emails: ['joe@hotmail.com'], freeEmails: ['joe@hotmail.com'], copyrightYear: 2019, hasViewport: false },
    });
    expect(ids(r.findings.soon).sort()).toEqual(['free-email', 'no-tap-to-call', 'not-mobile', 'old-copyright']);
    expect(r.findings.soon.find((f) => f.id === 'free-email').fix).toContain('info@smith.co.uk');
  });

  it('does not call last year\'s copyright old', () => {
    const r = buildReport({ ...base, facts: { ...okFacts, copyrightYear: 2025 } });
    expect(ids(r.findings.soon)).not.toContain('old-copyright');
  });

  it('only raises email security when the domain takes email', () => {
    expect(ids(buildReport({ ...base, email: { hasMx: true, hasSpf: false, hasDmarc: true } }).findings.nice)).toContain('email-security');
    expect(ids(buildReport({ ...base, email: { hasMx: false, hasSpf: false, hasDmarc: false } }).findings.nice)).not.toContain('email-security');
  });

  it('treats an error page as urgent', () => {
    const r = buildReport({ ...base, page: { ...base.page, status: 503 } });
    expect(ids(r.findings.urgent)).toContain('site-error');
  });

  it('spots free builder addresses and skips the builder\'s own domain checks', () => {
    expect(sharedPlatform('bookingtophails.square.site')).toBe('square.site');
    expect(sharedPlatform('square.site')).toBe(null);
    expect(sharedPlatform('smith.co.uk')).toBe(null);
    const r = buildReport({
      ...base,
      host: 'nails.square.site',
      domain: { known: true, registered: true, expires: '2026-12-05T00:00:00Z' },
      page: { ...base.page, finalUrl: 'https://nails.square.site/' },
      email: { hasMx: true, hasSpf: false, hasDmarc: false },
      facts: { ...okFacts, freeEmails: ['nails@gmail.com'] },
    });
    expect(ids(r.findings.soon)).toContain('free-address');
    expect(ids(r.findings.urgent)).not.toContain('domain-expiring');
    expect(ids(r.findings.nice)).not.toContain('email-security');
    expect(r.good.join(' ')).not.toContain('registered until');
    const freeEmail = r.findings.soon.find((f) => f.id === 'free-email');
    expect(freeEmail.fix).not.toContain('square.site');
  });

  it('does not claim missing contact details on a page built by JavaScript', () => {
    const r = buildReport({ ...base, facts: { ...okFacts, telLinks: 0, hasForm: false, emails: [], sampleText: 'Loading' } });
    expect(ids(r.findings.soon)).not.toContain('no-tap-to-call');
    expect(ids(r.findings.soon)).not.toContain('no-contact');
    expect(ids(r.findings.nice)).toContain('needs-javascript');
  });

  it('still flags missing contact details on a normal page', () => {
    const r = buildReport({ ...base, facts: { ...okFacts, telLinks: 0, hasForm: false, emails: [] } });
    expect(ids(r.findings.soon)).toEqual(expect.arrayContaining(['no-tap-to-call', 'no-contact']));
    expect(ids(r.findings.nice)).not.toContain('needs-javascript');
  });

  it('explains a registered domain that points nowhere', () => {
    const r = buildReport({ ...base, dns: { exists: false, noSuchDomain: false }, page: { ok: false, problem: 'no-address' }, facts: null });
    expect(ids(r.findings.urgent)).toEqual(['no-address']);
  });
});
