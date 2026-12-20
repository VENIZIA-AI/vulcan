import assert from 'node:assert/strict';
import {
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  timingSafeEqual,
  verify,
} from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { Fallback } from '../common/fallback.ts';
import { UdpConstants, UdpCurves } from './constants.ts';
import type { TUdpCurve } from './types.ts';

export interface IUdpEphemeral {
  /** The raw 32 bytes that go on the wire. */
  publicKey: Buffer;
  privateKey: KeyObject;
}

export interface IUdpSessionKeys {
  clientToServer: Buffer;
  serverToClient: Buffer;
  sessionId: Buffer;
}

/** The key agreement of the udp handshake: X25519, an Ed25519 signature of the server over the transcript, and HKDF-SHA256. */
export class UdpKeys {
  static ephemeral(): IUdpEphemeral {
    const { publicKey, privateKey } = generateKeyPairSync('x25519');

    return { publicKey: UdpKeys.raw({ key: publicKey }), privateKey };
  }

  /** The 32 bytes of an X25519 or Ed25519 public key, as they go on the wire. */
  static raw(opts: { key: KeyObject }): Buffer {
    const raw = Buffer.from(opts.key.export({ format: 'jwk' }).x ?? '', 'base64url');

    assert.equal(raw.length, UdpConstants.PUBLIC_KEY_BYTES, 'not an X25519 or Ed25519 public key');

    return raw;
  }

  /** The shared secret, or `undefined` for a peer key of small order, which would make it the same for everyone. */
  static shared(opts: { privateKey: KeyObject; peer: Buffer }): Buffer | undefined {
    const shared = Fallback.of({
      read: () => {
        return diffieHellman({
          privateKey: opts.privateKey,
          publicKey: UdpKeys.publicOf({ crv: UdpCurves.X25519, raw: opts.peer }),
        });
      },
      orElse: undefined,
    });

    return shared === undefined || timingSafeEqual(shared, Buffer.alloc(shared.length))
      ? undefined
      : shared;
  }

  /** What the server signs and the keys are bound to; every part has a fixed length, so it reads one way only. */
  static transcript(opts: {
    serverKey: Buffer;
    clientEphemeral: Buffer;
    clientRandom: Buffer;
    serverEphemeral: Buffer;
    serverRandom: Buffer;
  }): Buffer {
    for (const key of [opts.serverKey, opts.clientEphemeral, opts.serverEphemeral]) {
      assert.equal(key.length, UdpConstants.PUBLIC_KEY_BYTES, 'not a public key');
    }

    for (const random of [opts.clientRandom, opts.serverRandom]) {
      assert.equal(random.length, UdpConstants.RANDOM_BYTES, 'not a handshake random');
    }

    return Buffer.concat([
      Buffer.from(UdpConstants.LABEL, 'utf8'),
      Buffer.from([UdpConstants.VERSION]),
      opts.serverKey,
      opts.clientEphemeral,
      opts.clientRandom,
      opts.serverEphemeral,
      opts.serverRandom,
    ]);
  }

  static isSigned(opts: { serverKey: Buffer; transcript: Buffer; signature: Buffer }): boolean {
    return Fallback.of({
      read: () => {
        return verify(
          null,
          opts.transcript,
          UdpKeys.publicOf({ crv: UdpCurves.ED25519, raw: opts.serverKey }),
          opts.signature,
        );
      },
      orElse: false,
    });
  }

  static schedule(opts: {
    shared: Buffer;
    clientRandom: Buffer;
    serverRandom: Buffer;
    transcript: Buffer;
  }): IUdpSessionKeys {
    assert.equal(opts.shared.length, UdpConstants.KEY_BYTES, 'not a shared secret');

    for (const random of [opts.clientRandom, opts.serverRandom]) {
      assert.equal(random.length, UdpConstants.RANDOM_BYTES, 'not a handshake random');
    }

    const salt = Buffer.concat([opts.clientRandom, opts.serverRandom]);
    const okm = Buffer.from(
      hkdfSync('sha256', opts.shared, salt, opts.transcript, UdpConstants.SCHEDULE_BYTES),
    );
    const second = 2 * UdpConstants.KEY_BYTES;

    return {
      clientToServer: okm.subarray(0, UdpConstants.KEY_BYTES),
      serverToClient: okm.subarray(UdpConstants.KEY_BYTES, second),
      sessionId: okm.subarray(second),
    };
  }

  private static publicOf(opts: { crv: TUdpCurve; raw: Buffer }): KeyObject {
    return createPublicKey({
      key: { kty: 'OKP', crv: opts.crv, x: opts.raw.toString('base64url') },
      format: 'jwk',
    });
  }
}
