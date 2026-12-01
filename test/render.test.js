import { describe, it, expect } from 'vitest';
import { renderPage } from '../src/lib/render.js';

const browserGiving = (result) => ({ calls: [], quickAction(action, opts) { this.calls.push({ action, opts }); return Promise.resolve(result); } });

describe('renderPage', () => {
  it('returns the finished page from a Response', async () => {
    const browser = browserGiving(new Response('<p>hello</p>', { headers: { 'content-type': 'text/html' } }));
    expect(await renderPage(browser, 'https://a.co.uk/')).toBe('<p>hello</p>');
    expect(browser.calls[0].action).toBe('content');
    expect(browser.calls[0].opts.url).toBe('https://a.co.uk/');
    expect(browser.calls[0].opts.rejectResourceTypes).toContain('image');
  });

  it('accepts a plain string or a JSON wrapper', async () => {
    expect(await renderPage(browserGiving('<p>hi</p>'), 'https://a.co.uk/')).toBe('<p>hi</p>');
    const wrapped = new Response(JSON.stringify({ success: true, result: '<p>yo</p>' }), { headers: { 'content-type': 'application/json' } });
    expect(await renderPage(browserGiving(wrapped), 'https://a.co.uk/')).toBe('<p>yo</p>');
  });

  it('returns null when there is no browser, it fails, or it says no', async () => {
    expect(await renderPage(undefined, 'https://a.co.uk/')).toBeNull();
    expect(await renderPage({ quickAction: () => Promise.reject(new Error('limit')) }, 'https://a.co.uk/')).toBeNull();
    expect(await renderPage(browserGiving(new Response('busy', { status: 429 })), 'https://a.co.uk/')).toBeNull();
    expect(await renderPage(browserGiving(''), 'https://a.co.uk/')).toBeNull();
  });

  it('gives up on a browser that never answers', async () => {
    const stuck = { quickAction: () => new Promise(() => {}) };
    expect(await renderPage(stuck, 'https://a.co.uk/', { timeoutMs: 10 })).toBeNull();
  }, 5000);
});
