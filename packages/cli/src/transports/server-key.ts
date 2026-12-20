import { TransportLimits } from './constants.ts';

/** The field of curve25519, and the y coordinates its eight points of small order have, modulo it. */
const P = 2n ** 255n - 19n;

const Y8 = 2707385501144840649318225287225658788936804267575313519463743609750303402022n;

const SMALL_ORDER = new Set([0n, 1n, P - 1n, Y8, P - Y8]);

/** The Ed25519 public key a udp server is pinned by. It imports nothing but constants, so a hook may load it. */
export class ServerKey {
  /**
   * 32 raw bytes in base64, canonically encoded, and no point of small order: under one of those anyone can sign, so the
   * pin would let every sender through.
   */
  static isValid(opts: { value: unknown }): boolean {
    const { value } = opts;

    if (typeof value !== 'string') {
      return false;
    }

    const bytes = Buffer.from(value, 'base64');

    if (bytes.length !== TransportLimits.SERVER_KEY_BYTES || bytes.toString('base64') !== value) {
      return false;
    }

    // Little-endian; the top bit is the sign of x, not part of y.
    const y = BigInt(`0x${Buffer.from(bytes).reverse().toString('hex')}`) & (2n ** 255n - 1n);

    // A y of p or more is no encoding at all (RFC 8032).
    return y < P && !SMALL_ORDER.has(y);
  }
}
