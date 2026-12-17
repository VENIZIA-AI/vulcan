import { createSocket } from 'node:dgram';
import type { Socket } from 'node:dgram';
import assert from 'node:assert/strict';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { BatchAck } from './batch-ack.ts';
import { ShipStatuses, UdpFamilies, UdpMessageTypes, UdpPayloadTypes } from './constants.ts';
import type { UdpConstants } from './constants.ts';
import type { TShipOutcome, TUdpFamily } from './types.ts';
import { UdpAckSchema } from './udp-batches.ts';
import type { TUdpAck } from './udp-batches.ts';
import { UdpHandshake } from './udp-handshake.ts';
import { UdpInbox } from './udp-inbox.ts';
import type { UdpSession } from './udp-session.ts';
import { UdpWire } from './udp-wire.ts';

export type TUdpTimers = typeof UdpConstants.TIMERS;

/** What a session is opened with. */
export interface IUdpLinkOptions {
  host: string;
  port: number;
  family: TUdpFamily;
  token: string;
  /** The server's Ed25519 public key in base64. */
  serverKey: string;
  timers: TUdpTimers;
}

/** An answer of the server inside a session: its ack, or what ends the send. */
export type TUdpAnswer = { ack: TUdpAck } | { outcome: TShipOutcome };

/**
 * One authenticated session and its socket. The socket is connected, so the system drops what does not come from the server's
 * address and port.
 */
export class UdpLink {
  /** The batch number the next send over this session starts at. */
  nextBatch = 1;
  /** How many datagrams the session has sealed. */
  sealed = 0;
  readonly born = Date.now();
  private isClosed = false;

  private constructor(
    private readonly socket: Socket,
    private readonly inbox: UdpInbox,
    private readonly session: UdpSession,
  ) {}

  /** Runs the handshake and the AUTH. `isBadReply`: it failed, and replies came that the pinned key did not verify. */
  static async open(
    opts: IUdpLinkOptions,
  ): Promise<{ link: UdpLink } | { outcome: TShipOutcome; isBadReply: boolean }> {
    const auth = UdpWire.auth({ token: opts.token });

    const failed = (error: string, isBadReply = false) => {
      const outcome: TShipOutcome = {
        status: ShipStatuses.RETRY,
        error: BatchAck.redact({ text: error, token: opts.token }),
      };

      return { outcome, isBadReply };
    };

    if (auth === undefined) {
      return {
        outcome: { status: ShipStatuses.HALT, error: 'the token is too long for a datagram' },
        isBadReply: false,
      };
    }

    const inbox = new UdpInbox({ types: [UdpMessageTypes.COOKIE, UdpMessageTypes.REPLY] });
    const socket = createSocket(opts.family === UdpFamilies.IP6 ? 'udp6' : 'udp4');
    const problem = await UdpLink.connect({ socket, host: opts.host, port: opts.port });

    if (problem !== undefined) {
      socket.close();

      return failed(problem);
    }

    // An unreachable port is told by an error event; the waits decide what it means.
    socket.on('error', () => {
      return undefined;
    });
    socket.on('message', (datagram) => {
      return inbox.put(datagram);
    });
    socket.unref();

    const handshake = await UdpLink.handshake({ socket, inbox, ...opts });

    if (handshake.session === undefined) {
      socket.close();

      return failed(
        handshake.badReplies > 0
          ? 'the handshake got only replies the pinned key does not verify'
          : 'the server did not answer the handshake',
        handshake.badReplies > 0,
      );
    }

    inbox.only({ types: [UdpMessageTypes.DATA] });

    const link = new UdpLink(socket, inbox, handshake.session);
    const refused = await link.authenticate({ auth, timers: opts.timers });

    if (refused !== undefined) {
      link.close();

      return { outcome: refused, isBadReply: false };
    }

    return { link };
  }

  close(): void {
    if (!this.isClosed) {
      this.isClosed = true;
      this.socket.close();
    }
  }

  /**
   * Seals a payload under the next counter and sends it. A refusal is a fault of this program: the packer keeps every
   * payload within a datagram, and `rotate.packets` renews the session long before its key is spent.
   */
  send(opts: { plaintext: Buffer }): void {
    const result = this.session.seal(opts);

    assert(
      'datagram' in result,
      `udp: nothing was sealed: ${'refused' in result ? result.refused : ''}`,
    );
    this.sealed += 1;
    this.socket.send(result.datagram, () => {
      return undefined;
    });
  }

