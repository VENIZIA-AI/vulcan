import type { Database } from 'bun:sqlite';
import { LoggerFactory } from '@venizia/ignis-helpers';
import { EventConstants, EventStoreConstants, RecordValue, TextValue } from '@venizia/vulcan/board';
import { Fallback } from '@venizia/vulcan/board/shared';
import { AllocatorConstants, TransportLimits } from '@venizia/vulcan/ingest';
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

  constructor(
    private readonly opts: {
      db: Database;
      batches: IngestBatches;
      /** The base path of the server: the `url` of a client ends with it. */
      base: string;
      now?: () => number;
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
    const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
    const grant = token === undefined ? undefined : IngestTokens.find({ db: this.opts.db, token });

    if (grant === undefined) {
      return IngestHttp.said({ status: IngestStatuses.UNAUTHORIZED });
    }

    const text = await IngestHttp.textOf({ request });

    if (text === undefined) {
      return IngestHttp.said({ status: IngestStatuses.TOO_LARGE });
    }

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
      : this.flow({ grant, origin, body, isRegister: path === this.register });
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

    const entries = events.flatMap((one: unknown): IIngestEntry[] =>
      RecordValue.isRecord(one) &&
      typeof one['seq'] === 'number' &&
      Number.isSafeInteger(one['seq']) &&
      one['event'] !== undefined
        ? [{ seq: one['seq'], line: JSON.stringify(one['event']) }]
        : [],
    );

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
    isRegister: boolean;
  }): Response {
    const { db } = this.opts;
    const { grant, origin, isRegister } = opts;
    const { project, key, numbers } = opts.body;

    if (typeof project !== 'string') {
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

  /** The body, read only as far as the limit; `undefined` when it is longer. */
  private static async textOf(opts: { request: Request }): Promise<string | undefined> {
    const chunks: Uint8Array[] = [];
    let size = 0;

    for await (const chunk of opts.request.body ?? []) {
      size += chunk.byteLength;

      if (size > TransportLimits.MAX_FRAME_BYTES) {
        return undefined;
      }

      chunks.push(chunk);
    }

    return Buffer.concat(chunks).toString('utf8');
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
        headers: retryMs === undefined ? {} : { 'retry-after': String(Math.ceil(retryMs / 1000)) },
      },
    );
  }
}
