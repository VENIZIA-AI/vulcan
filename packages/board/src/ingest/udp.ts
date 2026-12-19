import type { Database } from 'bun:sqlite';
import { createSocket } from 'node:dgram';
import type { RemoteInfo, Socket } from 'node:dgram';
import { isIPv6 } from 'node:net';
import { LoggerFactory } from '@venizia/ignis-helpers';
import type { IDuration } from '@venizia/vulcan-okf';
import { RecordValue, TextValue } from '@venizia/vulcan/board';
import { Fallback } from '@venizia/vulcan/board/shared';
import {
  IngestUdpLimits,
  UdpAdmission,
  UdpConstants,
  UdpEventsPayload,
  UdpMessageTypes,
  UdpPayloadTypes,
  UdpSessionTable,
} from '@venizia/vulcan/ingest';
import type { IUdpGrant, TUdpStore, UdpSession } from '@venizia/vulcan/ingest';
import { IngestAddress } from './address.ts';
import type { IngestBatches } from './batches.ts';
import { IngestConstants, IngestStatuses } from './constants.ts';
import { IngestFailure } from './failure.ts';
import { IngestTokens } from './tokens.ts';
import type { IIngestUdpConfig } from './types.ts';
import { IngestUdpKey } from './udp-key.ts';

const logger = LoggerFactory.getLogger(['ingest']);

/** One datagram from one address. */
interface IArrived {
  datagram: Buffer;
  from: RemoteInfo;
}

/** An authenticated or pending session that a datagram opened, and how its answer goes back. */
type TOpened = NonNullable<ReturnType<UdpSessionTable['open']>> & {
  answer: (said: Record<string, unknown>) => void;
};

/**
 * The udp listener of an ingest server: a socket over the protocol of `@venizia/vulcan/ingest`, which keeps every table and
 * bound. A datagram that cannot be read gets no answer.
 */
export class IngestUdp {
  private socket: Socket | undefined;
  private isClosed = false;
  private readonly sessions = new UdpSessionTable();
  private admission: UdpAdmission | undefined;
  private sweeper: ReturnType<typeof setInterval> | undefined;
  /** Settled by the socket, or by a close that comes first. */
  private readonly ready = Promise.withResolvers<void>();

  constructor(
    private readonly opts: { config: IIngestUdpConfig; db: Database; batches: IngestBatches },
  ) {}

  /** The port it listens on; 0 when it was closed before. */
  async listen(): Promise<number> {
    if (this.isClosed) {
      return 0;
    }

    const { config } = this.opts;

    this.admission = new UdpAdmission({
      ...IngestUdpKey.load({ file: config.key }),
      sessions: this.sessions,
    });

    // Said, not left to the system: `::` takes IPv4 clients too.
    const socket = createSocket(
      isIPv6(config.host) ? { type: 'udp6', ipv6Only: false } : { type: 'udp4' },
    );
    const { ready } = this;

    socket.once('error', ready.reject);
    socket.bind(config.port, config.host, () => {
      return ready.resolve();
    });
    this.socket = socket;

    try {
      await ready.promise;
    } catch (error) {
      this.close();
      throw error;
    }

    if (this.isClosed) {
      return 0;
    }

    socket.off('error', ready.reject);
    socket.on('error', (error) => {
      // A reply to a client that has gone comes back as ICMP port unreachable, which the socket reports as ECONNREFUSED: only a client that left.
      return 'code' in error && error.code === 'ECONNREFUSED'
        ? logger.debug(`udp: ${error.message}`)
        : logger.error(`udp: ${error.message}`);
    });
    // Nothing guards a datagram handler: a throw here would end the process.
    socket.on('message', (datagram, from) => {
      try {
        this.receive({ datagram, from });
      } catch (error) {
        logger.error(`a datagram failed: ${TextValue.messageOf({ error })}`);
      }
    });

    // Nothing else lets go of what a client that went quiet left behind. A long event is held for two of these at most.
    this.sweeper = setInterval(() => {
      try {
        this.sessions.sweep({ now: performance.now() });
      } catch (error) {
        logger.error(`the udp sweep failed: ${TextValue.messageOf({ error })}`);
      }
    }, IngestUdpLimits.REASSEMBLY_MS);
    this.sweeper.unref();

    return socket.address().port;
  }

  close(): void {
    this.isClosed = true;
    this.ready.resolve();
    clearInterval(this.sweeper);

    const { socket } = this;

    this.socket = undefined;
    socket?.close();
  }

  private receive(opts: IArrived): void {
    const { datagram, from } = opts;
    const source = { address: IngestAddress.bytesOf(from), port: from.port };
    const now = performance.now();

    if (datagram[0] !== UdpMessageTypes.DATA) {
      const reply = this.admission?.receive({ datagram, source, now });

      if (reply !== undefined) {
        this.send({ datagram: reply, from });
      }

      return;
    }

    const opened = this.sessions.open({ datagram, source, now });
    const session =
      opened === undefined
        ? undefined
        : this.sessions.find({ sessionId: opened.sessionId, now })?.session;

    if (opened === undefined || session === undefined) {
      return;
    }

    const body: unknown = Fallback.of({
      read: () => {
        return JSON.parse(opened.plaintext.subarray(1).toString('utf8'));
      },
      orElse: undefined,
    });
    const one: TOpened = {
      ...opened,
      answer: (said) => {
        return this.answer({
          said,
          session,
          from,
          cause: opened.isProven ? undefined : datagram.length,
        });
      },
    };

    if (opened.plaintext[0] === UdpPayloadTypes.AUTH) {
      this.authenticate({ one, body, now });

      return;
    }

    if (opened.plaintext[0] === UdpPayloadTypes.EVENTS) {
      this.events({ one, body, now });
    }
  }