  /** The next answer of the server within `ms`; what is forged, repeated or not an ACK is passed over. */
  async receive(opts: { ms: number }): Promise<TUdpAnswer | undefined> {
    const until = Date.now() + opts.ms;

    while (Date.now() < until) {
      const datagram = await this.inbox.take({ ms: until - Date.now() });

      if (datagram === undefined) {
        return undefined;
      }

      const answer = this.read({ datagram });

      if (answer !== undefined) {
        return answer;
      }
    }

    return undefined;
  }

  private read(opts: { datagram: Buffer }): TUdpAnswer | undefined {
    const opened = this.session.open(opts);

    if (opened === undefined) {
      return undefined;
    }

    if (opened.plaintext[0] !== UdpPayloadTypes.ACK) {
      return undefined;
    }

    const body: unknown = Fallback.of({
      read: () => {
        return JSON.parse(opened.plaintext.subarray(1).toString('utf8'));
      },
      orElse: undefined,
    });

    // A server of another version says so in its own, so this one is read before the schema.
    if (RecordValue.isRecord(body) && body['status'] === 426) {
      return { outcome: BatchAck.refused({ status: 426, said: 'status 426' }) };
    }

    const ack = UdpAckSchema.safeParse(body);

    return ack.success ? { ack: ack.data } : undefined;
  }

  /** The token goes under the seal until the server answers; what ends the attempt, or `undefined` once it is in. */
  private async authenticate(opts: {
    auth: Buffer;
    timers: TUdpTimers;
  }): Promise<TShipOutcome | undefined> {
    for (let attempt = 0; attempt < opts.timers.authTries; attempt++) {
      this.send({ plaintext: opts.auth });

      const answer = await this.receive({ ms: opts.timers.authMs });

      if (answer === undefined) {
        continue;
      }

      if ('outcome' in answer) {
        return answer.outcome;
      }

      const { status, retryMs, batch } = answer.ack;

      // Number 0 is the ack of the token, and nothing else is.
      if (batch !== 0) {
        continue;
      }

      if (status === 200) {
        return undefined;
      }

      // No event was sent yet, so a refusal here is never one of an event.
      if (status >= 400 && status < 500 && status !== 429) {
        return {
          status: ShipStatuses.HALT,
          error: `the server refused the token (status ${status}): check the token and its scope`,
        };
      }

      return {
        status: ShipStatuses.RETRY,
        error: `status ${status}`,
        ...(status === 429 && retryMs > 0 ? { retryMs: BatchAck.clampWait({ ms: retryMs }) } : {}),
      };
    }

    return { status: ShipStatuses.RETRY, error: 'the server did not answer the token' };
  }

  private static connect(opts: {
    socket: Socket;
    host: string;
    port: number;
  }): Promise<string | undefined> {
    return new Promise((resolve) => {
      const failed = (error: Error): void => {
        return resolve(error.message);
      };

      opts.socket.once('error', failed);
      // Bun gives a name that does not resolve to the callback, not to the error event.
      opts.socket.connect(opts.port, opts.host, (error?: unknown) => {
        opts.socket.off('error', failed);
        resolve(error instanceof Error ? error.message : undefined);
      });
    });
  }

  /** HELLO0 and HELLO, each sent again while no answer comes, until the first REPLY that verifies. */
  private static async handshake(opts: {
    socket: Socket;
    inbox: UdpInbox;
    serverKey: string;
    timers: TUdpTimers;
  }): Promise<{ session: UdpSession | undefined; badReplies: number }> {
    const handshake = new UdpHandshake({ serverKey: opts.serverKey });

    const send = (datagram: Buffer): void => {
      return opts.socket.send(datagram, () => {
        return undefined;
      });
    };

    const until = Date.now() + opts.timers.handshakeMs;
    let wait = opts.timers.helloMs;
    let again = Date.now() + wait;
    let isAnswered = false;

    send(handshake.send);

    while (Date.now() < until) {
      // Due whatever is arriving: a flood must not starve the retransmits.
      if (Date.now() >= again) {
        handshake.retransmits.forEach(send);
        wait *= 2;
        again = Date.now() + wait;
      }

      const datagram = await opts.inbox.take({ ms: Math.min(again, until) - Date.now() });

      if (datagram === undefined) {
        continue;
      }

      const taken = handshake.receive({ datagram });

      if (taken === undefined) {
        continue;
      }

      if ('session' in taken) {
        return { session: taken.session, badReplies: handshake.badReplies };
      }

      send(taken.answer);

      // Only the first answer restarts the wait: false cookies must not put the retransmits off.
      if (!isAnswered) {
        isAnswered = true;
        wait = opts.timers.helloMs;
        again = Date.now() + wait;
      }
    }

    return { session: undefined, badReplies: handshake.badReplies };
  }
}
