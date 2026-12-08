import type { Database } from 'bun:sqlite';
import { LoggerFactory } from '@venizia/ignis-helpers';
import { EventConstants, EventStoreConstants, RecordValue, TextValue } from '@venizia/vulcan/board';
import { Fallback } from '@venizia/vulcan/board/shared';
import { AllocatorConstants, ProjectKey, TransportLimits } from '@venizia/vulcan/ingest';
import type { IngestBatches } from './batches.ts';
import { IngestConstants, IngestStatuses } from './constants.ts';
import { IngestNumbers } from './numbers.ts';
import { IngestTokens } from './tokens.ts';
import type { IIngestEntry, IIngestGrant } from './types.ts';

const logger = LoggerFactory.getLogger(['ingest']);

/**
 * The http side of an ingest server: a request in, the answer of the contract out. The body is judged by hand, in the order the
 * client's shipper counts on: the token, the size, the JSON, the version, the shape.
 */
export class IngestHttp {
  /** The paths of the three routes. */
  private readonly events: string;
  private readonly allocate: string;
  private readonly register: string;
  /** The bodies being read, in all and of each token. */
  private reading = 0;
  private readonly readingOf = new Map<string, number>();

  constructor(
    private readonly opts: {
      db: Database;
      batches: IngestBatches;
      /** The base path of the server: the `url` of a client ends with it. */
      base: string;
      now?: () => number;
      /** The bounds on reading bodies; default those of `IngestConstants`. */
      limits?: { reading?: number; perToken?: number; bodyMs?: number };
    },
  ) {
    const base = opts.base.replace(/\/+$/, '');

    this.events = base;
    this.allocate = `${base}${AllocatorConstants.FLOW_PATH}`;
    this.register = `${base}${AllocatorConstants.REGISTER_PATH}`;
  }

  async answer(opts: { request: Request }): Promise<Response> {
    const { request } = opts;
    const path = new URL(request.url).pathname.replace(/\/+$/, '');

    if (request.method !== 'POST' || ![this.events, this.allocate, this.register].includes(path)) {
      return IngestHttp.said({ status: IngestStatuses.NOT_FOUND });
    }

    try {
      const answer = await this.judge({ request, path });

      return answer;
    } catch (error) {
      const isBusy =
        error instanceof Error && 'code' in error && String(error.code).startsWith('SQLITE_BUSY');

      if (!isBusy) {
        // The message only: a line of a project never reaches the server's log.
        logger.error(`a request failed: ${TextValue.messageOf({ error })}`);
      }

      return IngestHttp.said({ status: isBusy ? IngestStatuses.BUSY : IngestStatuses.FAILED });
    }
  }

