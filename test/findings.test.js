import { describe, it, expect } from 'vitest';
import { buildReport, sharedPlatform } from '../src/lib/findings.js';

const NOW = new Date('2026-11-30T12:00:00Z');
const ids = (list) => list.map((f) => f.id);
const okFacts = {
  title: 'Smith Plumbing', description: 'Plumber in Wigan', hasViewport: true, noindex: false,
  telLinks: 1, emails: ['info@smith.co.uk'], freeEmails: [], hasForm: true, copyrightYear: 2026,
  phoneText: '01942 000000', hasAddress: true, hasPrivacy: true, mixedContent: 0, images: 4, missingAlt: 0,
  shareImage: true, cms: null,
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
    expect(r.findings.soon.find((f) => f.id === 'no-tap-to-call').detail).toContain('01942 000000');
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
    expect(ids(r.findings.soon)).toContain('hidden-from-ai');
  });

  it('labels each finding with where it came from', () => {
    const r = buildReport({ ...base, domain: { known: true, registered: true, expires: '2026-12-10T00:00:00Z' }, facts: { ...okFacts, title: '' } });
    expect(r.findings.urgent.find((f) => f.id === 'domain-expiring').from).toBe('From official records');
    expect(r.findings.nice.find((f) => f.id === 'no-title').from).toBe('From reading your homepage');
  });

  it('leaves out missing-detail checks and says so when the page could not be fully read', () => {
    const app = { ...okFacts, telLinks: 0, phoneText: '', phoneInCode: false, hasForm: false, emails: [], hasAddress: false, contactLink: false };
    const r = buildReport({ ...base, facts: app, reading: { kind: 'app', browser: 'unavailable', raw: app } });
    const all = ids([...r.findings.urgent, ...r.findings.soon, ...r.findings.nice]);
    expect(all).not.toContain('no-phone');
    expect(all).not.toContain('no-contact');
    expect(all).not.toContain('no-location');
    expect(r.notes[0]).toContain('couldn\'t fully read');
  });

  it('says AI assistants can\'t see a phone number that only appears after JavaScript', () => {
    const raw = { ...okFacts, telLinks: 0, phoneText: '', phoneInCode: false };
    const r = buildReport({ ...base, facts: okFacts, reading: { kind: 'app', browser: 'used', raw } });
    expect(ids(r.findings.nice)).toContain('phone-hidden-from-ai');
    expect(ids(r.findings.soon)).not.toContain('no-phone');
    expect(r.notes).toEqual([]);
  });

  it('says AI assistants can\'t read a homepage that is empty until JavaScript runs', () => {
    const raw = { ...okFacts, telLinks: 0, phoneText: '', hasForm: false, emails: [], sampleText: '' };
    const r = buildReport({ ...base, facts: okFacts, reading: { kind: 'shell', browser: 'used', raw } });
    const ai = r.findings.soon.find((f) => f.id === 'hidden-from-ai');
    expect(ai.title).toBe('AI assistants can\'t read your homepage');
    expect(ids(r.findings.soon)).not.toContain('no-contact');
  });

  it('still flags missing contact details on a normal page', () => {
    const r = buildReport({ ...base, facts: { ...okFacts, telLinks: 0, phoneText: '', hasForm: false, emails: [] } });
    expect(ids(r.findings.soon)).toEqual(expect.arrayContaining(['no-phone', 'no-contact']));
    expect(ids(r.findings.soon)).not.toContain('hidden-from-ai');
  });

  it('says the number isn\'t shown when it\'s only in the hidden business details', () => {
    const r = buildReport({ ...base, facts: { ...okFacts, telLinks: 0, phoneText: '', phoneInCode: true, hasForm: false, emails: [] } });
    expect(ids(r.findings.soon)).toContain('phone-not-shown');
    expect(ids(r.findings.soon)).not.toContain('no-phone');
    expect(ids(r.findings.soon)).not.toContain('no-contact');
  });

  it('says nothing about the phone when a JavaScript page couldn\'t be fully read', () => {
    const facts = { ...okFacts, telLinks: 0, phoneText: '', phoneInCode: true, hasForm: false, emails: [] };
    const r = buildReport({ ...base, facts, reading: { kind: 'app', browser: 'unavailable', raw: facts } });
    expect(ids(r.findings.soon)).not.toContain('phone-not-shown');
    expect(ids(r.findings.soon)).not.toContain('no-phone');
  });

  it('counts a contact page link or a phone number as a way to get in touch', () => {
    const none = { ...okFacts, telLinks: 0, phoneText: '', hasForm: false, emails: [] };
    expect(ids(buildReport({ ...base, facts: { ...none, contactLink: true } }).findings.soon)).not.toContain('no-contact');
    expect(ids(buildReport({ ...base, facts: { ...none, phoneText: '01942 000000' } }).findings.soon)).not.toContain('no-contact');
    expect(ids(buildReport({ ...base, facts: none }).findings.soon)).toContain('no-contact');
  });

  it('warns when emails to the site\'s own address will bounce', () => {
    const r = buildReport({ ...base, email: { hasMx: false, hasSpf: false, hasDmarc: false } });
    expect(ids(r.findings.urgent)).toContain('email-bounce');
    expect(r.findings.urgent.find((f) => f.id === 'email-bounce').detail).toContain('info@smith.co.uk');
  });

  it('does not warn about bouncing when the email is elsewhere or unknown', () => {
    const gmail = { ...okFacts, emails: ['smith@gmail.com'], freeEmails: ['smith@gmail.com'] };
    expect(ids(buildReport({ ...base, facts: gmail, email: { hasMx: false } }).findings.urgent)).not.toContain('email-bounce');
    expect(ids(buildReport({ ...base, email: { hasMx: null } }).findings.urgent)).not.toContain('email-bounce');
  });

  it('flags a broken padlock, an old WordPress and a missing privacy link', () => {
    const r = buildReport({
      ...base,
      facts: { ...okFacts, mixedContent: 2, hasPrivacy: false, cms: { name: 'WordPress', major: 5, minor: 8, version: '5.8' } },
    });
    expect(ids(r.findings.soon).sort()).toEqual(['mixed-content', 'no-privacy', 'old-cms']);
    expect(r.findings.soon.find((f) => f.id === 'old-cms').detail).toContain('WordPress 5.8');
  });

  it('leaves recent WordPress and form-free pages alone', () => {
    const r = buildReport({
      ...base,
      facts: { ...okFacts, hasForm: false, hasPrivacy: false, cms: { name: 'WordPress', major: 6, minor: 6, version: '6.6' } },
    });
    expect(ids(r.findings.soon)).toEqual([]);
  });

  it('adds the nice-to-haves for location, sharing and image descriptions', () => {
    const r = buildReport({ ...base, facts: { ...okFacts, hasAddress: false, shareImage: false, images: 6, missingAlt: 5 } });
    expect(ids(r.findings.nice).sort()).toEqual(['missing-alt', 'no-location', 'no-share-image']);
  });

  it('reports the follow-up checks', () => {
    const r = buildReport({
      ...base,
      extras: { www: { host: 'www.smith.co.uk', ok: false }, http: { servesPage: true }, robotsBlocked: true },
    });
    expect(ids(r.findings.urgent).sort()).toEqual(['robots-blocked', 'www-broken']);
    expect(ids(r.findings.soon)).toContain('no-https-redirect');
    expect(r.findings.urgent.find((f) => f.id === 'www-broken').title).toContain('www.smith.co.uk');
  });

  it('lists passed follow-up checks under what\'s working', () => {
    const r = buildReport({ ...base, extras: { www: { host: 'www.smith.co.uk', ok: true }, http: { servesPage: false, toHttps: true }, robotsBlocked: false, robotsOk: true } });
    expect(r.summary).toEqual({ urgent: 0, soon: 0, nice: 0 });
    expect(r.good).toEqual(expect.arrayContaining([
      'Your site works with and without www.',
      'Visitors who type http:// are sent to the secure version.',
      'Google is allowed to look at your site.',
    ]));
  });

  it('stays quiet when a follow-up check was inconclusive', () => {
    const r = buildReport({ ...base, extras: { www: { host: 'www.smith.co.uk', ok: null }, http: { servesPage: false }, robotsBlocked: false } });
    expect(r.summary).toEqual({ urgent: 0, soon: 0, nice: 0 });
  });

  it('explains a registered domain that points nowhere', () => {
    const r = buildReport({ ...base, dns: { exists: false, noSuchDomain: false }, page: { ok: false, problem: 'no-address' }, facts: null });
    expect(ids(r.findings.urgent)).toEqual(['no-address']);
  });
});
