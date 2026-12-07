import { createSocket } from 'node:dgram';
import type { RemoteInfo, Socket } from 'node:dgram';
import { generateKeyPairSync } from 'node:crypto';
import { z } from 'zod';
import { UdpAdmission, UdpSessionTable, UdpWire } from '../../ingest/index.ts';
import type { UdpSession } from '../../ingest/index.ts';
import { SERVER_PUBLIC, serverSigningKey } from './udp-handshake.helper.ts';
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
  /** Loses the first HELLO, whatever cookie it carries. */
  losesFirstHello?: boolean;
  /** Sends every ack twice, the second a replay. */
  repeats?: boolean;
  /** Sends a sealed 401 from another port ahead of every ack. */
  hasStranger?: boolean;
  /** Whether the server drops the long event on the way after this part reached it. */
  dropsAfter?: (part: { index: number; round: number }) => boolean;
}

const LOOPBACK = Buffer.from('00000000000000000000ffff7f000001', 'hex');

/** A udp server of the protocol on the loopback, for the tests of the client. */
export class UdpPeer {
  /** The line each `seq` was stored with. */
  readonly stored = new Map<number, string>();
  /** Sessions a datagram of the client was opened for. */
  handshakes = 0;
  /** EVENTS datagrams of an authenticated session. */
  events = 0;

  private readonly socket: Socket = createSocket('udp4');
  private readonly stranger: Socket = createSocket('udp4');
  private models = new Map<string, UdpServerModel>();
  private sessions = new UdpSessionTable<UdpSession>();
  private door: UdpAdmission | undefined;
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
    this.models = new Map();
    this.sessions = new UdpSessionTable();
    this.door = undefined;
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

    if (datagram[0] === 5) {
      this.data(opts);

      return;
    }

    if (datagram[0] === 3) {
      this.hellos += 1;

      if (this.behaviour.losesFirstHello === true && this.hellos === 1) {
        return;
      }
    }

    const random = UdpWire.hello0Of({ datagram });

    if (random !== undefined && this.behaviour.hasFalseCookie === true) {
      this.send({ datagram: UdpWire.cookie({ random, cookie: Buffer.alloc(32, 1) }), from });
    }

    this.door ??= new UdpAdmission({
      signingKey:
        this.behaviour.isImpostor === true
          ? generateKeyPairSync('ed25519').privateKey
          : serverSigningKey(),
      serverKey: SERVER_PUBLIC,
      sessions: this.sessions,
    });

    const answer = this.door.receive({
      datagram,
      source: { address: LOOPBACK, port: from.port },
      now: Date.now(),
    });

    if (answer !== undefined) {
      this.send({ datagram: answer, from });
    }
  }

  private data(opts: { datagram: Buffer; from: RemoteInfo }): void {
    const sessionId = opts.datagram.subarray(1, 9);
    const found = this.sessions.find({ sessionId, now: Date.now() });
    const plaintext = found?.value.open({ datagram: opts.datagram })?.plaintext;

    if (found === undefined || plaintext === undefined) {
      return;
    }

    const model = this.modelOf({ sessionId });
    const body: unknown = JSON.parse(plaintext.subarray(1).toString('utf8'));

    const sealed = (ack: object): Buffer => {
      const made = found.value.seal({
        plaintext: Buffer.concat([Buffer.from([3]), Buffer.from(JSON.stringify(ack))]),
      });

      return 'datagram' in made ? made.datagram : Buffer.alloc(0);
    };

    const answer = (ack: object): void => {
      if (this.behaviour.hasStranger === true) {
        this.stranger.send(
          sealed({ v: 1, status: 401, batch: 0 }),
          opts.from.port,
          opts.from.address,
        );
      }

      const datagram = sealed(ack);

      this.send({ datagram, from: opts.from });

      if (this.behaviour.repeats === true) {
        this.send({ datagram, from: opts.from });
      }
    };

    if (plaintext[0] === 1) {
      const isRight = AuthSchema.parse(body).token === (this.behaviour.token ?? 'secret-token');
      const status = this.sessions.authenticate({
        sessionId,
        tokenId: isRight ? 'peer' : undefined,
        now: Date.now(),
      });

      answer({ v: 1, status, batch: 0, ...this.behaviour.auth });

      return;
    }

    if (!found.isActive) {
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
    const ack = model.receive({ batch, unit, now: Date.now() });

    if (part !== undefined && this.behaviour.dropsAfter?.(part) === true) {
      model.reassembly.drop();
    }

    for (const [seq, line] of model.stored) {
      this.stored.set(seq, line);
    }

    if (ack !== undefined) {
      answer(ack);
    }
  }

  private modelOf(opts: { sessionId: Buffer }): UdpServerModel {
    const key = opts.sessionId.toString('hex');
    let model = this.models.get(key);

    if (model === undefined) {
      this.handshakes += 1;
      model = new UdpServerModel((seq) => this.behaviour.refuses?.(seq));
      this.models.set(key, model);
    }

    return model;
  }
}
