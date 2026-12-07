import { createSocket } from 'node:dgram';
import type { RemoteInfo, Socket } from 'node:dgram';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { UdpKeys } from '../../transports/udp-keys.ts';
import type { IUdpSessionKeys } from '../../transports/udp-keys.ts';
import { cookieMessage, replyTo, serverOpen, serverSeal } from './udp-handshake.helper.ts';
import { UdpServerModel } from './udp-server.helper.ts';

const PartSchema = z.object({
  seq: z.number(),
  project: z.string(),
  id: z.string(),
  index: z.number(),
  of: z.number(),
  round: z.number(),
  data: z.string(),
});
const EventsSchema = z.object({
  batch: z.number(),
  events: z.array(z.object({ seq: z.number(), event: z.unknown() })).optional(),
  part: PartSchema.optional(),
});
const AuthSchema = z.object({ token: z.string() });

export interface IUdpPeerBehaviour {
  /** The token the server takes. */
  token?: string;
  /** Signs with another key than the one a client pins. */
  isImpostor?: boolean;
  /** Loses a datagram, coming or going. */
  loses?: () => boolean;
  refuses?: (seq: number) => string | undefined;
  /** What answers EVENTS in place of the ack: its status, the version it speaks, the batch it names. */
  answer?: { status: number; v?: number; retryMs?: number; batch?: number };
  /** What answers the token in place of its ack. */
  auth?: { status: number; retryMs?: number; batch?: number };
  /** Takes no part this holds for: it is neither stored nor answered. */
  ignores?: (part: { index: number; round: number }) => boolean;
  /** Sends a COOKIE of its own making ahead of the real one, from the server's own port. */
  hasFalseCookie?: boolean;
  /** Loses the first HELLO that carries the real cookie. */
  losesFirstHello?: boolean;
  /** Sends every ack twice, the second a replay. */
  repeats?: boolean;
  /** Sends a sealed 401 from another port ahead of every ack. */
  hasStranger?: boolean;
  /** Whether the server drops the long event on the way after this part reached it. */
  dropsAfter?: (part: { index: number; round: number }) => boolean;
}

interface IPeerSession {
  keys: IUdpSessionKeys;
  counter: number;
  isAuthed: boolean;
  model: UdpServerModel;
}

/** A udp server of the protocol on the loopback, for the tests of the client. */
export class UdpPeer {
  /** The line each `seq` was stored with. */
  readonly stored = new Map<number, string>();
  /** Handshakes answered with a new session. */
  handshakes = 0;
  /** EVENTS datagrams of an authenticated session. */
  events = 0;

  private readonly socket: Socket = createSocket('udp4');
  private readonly stranger: Socket = createSocket('udp4');
  private readonly replies = new Map<string, Buffer>();
  private sessions = new Map<string, IPeerSession>();
  private hellos = 0;

  private constructor(public behaviour: IUdpPeerBehaviour) {
    this.socket.on('message', (datagram, from) => {
      if (this.behaviour.loses?.() !== true) {
        this.receive({ datagram, from });
      }
    });
  }

  static async listen(behaviour: IUdpPeerBehaviour = {}): Promise<UdpPeer> {
    const peer = new UdpPeer(behaviour);

    await new Promise<void>((resolve) => peer.socket.bind(0, '127.0.0.1', () => resolve()));

    return peer;
  }

  get port(): number {
    return this.socket.address().port;
  }

  /** What a restart of the server does to its sessions. */
  forget(): void {
    this.sessions = new Map();
  }

  close(): void {
    this.socket.close();
    this.stranger.close();
  }

  private send(opts: { datagram: Buffer; from: RemoteInfo }): void {
    if (this.behaviour.loses?.() !== true) {
      this.socket.send(opts.datagram, opts.from.port, opts.from.address);
    }
  }

