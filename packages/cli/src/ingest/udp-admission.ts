import assert from 'node:assert/strict';
import { randomBytes, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { UdpConstants } from '../transports/constants.ts';
import { UdpKeys } from '../transports/udp-keys.ts';
import type { IUdpEphemeral } from '../transports/udp-keys.ts';
import { UdpSession } from '../transports/udp-session.ts';
import { UdpWire } from '../transports/udp-wire.ts';
import type { IUdpSource } from './types.ts';
import { UdpCookies } from './udp-cookies.ts';
import { UdpHandshakeLimiter } from './udp-limiter.ts';
import type { UdpSessionTable } from './udp-sessions.ts';

/**
 * The server's side of the handshake: a HELLO0 gets a COOKIE and costs no state; a HELLO whose cookie holds gets a REPLY and
 * a pending session. Anything else is dropped. No answer is longer than what asked for it.
 */
export class UdpAdmission {
  private readonly signingKey: KeyObject;
  private readonly serverKey: Buffer;
  private readonly sessions: UdpSessionTable;
  private readonly fixed: { ephemeral: IUdpEphemeral; random: Buffer } | undefined;
  private cookies: UdpCookies | undefined;
  private readonly limiter = new UdpHandshakeLimiter();

  /** `serverKey` is the raw public key of `signingKey`. `fixed` is for a test vector; a server gives none. */
  constructor(opts: {
    signingKey: KeyObject;
    serverKey: Buffer;
    sessions: UdpSessionTable;
    fixed?: { ephemeral: IUdpEphemeral; random: Buffer };
  }) {
    assert(opts.serverKey.length === UdpConstants.PUBLIC_KEY_BYTES, 'a server key is 32 bytes');
    this.signingKey = opts.signingKey;
    this.serverKey = opts.serverKey;
    this.sessions = opts.sessions;
    this.fixed = opts.fixed;
  }

  /** What to send back to the source, if anything. */
  receive(opts: { datagram: Buffer; source: IUdpSource; now: number }): Buffer | undefined {
    const { source, now } = opts;

    // Another form gives other cookies and charges the limiter to another source.
    assert(source.address.length === 16, 'a source address is 16 bytes, an IPv4 one mapped');
    const cookies = (this.cookies ??= new UdpCookies({ now }));
    const random = UdpWire.hello0Of(opts);

    if (random !== undefined) {
      return UdpWire.cookie({ random, cookie: cookies.make({ source, random, now }) });
    }

    // Views into the datagram, which is not written again: `node:dgram` gives each message a buffer of its own.
    const hello = UdpWire.helloOf(opts);

    if (
      hello === undefined ||
      !cookies.isValid({ cookie: hello.cookie, source, random: hello.random, now })
    ) {
      return undefined;
    }

    const named = { ...source, random: hello.random, ephemeral: hello.ephemeral };
    const cached = this.sessions.replyTo({ hello: named, now });

    if (cached !== undefined) {
      return cached;
    }

    // Only a new entry is charged, so a retransmit of the client costs it nothing.
    if (
      this.sessions.isCrowded({ hello: named, now }) ||
      !this.limiter.take({ address: source.address, now })
    ) {
      return undefined;
    }

    const made = this.reply({ clientEphemeral: hello.ephemeral, clientRandom: hello.random });

    // An id already taken is as likely as two random 64-bit numbers meeting; the client sends its HELLO again.
    if (
      made === undefined ||
      this.sessions.find({ sessionId: made.sessionId, now }) !== undefined
    ) {
      return undefined;
    }

    this.sessions.add({
      hello: named,
      sessionId: made.sessionId,
      reply: made.datagram,
      session: made.session,
      now,
    });

    return made.datagram;
  }

  private reply(opts: {
    clientEphemeral: Buffer;
    clientRandom: Buffer;
  }): { datagram: Buffer; sessionId: Buffer; session: UdpSession } | undefined {
    const ephemeral = this.fixed?.ephemeral ?? UdpKeys.ephemeral();
    const random = this.fixed?.random ?? randomBytes(UdpConstants.RANDOM_BYTES);
    const shared = UdpKeys.shared({
      privateKey: ephemeral.privateKey,
      peer: opts.clientEphemeral,
    });

    if (shared === undefined) {
      return undefined;
    }

    const transcript = UdpKeys.transcript({
      serverKey: this.serverKey,
      clientEphemeral: opts.clientEphemeral,
      clientRandom: opts.clientRandom,
      serverEphemeral: ephemeral.publicKey,
      serverRandom: random,
    });
    const keys = UdpKeys.schedule({
      shared,
      clientRandom: opts.clientRandom,
      serverRandom: random,
      transcript,
    });

    return {
      datagram: UdpWire.reply({
        ephemeral: ephemeral.publicKey,
        random,
        signature: sign(null, transcript, this.signingKey),
      }),
      sessionId: keys.sessionId,
      session: UdpSession.ofServer({ keys }),
    };
  }
}
