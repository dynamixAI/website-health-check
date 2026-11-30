import { describe, it, expect } from 'vitest';
import { blocksWholeSite } from '../src/lib/robots.js';

describe('blocksWholeSite', () => {
  it.each([
    'User-agent: *\nDisallow: /',
    'user-agent: *\r\ndisallow: /   # temporary',
    'User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow:',
    'User-agent: bingbot\nUser-agent: *\nDisallow: /',
  ])('spots a full block: %j', (text) => expect(blocksWholeSite(text)).toBe(true));

  it.each([
    '',
    'User-agent: *\nDisallow:',
    'User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php',
    'User-agent: *\nDisallow: /\nAllow: /$',
    'User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nDisallow:',
    'User-agent: BadBot\nDisallow: /',
    '<!doctype html><html><body>Not found</body></html>',
    'Disallow: /',
  ])('does not claim a block for %j', (text) => expect(blocksWholeSite(text)).toBe(false));

  it('copes with huge or odd input quickly', () => {
    const start = performance.now();
    blocksWholeSite('User-agent: *\n'.repeat(200_000));
    blocksWholeSite(':'.repeat(1_000_000));
    blocksWholeSite(null);
    expect(performance.now() - start).toBeLessThan(50);
  });
});
