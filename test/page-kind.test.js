import { describe, it, expect } from 'vitest';
import { extractFacts } from '../src/lib/html-facts.js';
import { pageKind, missingDetails, needsBrowser } from '../src/lib/page-kind.js';

const NOW = new Date('2026-11-30T12:00:00Z');
const words = 'We are a family run pub in the Peak District serving food every day. '.repeat(6);
const links = (n) => Array.from({ length: n }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('');
const facts = (html) => extractFacts(html, { now: NOW });

// a finished page, like dynamixai.co.uk
const FINISHED = `<html><head><title>Smith</title></head><body>${links(20)}<p>${words}</p>
  <a href="tel:01942000000">01942 000000</a><p>WN1 1AA</p></body></html>`;
// an empty shell filled in by JavaScript, like a Foodhub takeaway site
const SHELL = '<html><head><title>Agha</title><script src="/app.js"></script></head><body><div id="root"></div></body></html>';
// a JavaScript app with some content, but its footer built later, like Farmhouse Inns
const PARTIAL = `<html><head><title>Inns</title><script id="__NEXT_DATA__">{}</script></head><body><div id="__next">
  ${links(40)}<p>${words}</p></div></body></html>`;

describe('pageKind', () => {
  it('trusts a finished page', () => {
    expect(pageKind(facts(FINISHED))).toBe('page');
    expect(needsBrowser('page', facts(FINISHED))).toBe(false);
  });

  it('spots an empty shell and always opens it in a browser', () => {
    expect(pageKind(facts(SHELL))).toBe('shell');
    expect(needsBrowser('shell', facts(SHELL))).toBe(true);
  });

  it('spots a JavaScript app and only opens it when something looks missing', () => {
    const f = facts(PARTIAL);
    expect(pageKind(f)).toBe('app');
    expect(missingDetails(f)).toContain('phone');
    expect(needsBrowser('app', f)).toBe(true);
    const complete = facts(PARTIAL.replace('</div></body>', '<a href="tel:01942000000">Call</a><p>DE45 1AA</p></div></body>'));
    expect(missingDetails(complete)).toEqual([]);
    expect(needsBrowser('app', complete)).toBe(false);
  });

  it('treats a "please turn on JavaScript" page with few links as a shell', () => {
    const page = `<html><body><script src="/app.js"></script><noscript>You need to enable JavaScript to run this app.</noscript>${links(8)}<p>${words}</p></body></html>`;
    expect(pageKind(facts(page))).toBe('shell');
  });

  it('copes with no facts', () => {
    expect(pageKind(null)).toBe('page');
    expect(missingDetails(null)).toEqual([]);
  });
});

describe('pageKind on simple pages', () => {
  it('trusts a short page with no code on it', () => {
    const page = '<html><body><p>Smith Plumbing</p><a href="tel:01942000000">Call</a></body></html>';
    expect(pageKind(facts(page))).toBe('page');
  });

  it('doesn\'t count business details blocks as code', () => {
    const page = '<html><head><script type="application/ld+json">{"telephone":"01942 000000"}</script></head><body><p>Smith</p></body></html>';
    expect(facts(page).scripts).toBe(0);
    expect(pageKind(facts(page))).toBe('page');
  });

  it('trusts a page with a few links and plenty of words, even with scripts', () => {
    const page = `<html><body><script src="/menu.js"></script>${links(3)}<p>${words}</p></body></html>`;
    expect(pageKind(facts(page))).toBe('page');
  });
});

describe('pageKind on forwarding pages', () => {
  it('opens a page that forwards to another address in the browser', () => {
    const page = '<html><head><meta http-equiv="refresh" content="0; url=/home/"></head><body></body></html>';
    expect(pageKind(facts(page))).toBe('shell');
    const frames = '<html><frameset><frame src="/main.html"></frameset></html>';
    expect(pageKind(facts(frames))).toBe('shell');
  });
});
