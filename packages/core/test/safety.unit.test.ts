import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assertPublicUrl, BlockedAddressError, isPublicAddress, isValidNip, normalizeKrs, pkceChallenge, safeFetch, SecretBox } from '../src/index.js';

describe('SecretBox', () => {
  const box = new SecretBox(randomBytes(32).toString('base64'));
  it('round-trips and never repeats a ciphertext', () => {
    const [a, b] = [box.seal('токен', 'google'), box.seal('токен', 'google')];
    expect(a).not.toBe(b);
    expect(box.open(a, 'google')).toBe('токен');
  });
  it('rejects tampering, another purpose and another key', () => {
    const sealed = box.seal('secret', 'google');
    expect(() => box.open(`${sealed.slice(0, -2)}AA`, 'google')).toThrow();
    expect(() => box.open(sealed, 'telegram')).toThrow();
    expect(() => new SecretBox(randomBytes(32).toString('base64')).open(sealed, 'google')).toThrow();
  });
  it('refuses short keys', () => {
    expect(() => new SecretBox('c2hvcnQ=')).toThrow(/32 bytes/);
  });
});

describe('pkceChallenge', () => {
  it('matches the example in RFC 7636', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});

describe('SSRF protection', () => {
  it.each(['127.0.0.1', '10.0.0.5', '172.17.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '100.64.0.1', 'not-an-ip'])('treats %s as private', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
  it('allows public addresses', () => {
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
  });
  it.each(['http://localhost/', 'http://db:5432/', 'http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'file:///etc/passwd', 'http://printer.local/', 'https://user:pass@example.com/'])('refuses %s', (url) => {
    expect(() => assertPublicUrl(url)).toThrow(BlockedAddressError);
  });
  it('refuses a public name that resolves to a private address', async () => {
    const server = createServer((_request, response) => response.end('internal')).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    /* localtest.me is a public DNS name for 127.0.0.1; offline the lookup itself fails. */
    await expect(safeFetch(`http://localtest.me:${port}/`, { timeoutMs: 8000 })).rejects.toThrow();
    server.close();
  });
});

describe('Polish registry numbers', () => {
  it('checks the NIP checksum', () => {
    expect(isValidNip('526-025-09-95')).toBe(true);
    expect(isValidNip('5260250996')).toBe(false);
    expect(isValidNip('123')).toBe(false);
  });
  it('pads KRS', () => {
    expect(normalizeKrs('19193')).toBe('0000019193');
    expect(normalizeKrs('')).toBeNull();
  });
});
