import type { Database } from 'bun:sqlite';
import { LoggerFactory } from '@venizia/ignis-helpers';
import { EventStoreConstants, RecordValue, TextValue } from '@venizia/vulcan/board';
import { Fallback } from '@venizia/vulcan/board/shared';
import { TransportLimits } from '@venizia/vulcan/ingest';
import { IngestBatchWire } from './batch-wire.ts';
import type { IngestBatches } from './batches.ts';
import { IngestConstants, IngestStatuses } from './constants.ts';
import { IngestTokens } from './tokens.ts';

const logger = LoggerFactory.getLogger(['ingest']);

/** What the peers of one listener share. */
export interface ITcpShared {
  db: Database;
  batches: IngestBatches;
  /** The authenticated connections each token holds. */
  held: Map<string, number>;
  perToken: number;
}

/**
 * The protocol of one connection: frames of a four byte length and JSON. The first one carries the token, and until it is taken
 * nothing longer than an auth frame is held. Each frame after it is one batch. A frame that is refused ends the connection.
 */
export class IngestTcpPeer {
  private chunks: Buffer[] = [];
  private size = 0;
  private token: { id: string; secret: string } | undefined;
  private isDone = false;
  /** Runs while a frame of a known length is still arriving. */
  private arriving: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly opts: ITcpShared & {
      /** The time a frame has to arrive once its length is here. */
      frameMs: number;
      write: (frame: Buffer) => void;
      /** Ends the connection once what was written is sent. */
      end: () => void;
    },
  ) {}

  take(chunk: Buffer): void {
    if (this.isDone) {
      return;
    }

    this.chunks.push(chunk);
    this.size += chunk.length;

    while (!this.isDone && this.size >= 4) {
      const length = this.head(4).readUInt32BE(0);
      const limit =
        this.token === undefined
          ? TransportLimits.MAX_AUTH_FRAME_BYTES
          : TransportLimits.MAX_FRAME_BYTES;

      // Judged by the length alone, so none of it is held. Without a token it is no auth frame: a client with none sends
      // its batch first, and 401 halts it where 413 would have it give its events up as too big.
      if (length > limit) {
        this.refuse({
          status: this.token === undefined ? IngestStatuses.UNAUTHORIZED : IngestStatuses.TOO_LARGE,
        });

        return;
      }

      if (this.size < 4 + length) {
        // Up to 1 MiB is held for it, so it does not get the whole life of the connection.
        this.arriving ??= setTimeout(
          () => this.refuse({ status: IngestStatuses.BUSY }),
          this.opts.frameMs,
        );

        return;
      }

      this.arrived();

      const all = this.head(4 + length);
      const rest = all.subarray(4 + length);

      this.chunks = rest.length === 0 ? [] : [rest];
      this.size = rest.length;
      this.frame({ text: all.subarray(4, 4 + length).toString('utf8') });
    }
  }

  /** No token came in time. A 5xx: a client on a slow line tries again, where a 4xx would halt it. */
  late(): void {
    if (!this.isDone && this.token === undefined) {
      this.refuse({ status: IngestStatuses.BUSY });
    }
  }

  /** The connection is gone. */
  release(): void {
    this.isDone = true;
    this.chunks = [];
    this.arrived();

    if (this.token !== undefined) {
      const left = (this.opts.held.get(this.token.id) ?? 1) - 1;

      if (left === 0) {
        this.opts.held.delete(this.token.id);
      } else {
        this.opts.held.set(this.token.id, left);
      }

      this.token = undefined;
    }
  }

  private arrived(): void {
    clearTimeout(this.arriving);
    this.arriving = undefined;
  }

  /** The held bytes as one buffer, joined only when at least `size` of them are there. */
  private head(size: number): Buffer {
    if (this.chunks[0].length < size) {
      this.chunks = [Buffer.concat(this.chunks)];
    }

    return this.chunks[0];
  }

  private frame(opts: { text: string }): void {
    try {
      this.judge(opts);
    } catch (error) {
      const isBusy =
        error instanceof Error && 'code' in error && String(error.code).startsWith('SQLITE_BUSY');

      if (!isBusy) {
        // The message only: a line of a project never reaches the server's log.
        logger.error(`a tcp frame failed: ${TextValue.messageOf({ error })}`);
      }

      this.refuse({ status: isBusy ? IngestStatuses.BUSY : IngestStatuses.FAILED });
    }
  }

  private judge(opts: { text: string }): void {
    const body: unknown = Fallback.of({ read: () => JSON.parse(opts.text), orElse: undefined });

    if (!RecordValue.isRecord(body)) {
      this.refuse({ status: IngestStatuses.BAD_REQUEST });
    } else if (body['v'] !== IngestConstants.VERSION) {
      this.refuse({
        status: IngestStatuses.OTHER_VERSION,
        body: { supported: [IngestConstants.VERSION] },
      });
    } else if (this.token === undefined) {
      this.authenticate({ body });
    } else {
      this.batch({ body, secret: this.token.secret });
    }
  }

  private authenticate(opts: { body: Record<string, unknown> }): void {
    const { op, token: secret } = opts.body;
    const grant =
      op === 'auth' && typeof secret === 'string'
        ? IngestTokens.find({ db: this.opts.db, token: secret })
        : undefined;

    if (grant === undefined || typeof secret !== 'string') {
      this.refuse({ status: IngestStatuses.UNAUTHORIZED });

      return;
    }

    const held = this.opts.held.get(grant.id) ?? 0;

    if (held >= this.opts.perToken) {
      this.refuse({ status: IngestStatuses.BUSY });

      return;
    }

    this.opts.held.set(grant.id, held + 1);
    this.token = { id: grant.id, secret };
    this.say({ status: IngestStatuses.OK });
  }

  private batch(opts: { body: Record<string, unknown>; secret: string }): void {
    const { origin } = opts.body;
    const sent = IngestBatchWire.read(opts);

    if (typeof origin !== 'string' || !EventStoreConstants.ORIGIN.test(origin) || !sent) {
      this.refuse({ status: IngestStatuses.BAD_REQUEST });

      return;
    }

    // Looked up for every batch: a revoked token is refused from the next one on.
    const grant = IngestTokens.find({ db: this.opts.db, token: opts.secret });

    if (grant === undefined) {
      this.refuse({ status: IngestStatuses.UNAUTHORIZED });

      return;
    }

    const answer = this.opts.batches.accept({
      grant,
      origin,
      entries: sent.entries,
      now: Date.now(),
    });

    if (answer.status !== IngestStatuses.OK) {
      this.refuse({
        status: answer.status,
        body: answer.retryMs === undefined ? {} : { retryMs: answer.retryMs },
      });

      return;
    }

    this.say({
      status: IngestStatuses.OK,
      body: {
        ...IngestBatchWire.ack({ batch: sent.batch, rejected: answer.rejected ?? [] }),
        retryMs: 0,
      },
    });
  }

  private refuse(opts: { status: number; body?: Record<string, unknown> }): void {
    this.say(opts);
    this.arrived();
    this.isDone = true;
    this.chunks = [];
    this.opts.end();
  }

  private say(opts: { status: number; body?: Record<string, unknown> }): void {
    const text = Buffer.from(
      JSON.stringify({ v: IngestConstants.VERSION, status: opts.status, ...opts.body }),
    );
    const length = Buffer.alloc(4);

    length.writeUInt32BE(text.length);
    this.opts.write(Buffer.concat([length, text]));
  }
}
