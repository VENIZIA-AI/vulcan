import { describe, expect, test } from 'bun:test';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { ServerKey } from '../../transports/server-key.ts';

const base64 = (hex: string): string => {
  return Buffer.from(hex, 'hex').toString('base64');
};

const flipSign = (hex: string): string => {
  return (
    hex.slice(0, 62) + (Number.parseInt(hex.slice(62), 16) ^ 0x80).toString(16).padStart(2, '0')
  );
};

/** The eight points of small order, canonically encoded (the list libsodium refuses). */
const CANONICAL = [
  `01${'00'.repeat(31)}`,
  `ec${'ff'.repeat(30)}7f`,
  '00'.repeat(32),
  flipSign('00'.repeat(32)),
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  flipSign('26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05'),
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  flipSign('c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a'),
];

/** The same points written another way: y of p or more, or a sign bit on x = 0. */
const OTHER = [
  flipSign(`01${'00'.repeat(31)}`),
  flipSign(`ec${'ff'.repeat(30)}7f`),
  `ed${'ff'.repeat(30)}7f`,
  `ed${'ff'.repeat(31)}`,
  `ee${'ff'.repeat(30)}7f`,
  `ee${'ff'.repeat(31)}`,
];

describe('the pinned key of a udp server', () => {
  test('a real Ed25519 key is taken', () => {
    for (let index = 0; index < 50; index++) {
      const raw = generateKeyPairSync('ed25519')
        .publicKey.export({ type: 'spki', format: 'der' })
        .subarray(-32);

      expect(ServerKey.isValid({ value: raw.toString('base64') })).toBe(true);
    }
  });

  test.each([...CANONICAL, ...OTHER])('a key of small order is refused: %s', (hex) => {
    expect(ServerKey.isValid({ value: base64(hex) })).toBe(false);
  });

  // Why they are refused: under such a key a signature anyone can write verifies in a runtime that accepts it. Bun 1.5.0 does not;
  // the key check stays, so it does not depend on the runtime.
  test.each([...CANONICAL, ...OTHER])('Bun 1.5.0 rejects a forged signature under %s', (hex) => {
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(hex, 'hex').toString('base64url') },
      format: 'jwk',
    });
    const isForged = Array.from({ length: 64 }, (_, index) => {
      return Buffer.from(`message ${index}`);
    }).some((message) => {
      return CANONICAL.some((point) => {
        return verify(null, message, key, Buffer.from(point + '00'.repeat(32), 'hex'));
      });
    });

    expect(isForged).toBe(false);
  });

  test('a y of p or more is refused, small order or not', () => {
    expect(ServerKey.isValid({ value: base64('ff'.repeat(32)) })).toBe(false);

    for (let over = 0; over <= 18; over++) {
      const hex = (0xed + over).toString(16) + 'ff'.repeat(30) + '7f';

      expect(ServerKey.isValid({ value: base64(hex) })).toBe(false);
    }
  });

  test('anything but 32 bytes of canonical base64 is refused', () => {
    const good = Buffer.alloc(32, 1).toString('base64');

    // The same bytes with a bit set that the padding ignores, and one byte too many.
    const dirty = `${good.slice(0, 42)}F=`;

    expect(Buffer.from(dirty, 'base64').toString('base64')).toBe(good);

    const long = Buffer.alloc(33, 1).toString('base64');

    const badKeys = ['AAAA', good.slice(0, -1), `${good}\n`, dirty, long, 5, undefined];

    for (const value of badKeys) {
      expect(ServerKey.isValid({ value })).toBe(false);
    }
  });
});