  private receive(opts: { datagram: Buffer; from: RemoteInfo }): void {
    const { datagram, from } = opts;

    if (datagram[0] === 1) {
      const random = datagram.subarray(2, 18);

      if (this.behaviour.hasFalseCookie === true) {
        this.send({ datagram: cookieMessage({ random, cookie: Buffer.alloc(32, 1) }), from });
      }

      this.send({ datagram: cookieMessage({ random, cookie: Buffer.alloc(32, 7) }), from });
    } else if (datagram[0] === 3 && datagram.subarray(2, 34).equals(Buffer.alloc(32, 7))) {
      this.hellos += 1;

      if (this.behaviour.losesFirstHello !== true || this.hellos > 1) {
        this.hello(opts);
      }
    } else if (datagram[0] === 5) {
      this.data(opts);
    }
  }

  private hello(opts: { datagram: Buffer; from: RemoteInfo }): void {
    const key = opts.datagram.subarray(34, 82).toString('hex');
    let reply = this.replies.get(key);

    if (reply === undefined) {
      const signing =
        this.behaviour.isImpostor === true ? generateKeyPairSync('ed25519').privateKey : undefined;
      const made = replyTo({
        hello: opts.datagram,
        ephemeral: UdpKeys.ephemeral(),
        random: randomBytes(16),
        ...(signing === undefined ? {} : { signing }),
      });

      if (made.keys === undefined) {
        return;
      }

      reply = made.datagram;
      this.handshakes += 1;
      this.replies.set(key, reply);
      this.sessions.set(made.keys.sessionId.toString('hex'), {
        keys: made.keys,
        counter: 0,
        isAuthed: false,
        model: new UdpServerModel((seq) => this.behaviour.refuses?.(seq)),
      });
    }

    this.send({ datagram: reply, from: opts.from });
  }

  private data(opts: { datagram: Buffer; from: RemoteInfo }): void {
    const session = this.sessions.get(opts.datagram.subarray(1, 9).toString('hex'));

    if (session === undefined) {
      return;
    }

    const plaintext = serverOpen({ keys: session.keys, datagram: opts.datagram });
    const body: unknown = JSON.parse(plaintext.subarray(1).toString('utf8'));

    const answer = (ack: object): void => {
      const sealed = Buffer.concat([Buffer.from([3]), Buffer.from(JSON.stringify(ack))]);

      if (this.behaviour.hasStranger === true) {
        const refusal = Buffer.concat([
          Buffer.from([3]),
          Buffer.from(JSON.stringify({ v: 1, status: 401, batch: 0 })),
        ]);

        this.stranger.send(
          serverSeal({ keys: session.keys, counter: session.counter, plaintext: refusal }),
          opts.from.port,
          opts.from.address,
        );
        session.counter += 1;
      }

      const datagram = serverSeal({
        keys: session.keys,
        counter: session.counter,
        plaintext: sealed,
      });

      this.send({ datagram, from: opts.from });
      session.counter += 1;

      if (this.behaviour.repeats === true) {
        this.send({ datagram, from: opts.from });
      }
    };

    if (plaintext[0] === 1) {
      session.isAuthed = AuthSchema.parse(body).token === (this.behaviour.token ?? 'secret-token');
      answer({ v: 1, status: session.isAuthed ? 200 : 401, batch: 0, ...this.behaviour.auth });

      return;
    }

    if (!session.isAuthed) {
      return;
    }

    const { batch, events, part } = EventsSchema.parse(body);

    this.events += 1;

    if (this.behaviour.answer !== undefined) {
      answer({ v: 1, batch, ...this.behaviour.answer });

      return;
    }

    if (part !== undefined && this.behaviour.ignores?.(part) === true) {
      return;
    }

    const unit = part === undefined ? { events: events ?? [] } : { part };
    const ack = session.model.receive({ batch, unit, now: Date.now() });

    if (part !== undefined && this.behaviour.dropsAfter?.(part) === true) {
      session.model.reassembly.drop();
    }

    for (const [seq, line] of session.model.stored) {
      this.stored.set(seq, line);
    }

    if (ack !== undefined) {
      answer(ack);
    }
  }
}