  private async judge(opts: { request: Request; path: string }): Promise<Response> {
    const { request, path } = opts;
    const token = /^Bearer (.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    const grant = token === undefined ? undefined : IngestTokens.find({ db: this.opts.db, token });

    if (grant === undefined) {
      return IngestHttp.said({ status: IngestStatuses.UNAUTHORIZED });
    }

    if (Number(request.headers.get('content-length')) > TransportLimits.MAX_FRAME_BYTES) {
      return IngestHttp.said({ status: IngestStatuses.TOO_LARGE });
    }

    const read = await this.bodyOf({ request, id: grant.id });

    if (read.text === undefined) {
      return IngestHttp.said({ status: read.status });
    }

    const { text } = read;

    const body: unknown = Fallback.of({ read: () => JSON.parse(text), orElse: undefined });

    if (!RecordValue.isRecord(body)) {
      return IngestHttp.said({ status: IngestStatuses.BAD_REQUEST });
    }

    if (body['v'] !== IngestConstants.VERSION) {
      return IngestHttp.said({
        status: IngestStatuses.OTHER_VERSION,
        body: { supported: [IngestConstants.VERSION] },
      });
    }

    const { origin } = body;

    if (typeof origin !== 'string' || !EventStoreConstants.ORIGIN.test(origin)) {
      return IngestHttp.said({ status: IngestStatuses.BAD_REQUEST });
    }

    return path === this.events
      ? this.batch({ grant, origin, body })
      : this.flow({
          grant,
          origin,
          body,
          bytes: Buffer.byteLength(text),
          isRegister: path === this.register,
        });
  }

  private batch(opts: {
    grant: IIngestGrant;
    origin: string;
    body: Record<string, unknown>;
  }): Response {
    const { grant, origin } = opts;
    const { batch, events } = opts.body;

    if (!Number.isSafeInteger(batch) || !Array.isArray(events)) {
      return IngestHttp.said({ status: IngestStatuses.BAD_REQUEST });
    }

    const entries = events.flatMap((one: unknown): IIngestEntry[] => {
      if (
        !RecordValue.isRecord(one) ||
        typeof one['seq'] !== 'number' ||
        !Number.isSafeInteger(one['seq'])
      ) {
        return [];
      }

      // A value nested deep enough cannot be written out again; no line a client keeps is.
      const line = Fallback.of({ read: () => JSON.stringify(one['event']), orElse: undefined });

      return line === undefined ? [] : [{ seq: one['seq'], line }];
    });

    if (entries.length !== events.length) {
      return IngestHttp.said({ status: IngestStatuses.BAD_REQUEST });
    }

    const now = (this.opts.now ?? Date.now)();
    const answer = this.opts.batches.accept({ grant, origin, entries, now });

    if (answer.status !== IngestStatuses.OK) {
      return IngestHttp.said({
        status: answer.status,
        retryMs: answer.retryMs,
      });
    }

    const rejected = answer.rejected ?? [];

    // One request is one batch: the server keeps no state of it.
    return IngestHttp.said({
      status: IngestStatuses.OK,
      body: {
        batch,
        base: batch,
        got: [],
        flagged: rejected.length === 0 ? [] : [batch],
        rejected,
      },
    });
  }

  private flow(opts: {
    grant: IIngestGrant;
    origin: string;
    body: Record<string, unknown>;
    /** The bytes of the request, which count against the share of the day. */
    bytes: number;
    isRegister: boolean;
  }): Response {
    const { db } = this.opts;
    const { grant, origin, isRegister } = opts;
    const { project, key, numbers } = opts.body;

    if (typeof project !== 'string' || !ProjectKey.PATTERN.test(project)) {
      return IngestHttp.said({ status: IngestStatuses.BAD_REQUEST });
    }

    // A key is looked up across the server, so only a temporary id of this project is one.
    const named = isRegister ? IngestHttp.numbersOf({ numbers }) : undefined;
    const isShaped = isRegister
      ? named !== undefined
      : typeof key === 'string' && IngestConstants.TEMP_ID.exec(key)?.[1] === project;

    if (!isShaped) {
      return IngestHttp.said({ status: IngestStatuses.BAD_REQUEST });
    }

    if (!grant.projects.includes(project) || !IngestTokens.isOf({ db, grant, origin })) {
      return IngestHttp.said({ status: IngestStatuses.FORBIDDEN });
    }

    const now = (this.opts.now ?? Date.now)();
    const room = this.opts.batches.roomFor({ id: grant.id, bytes: opts.bytes, now });

    // A flow call writes rows that stay for good, so it takes from the day like a line does.
    if (room.isFull) {
      return IngestHttp.said({ status: IngestStatuses.SLOW_DOWN, retryMs: room.retryMs });
    }

    room.count();

    if (named !== undefined) {
      const registered = IngestNumbers.register({ db, project, origin, numbers: named });

      return IngestHttp.said({ status: IngestStatuses.OK, body: { ...registered } });
    }

    const given = IngestNumbers.allocate({ db, project, origin, key: String(key) });

    return IngestHttp.said({ status: given.status, body: { id: given.id } });
  }

  /** The numbers a register takes: whole ones a flow can have, none twice; `undefined` for anything else. */
  private static numbersOf(opts: { numbers: unknown }): number[] | undefined {
    if (!Array.isArray(opts.numbers)) {
      return undefined;
    }

    const numbers = opts.numbers.flatMap((one: unknown) =>
      typeof one === 'number' &&
      Number.isInteger(one) &&
      one >= 1 &&
      one <= EventConstants.ITEM_NUMBER_MAX
        ? [one]
        : [],
    );

    return new Set(numbers).size === opts.numbers.length ? numbers : undefined;
  }

  /** The body, when there is a place to read it; the status to answer with when there is none or it does not arrive. */
  private async bodyOf(opts: {
    request: Request;
    id: string;
  }): Promise<{ text?: string; status: number }> {
    const { id } = opts;
    const { limits = {} } = this.opts;
    const held = this.readingOf.get(id) ?? 0;

    if (
      this.reading >= (limits.reading ?? IngestConstants.MAX_READING) ||
      held >= (limits.perToken ?? IngestConstants.MAX_READING_PER_TOKEN)
    ) {
      return { status: IngestStatuses.BUSY };
    }

    this.reading += 1;
    this.readingOf.set(id, held + 1);

    try {
      const read = await IngestHttp.textOf({
        request: opts.request,
        ms: limits.bodyMs ?? IngestConstants.BODY_MS,
      });

      return read;
    } finally {
      this.reading -= 1;
      this.readingOf.set(id, (this.readingOf.get(id) ?? 1) - 1);
    }
  }

  /** Read only as far as the limit and as long as the time; a client that goes is no error of the server. */
  private static async textOf(opts: {
    request: Request;
    ms: number;
  }): Promise<{ text?: string; status: number }> {
    const reader = opts.request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    let isLate = false;

    const give = (): void => {
      reader?.cancel().catch((error: unknown) => {
        logger.debug(`a body was not cancelled: ${TextValue.messageOf({ error })}`);
      });
    };

    const timer = setTimeout(() => {
      isLate = true;
      give();
    }, opts.ms);

    try {
      while (reader !== undefined) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        size += value.byteLength;

        if (size > TransportLimits.MAX_FRAME_BYTES) {
          give();

          return { status: IngestStatuses.TOO_LARGE };
        }

        chunks.push(value);
      }
    } catch (error) {
      logger.debug(`a body did not arrive: ${TextValue.messageOf({ error })}`);

      return { status: IngestStatuses.BUSY };
    } finally {
      clearTimeout(timer);
    }

    return isLate
      ? { status: IngestStatuses.BUSY }
      : { text: Buffer.concat(chunks).toString('utf8'), status: IngestStatuses.OK };
  }

  private static said(opts: {
    status: number;
    body?: Record<string, unknown>;
    retryMs?: number;
  }): Response {
    const { status, retryMs } = opts;

    return Response.json(
      { v: IngestConstants.VERSION, status, ...opts.body },
      {
        status,
        headers:
          retryMs === undefined
            ? {}
            : { 'retry-after': String(Math.max(1, Math.ceil(retryMs / 1000))) },
      },
    );
  }
}
