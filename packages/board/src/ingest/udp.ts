import type { Database } from 'bun:sqlite';
import { createSocket } from 'node:dgram';
import type { RemoteInfo, Socket } from 'node:dgram';
import { isIPv4, isIPv6 } from 'node:net';
import { LoggerFactory } from '@venizia/ignis-helpers';
import { RecordValue, TextValue } from '@venizia/vulcan/board';
import { Fallback } from '@venizia/vulcan/board/shared';
import {
  UdpAdmission,
  UdpConstants,
  UdpEventsPayload,
  UdpMessageTypes,
  UdpPayloadTypes,
  UdpSessionTable,
} from '@venizia/vulcan/ingest';
import type { TUdpStore, UdpSession } from '@venizia/vulcan/ingest';
import type { IngestBatches } from './batches.ts';
import { IngestStatuses } from './constants.ts';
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
  answer: (said: Record<string, unknown>, isPinned?: boolean) => void;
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

    const socket = createSocket(isIPv6(config.host) ? 'udp6' : 'udp4');
    const ready = Promise.withResolvers<void>();

    socket.once('error', ready.reject);
    socket.bind(config.port, config.host, () => ready.resolve());
    this.socket = socket;
    await ready.promise;

    socket.off('error', ready.reject);
    socket.on('error', (error) => logger.error(`udp: ${error.message}`));
    // Nothing guards a datagram handler: a throw here would end the process.
    socket.on('message', (datagram, from) => {
      try {
        this.receive({ datagram, from });
      } catch (error) {
        logger.error(`a datagram failed: ${TextValue.messageOf({ error })}`);
      }
    });

    return socket.address().port;
  }

  close(): void {
    this.isClosed = true;

    const { socket } = this;

    this.socket = undefined;
    socket?.close();
  }

  /** An address in 16 bytes, an IPv4 one mapped, so both ways of writing it give one cookie and one source. */
  static bytesOf(opts: { address: string }): Buffer {
    const [plain] = opts.address.split('%');
    const text = isIPv4(plain) ? `::ffff:${plain}` : plain;
    const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
    // A dotted tail is the last two groups.
    const hex =
      dotted === null
        ? text
        : `${text.slice(0, dotted.index)}${IngestUdp.groupsOf({ dotted: dotted.slice(1) })}`;
    const [head, tail] = hex.split('::');
    const first = head === '' ? [] : head.split(':');
    const last = tail === undefined || tail === '' ? [] : tail.split(':');
    const groups = [...first, ...Array<string>(8 - first.length - last.length).fill('0'), ...last];

    return Buffer.from(groups.map((group) => group.padStart(4, '0')).join(''), 'hex');
  }

  private static groupsOf(opts: { dotted: string[] }): string {
    const [a, b, c, d] = opts.dotted.map(Number);

    return `${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`;
  }

  private receive(opts: IArrived): void {
    const { datagram, from } = opts;
    const source = { address: IngestUdp.bytesOf(from), port: from.port };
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
      read: () => JSON.parse(opened.plaintext.subarray(1).toString('utf8')),
      orElse: undefined,
    });
    const one: TOpened = {
      ...opened,
      answer: (said, isPinned = opened.isPinned) =>
        this.answer({ said, session, from, cause: isPinned ? undefined : datagram.length }),
    };

    if (opened.plaintext[0] === UdpPayloadTypes.AUTH) {
      this.authenticate({ one, body, source, now });

      return;
    }

    if (opened.plaintext[0] === UdpPayloadTypes.EVENTS) {
      this.events({ one, body, now });
    }
  }

  private authenticate(opts: {
    one: TOpened;
    body: unknown;
    source: { address: Buffer; port: number };
    now: number;
  }): void {
    const { one, body, source, now } = opts;
    const { sessionId, active } = one;

    if (!RecordValue.isRecord(body)) {
      return;
    }

    if (body['v'] !== UdpConstants.VERSION) {
      one.answer({ status: IngestStatuses.OTHER_VERSION, supported: [UdpConstants.VERSION] });

      return;
    }

    const secret = body['token'];
    // An active session is answered as it was: the token is looked up again with every batch.
    const grant =
      active === undefined && typeof secret === 'string'
        ? IngestTokens.find({ db: this.opts.db, token: secret })
        : undefined;
    const status = this.sessions.authenticate({
      sessionId,
      source,
      now,
      grant:
        grant === undefined || typeof secret !== 'string'
          ? undefined
          : { tokenId: grant.id, store: this.storeOf({ secret }) },
    });

    if (status !== IngestStatuses.OK) {
      if (status !== undefined) {
        one.answer({ status, batch: 0 });
      }

      return;
    }

    // The first 200 pins the address it answers.
    one.answer(
      { status, batch: 0, base: 0, got: [], flagged: [], rejected: [], retryMs: 0 },
      active === undefined || one.isPinned,
    );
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

    const ack = active.ledger.receive({ ...read, now });

    if (ack !== undefined) {
      one.answer({ ...ack });
    }
  }

  /** The store of one session. The token is looked up for every batch, so a revoked one is refused from the next on. */
  private storeOf(opts: { secret: string }): TUdpStore {
    const { db, batches } = this.opts;

    return ({ origin, entries }) => {
      try {
        const grant = IngestTokens.find({ db, token: opts.secret });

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

  /** `cause` is the length of what asked, for an address not pinned: its answer is no longer. */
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