  private authenticate(opts: { one: TOpened; body: unknown; now: number }): void {
    const { one, body, now } = opts;
    const { sessionId, active } = one;

    if (!RecordValue.isRecord(body)) {
      return;
    }

    if (body['v'] !== UdpConstants.VERSION) {
      one.answer({
        status: IngestStatuses.OTHER_VERSION,
        batch: 0,
        supported: [UdpConstants.VERSION],
      });

      return;
    }

    const gone = active === undefined ? undefined : this.refusalOf({ tokenId: active.tokenId });

    if (gone !== undefined) {
      this.turnAway({ one, said: { ...gone, batch: 0 } });

      return;
    }

    const status = this.sessions.authenticate({
      sessionId,
      now,
      // An active session is answered as it was.
      grant: active === undefined ? this.grantOf({ secret: body['token'] }) : undefined,
    });

    if (status !== IngestStatuses.OK) {
      if (status !== undefined) {
        one.answer({
          status,
          batch: 0,
          ...(status === IngestStatuses.SLOW_DOWN ? { retry: IngestConstants.UDP_FULL_RETRY } : {}),
        });
      }

      return;
    }

    one.answer({ status, batch: 0, base: 0, got: [], flagged: [], rejected: [] });
  }

  /** What a token gives its session; `undefined` for one the server does not have. */
  private grantOf(opts: { secret: unknown }): IUdpGrant | undefined {
    const { secret } = opts;

    if (typeof secret !== 'string') {
      return undefined;
    }

    const found = IngestTokens.find({ db: this.opts.db, token: secret });

    return found === undefined
      ? undefined
      : { tokenId: found.id, store: this.storeOf({ tokenId: found.id }) };
  }

  private events(opts: { one: TOpened; body: unknown; now: number }): void {
    const { one, now } = opts;
    const { active } = one;
    const read = active === undefined ? undefined : UdpEventsPayload.read({ body: opts.body });

    if (active === undefined || read === undefined) {
      return;
    }

    if ('status' in read) {
      one.answer({ ...read });

      return;
    }

    const refusal = this.refusalOf({
      tokenId: active.tokenId,
      origin: read.origin,
      ...('part' in read.unit ? { bytes: Buffer.byteLength(read.unit.part.data, 'base64') } : {}),
    });

    if (refusal !== undefined) {
      this.turnAway({ one, said: { ...refusal, batch: read.batch } });

      return;
    }

    const ack = active.ledger.receive({ ...read, now });

    if (ack !== undefined) {
      one.answer({ ...ack });
    }
  }

  /**
   * Why a datagram of an authenticated session is not taken, asked before anything of it is kept: its token is revoked, it
   * comes from another copy, or the day of the token has no room for `bytes` more of a long event.
   */
  private refusalOf(opts: {
    tokenId: string;
    origin?: string;
    bytes?: number;
  }): { status: number; retry?: IDuration } | undefined {
    const { db, batches } = this.opts;
    const { tokenId: id, origin, bytes } = opts;

    try {
      const grant = IngestTokens.findById({ db, id });

      if (grant === undefined) {
        return { status: IngestStatuses.UNAUTHORIZED };
      }

      if (origin !== undefined && !IngestTokens.isOf({ db, grant, origin })) {
        return { status: IngestStatuses.FORBIDDEN };
      }

      const room =
        bytes === undefined ? undefined : batches.roomFor({ id, bytes, now: Date.now() });

      return room?.isFull ? { status: IngestStatuses.SLOW_DOWN, retry: room.retry } : undefined;
    } catch (error) {
      return { status: IngestFailure.statusOf({ error, what: 'a udp batch' }) };
    }
  }

  /**
   * Says why. A session that may never send is forgotten too: a client that missed the answer learns the same after its next
   * handshake.
   */
  private turnAway(opts: { one: TOpened; said: { status: number; batch: number } }): void {
    const { one, said } = opts;

    one.answer({ ...said });

    if (said.status === IngestStatuses.UNAUTHORIZED || said.status === IngestStatuses.FORBIDDEN) {
      this.sessions.end({ sessionId: one.sessionId });
    }
  }

  /** The store of one session. The token is looked up for every batch, so a revoked one is refused from the next on. */
  private storeOf(opts: { tokenId: string }): TUdpStore {
    const { db, batches } = this.opts;

    return ({ origin, entries }) => {
      try {
        const grant = IngestTokens.findById({ db, id: opts.tokenId });

        if (grant === undefined) {
          return { status: IngestStatuses.UNAUTHORIZED };
        }

        const answer = batches.accept({ grant, origin, entries, now: Date.now() });

        return answer.status === IngestStatuses.OK ? (answer.rejected ?? []) : answer;
      } catch (error) {
        return { status: IngestFailure.statusOf({ error, what: 'a udp batch' }) };
      }
    };
  }

  /** `cause` is the length of what asked, for an address not proven: its answer is no longer. */
  private answer(opts: {
    said: Record<string, unknown>;
    session: UdpSession;
    from: RemoteInfo;
    cause: number | undefined;
  }): void {
    const text = JSON.stringify({ v: UdpConstants.VERSION, ...opts.said });
    const sealed = opts.session.seal({
      plaintext: Buffer.concat([Buffer.from([UdpPayloadTypes.ACK]), Buffer.from(text)]),
    });

    if ('datagram' in sealed && sealed.datagram.length <= (opts.cause ?? Infinity)) {
      this.send({ datagram: sealed.datagram, from: opts.from });
    }
  }

  private send(opts: IArrived): void {
    this.socket?.send(opts.datagram, opts.from.port, opts.from.address, (error) => {
      if (error !== null) {
        logger.debug(`udp: ${error.message}`);
      }
    });
  }
}
