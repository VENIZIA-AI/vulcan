import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { UdpConstants } from './constants.ts';
import { ServerKey } from './server-key.ts';
import { UdpKeys } from './udp-keys.ts';
import type { IUdpEphemeral } from './udp-keys.ts';
import { UdpSession } from './udp-session.ts';
import { UdpWire } from './udp-wire.ts';

/**
 * One handshake attempt of the client, with one random and one ephemeral key; a restart is a new attempt. `send` goes out
 * first, `retransmits` on each timeout. Every COOKIE that echoes the random is answered, so a false one cannot take the place
 * of the real one. The first REPLY that verifies makes the session and the private key is let go, so no later REPLY can make
 * the same keys with the counter at 0 again.
 */
export class UdpHandshake {
  send: Buffer;
  /** REPLYs of the right shape whose signature the pinned key does not verify. */
  badReplies = 0;

  private ephemeral: IUdpEphemeral | undefined;
  private readonly ephemeralPublic: Buffer;
  private readonly serverKey: Buffer;
  private readonly random: Buffer;
  /** The HELLOs of the last cookies, one each. */
  private hellos: Buffer[] = [];

  /** `random` and `ephemeral` are for a fixed test vector; a sender gives neither. */
  constructor(opts: { serverKey: string; random?: Buffer; ephemeral?: IUdpEphemeral }) {
    // Under a key of small order anyone can sign.
    assert(ServerKey.isValid({ value: opts.serverKey }), 'not a key a udp server is pinned by');
    this.serverKey = Buffer.from(opts.serverKey, 'base64');
    this.random = opts.random ?? randomBytes(UdpConstants.RANDOM_BYTES);
    this.ephemeral = opts.ephemeral ?? UdpKeys.ephemeral();
    this.ephemeralPublic = this.ephemeral.publicKey;
    this.send = UdpWire.hello0({ random: this.random });
  }

  get retransmits(): Buffer[] {
    if (this.ephemeral === undefined) {
      return [];
    }

    return this.hellos.length === 0 ? [this.send] : [...this.hellos];
  }

  /**
   * Takes a datagram from the server's address. `answer`: the new `send` goes out now. A session: the handshake is done.
   * `undefined`: dropped, and the wait goes on.
   */
  receive(opts: { datagram: Buffer }): { answer: Buffer } | { session: UdpSession } | undefined {
    if (this.ephemeral === undefined) {
      return undefined;
    }

    const cookie = UdpWire.cookieOf({ datagram: opts.datagram, random: this.random });

    if (cookie !== undefined) {
      return this.answer({ cookie });
    }

    return this.hellos.length === 0 ? undefined : this.reply(opts);
  }

  private answer(opts: { cookie: Buffer }): { answer: Buffer } | undefined {
    const hello = UdpWire.hello({
      cookie: opts.cookie,
      ephemeral: this.ephemeralPublic,
      random: this.random,
    });

    if (
      this.hellos.some((sent) => {
        return sent.equals(hello);
      })
    ) {
      return undefined;
    }

    this.hellos = [...this.hellos, hello].slice(-UdpConstants.COOKIES_KEPT);
    this.send = hello;

    return { answer: hello };
  }

  private reply(opts: { datagram: Buffer }): { session: UdpSession } | undefined {
    const reply = UdpWire.replyOf(opts);

    if (reply === undefined || this.ephemeral === undefined) {
      return undefined;
    }

    const transcript = UdpKeys.transcript({
      serverKey: this.serverKey,
      clientEphemeral: this.ephemeralPublic,
      clientRandom: this.random,
      serverEphemeral: reply.ephemeral,
      serverRandom: reply.random,
    });

    if (!UdpKeys.isSigned({ serverKey: this.serverKey, transcript, signature: reply.signature })) {
      this.badReplies += 1;

      return undefined;
    }

    const shared = UdpKeys.shared({
      privateKey: this.ephemeral.privateKey,
      peer: reply.ephemeral,
    });

    if (shared === undefined) {
      return undefined;
    }

    this.ephemeral = undefined;

    return {
      session: new UdpSession(
        UdpKeys.schedule({
          shared,
          clientRandom: this.random,
          serverRandom: reply.random,
          transcript,
        }),
      ),
    };
  }
}
