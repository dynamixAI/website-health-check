import { describe, it, expect } from 'vitest';
import { isBlockedIPv4, isBlockedIPv6, parseIPv6, isIpLiteral, isBlockedIp } from '../src/lib/ip.js';

describe('IPv4', () => {
  it.each([
    '0.0.0.0', '10.0.0.1', '10.255.255.255', '100.64.0.1', '127.0.0.1', '127.255.255.254',
    '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.1', '192.168.1.1',
    '198.18.0.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255',
  ])('blocks %s', (ip) => expect(isBlockedIPv4(ip)).toBe(true));

  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '172.15.255.255', '100.128.0.1', '11.0.0.1'])(
    'allows public %s', (ip) => expect(isBlockedIPv4(ip)).toBe(false),
  );

  it.each(['1.2.3', '256.1.1.1', '01.2.3.4', '1.2.3.4.5', 'abc', ''])('treats junk %s as blocked', (ip) => {
    expect(isBlockedIPv4(ip)).toBe(true);
  });
});

describe('IPv6', () => {
  it('parses short and long forms the same', () => {
    expect(parseIPv6('2001:db8::1')).toEqual([0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]);
    expect(parseIPv6('[::1]')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseIPv6('::ffff:127.0.0.1')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]);
  });

  it.each([
    '::', '::1', '[::1]', '0:0:0:0:0:0:0:1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1', '64:ff9b::10.0.0.1',
    '2001:db8::1', '2002::1', '2001::1', '100::1',
  ])('blocks %s', (ip) => expect(isBlockedIPv6(ip)).toBe(true));

  it.each(['2606:4700:4700::1111', '2a00:1450:4009:81f::200e', '::ffff:8.8.8.8'])(
    'allows public %s', (ip) => expect(isBlockedIPv6(ip)).toBe(false),
  );

  it.each(['1::2::3', 'fe80::1%eth0', '12345::1', ':::', 'g::1', '1:2:3:4:5:6:7:8:9'])('rejects invalid %s', (ip) => {
    expect(parseIPv6(ip)).toBeNull();
    expect(isBlockedIPv6(ip)).toBe(true);
  });
});

describe('helpers', () => {
  it('spots IP literals', () => {
    expect(isIpLiteral('127.0.0.1')).toBe(true);
    expect(isIpLiteral('::1')).toBe(true);
    expect(isIpLiteral('example.com')).toBe(false);
  });
  it('blocks anything that is not an IP', () => expect(isBlockedIp('example.com')).toBe(true));
});
