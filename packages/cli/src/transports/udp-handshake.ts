import { randomBytes } from 'node:crypto';
import { UdpConstants } from './constants.ts';
import { UdpKeys } from './udp-keys.ts';
import type { IUdpEphemeral } from './udp-keys.ts';
import { UdpSession } from './udp-session.ts';
import { UdpWire } from './udp-wire.ts';

/**
 * One handshake attempt of the client. `send` is the datagram to put on the wire, again on each retransmit: the same random
 * and the same ephemeral key. A restart is a new attempt. The first REPLY that verifies makes the session and the private key
 * is let go, so no later REPLY can make the same keys with the counter at 0 again.
 */
export class UdpHandshake {
  send: Buffer;
  /** REPLYs of the right shape whose signature the pinned key does not verify. */
  badReplies = 0;

  private ephemeral: IUdpEphemeral | undefined;
  private readonly ephemeralPublic: Buffer;
  private readonly serverKey: Buffer;
  private readonly random: Buffer;
  private isCookied = false;

  /** `random` and `ephemeral` are for a fixed test vector; a sender gives neither. */
  constructor(opts: { serverKey: string; random?: Buffer; ephemeral?: IUdpEphemeral }) {
    this.serverKey = Buffer.from(opts.serverKey, 'base64');
    this.random = opts.random ?? randomBytes(UdpConstants.RANDOM_BYTES);
    this.ephemeral = opts.ephemeral ?? UdpKeys.ephemeral();
    this.ephemeralPublic = this.ephemeral.publicKey;
    this.send = UdpWire.hello0({ random: this.random });
  }

  /**
   * Takes a datagram from the server's address. `answer`: the new `send` goes out now. A session: the handshake is done.
   * `undefined`: dropped, and the wait goes on.
   */
  receive(opts: { datagram: Buffer }): { answer: Buffer } | { session: UdpSession } | undefined {
    if (this.ephemeral === undefined) {
      return undefined;
    }

    const cookie = this.isCookied
      ? undefined
      : UdpWire.cookieOf({ datagram: opts.datagram, random: this.random });

    if (cookie !== undefined) {
      this.isCookied = true;
      this.send = UdpWire.hello({
        cookie,
        ephemeral: this.ephemeralPublic,
        random: this.random,
      });

      return { answer: this.send };
    }

    return this.isCookied ? this.reply(opts) : undefined;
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
