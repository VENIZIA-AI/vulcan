import { DurationMultipliers, DurationUnits } from '@venizia/vulcan-okf';
import type { IDuration } from '@venizia/vulcan-okf';
import { RecordValue } from '../common/record.ts';
import { QuantitySchemas } from '../config/common/schema.ts';
import { ShipDeadReasons, ShipStatuses, ShipperConstants, TransportLimits } from './constants.ts';
import type { IShipDead, IShipRow, TShipDeadReason, TShipOutcome } from './types.ts';

/** The rows of one batch as they go on the wire, with those that cannot go. */
export interface IShipBatch {
  rows: IShipRow[];
  events: { seq: number; event: unknown }[];
  dead: IShipDead[];
  last: number;
}

/** What the http and the tcp sender share: the events of a batch, and what a status and an ack of the contract mean. */
export class BatchAck {
  /** The `retry` a server answers a refusal with: a duration of zero or more. */
  static readonly RETRY_SCHEMA = QuantitySchemas.duration({
    min: { value: 0, unit: DurationUnits.MILLISECOND },
    example: "{ value: 30, unit: 'second' }",
  });

  static of(opts: { rows: IShipRow[] }): IShipBatch {
    const dead: IShipDead[] = [];
    const events = opts.rows.flatMap((row) => {
      try {
        const event: unknown = JSON.parse(row.line);

        return [{ seq: row.seq, event }];
      } catch {
        dead.push({ row, reason: ShipDeadReasons.BAD_EVENT });

        return [];
      }
    });

    return { rows: opts.rows, events, dead, last: opts.rows.at(-1)?.seq ?? 0 };
  }

  /**
   * What a status other than 200 comes to. `said` is how the transport names it; nothing else the server wrote is kept, since it
   * may echo what was sent.
   */
  static refused(opts: { status: number; said: string; retryMs?: number }): TShipOutcome {
    const { status, said } = opts;

    if (status === 400) {
      return { status: ShipStatuses.SPLIT, error: said, reason: ShipDeadReasons.BAD_EVENT };
    }

    if (status === 413) {
      return { status: ShipStatuses.SPLIT, error: said, reason: ShipDeadReasons.TOO_BIG };
    }

    if (status === 401 || status === 403) {
      return {
        status: ShipStatuses.HALT,
        error: `the server refused the request (${said}): check the token and its scope`,
      };
    }

    if (status === 426) {
      return {
        status: ShipStatuses.HALT,
        error: `the server does not speak this protocol version (${said}): upgrade vulcan or the server`,
      };
    }

    return {
      status: ShipStatuses.RETRY,
      error: said,
      ...(opts.retryMs === undefined ? {} : { retryMs: opts.retryMs }),
    };
  }

  /** The wait a server asked for, kept inside the floor and the cap of the backoff. */
  static clampWait(opts: { ms: number }): number {
    return Math.min(
      Math.max(opts.ms, TransportLimits.RETRY_AFTER_MIN_MS),
      ShipperConstants.BACKOFF_CAP_MS,
    );
  }

  /** The `retryMs` of an outcome from the `retry` a server answered, or nothing when it asked for no wait. */
  static waitOf(opts: { retry: IDuration | undefined }): { retryMs?: number } {
    const milliseconds =
      opts.retry === undefined ? 0 : DurationMultipliers.toMilliseconds(opts.retry);

    return milliseconds > 0 ? { retryMs: BatchAck.clampWait({ ms: milliseconds }) } : {};
  }

  /** An error text as it may be kept: without the token. */
  static redact(opts: { text: string; token: string | undefined }): string {
    const { text, token } = opts;

    if (token === undefined || !text.includes(token)) {
      return text.slice(0, 200);
    }

    // Cutting a short token out would show it, by where the cuts fall: the whole text goes instead.
    return token.length < TransportLimits.MIN_REDACTABLE_TOKEN
      ? 'the connection failed (the detail held the token and is left out)'
      : text.split(token).join('[token]').slice(0, 200);
  }

  /** The answer to the batch numbered `sent`; one that is not its ack leaves the batch to be sent again. */
  static taken(opts: { body: unknown; sent: number; batch: IShipBatch }): TShipOutcome {
    const { body, batch } = opts;

    if (
      !RecordValue.isRecord(body) ||
      body['v'] !== 1 ||
      body['status'] !== 200 ||
      body['batch'] !== opts.sent
    ) {
      return {
        status: ShipStatuses.RETRY,
        error: 'the answer of the server is not an ack of this batch',
      };
    }

    const refused = (Array.isArray(body['rejected']) ? body['rejected'] : []).flatMap((one) => {
      return RecordValue.isRecord(one) && typeof one['seq'] === 'number'
        ? [{ seq: one['seq'], reason: BatchAck.reasonOf({ value: one['reason'] }) }]
        : [];
    });

    return BatchAck.sent({ batch, refused });
  }

  /** A batch the destination took, with the events it refused for good. */
  static sent(opts: {
    batch: IShipBatch;
    refused: { seq: number; reason: TShipDeadReason }[];
  }): TShipOutcome {
    const { batch } = opts;
    const bySeq = new Map(
      batch.rows.map((row) => {
        return [row.seq, row];
      }),
    );
    const dead = [...batch.dead];
    let scope: string | undefined;

    for (const { seq, reason } of opts.refused) {
      const row = bySeq.get(seq);

      if (row === undefined) {
        continue;
      }

      dead.push({ row, reason });

      if (reason === ShipDeadReasons.SCOPE) {
        scope = `the server refused events of this project by scope: check that the token may write the key of this project (${dead.length} so far)`;
      }
    }

    return {
      status: ShipStatuses.SENT,
      ackedSeq: batch.last,
      dead,
      ...(scope === undefined ? {} : { notice: scope, noticeKey: 'scope' }),
    };
  }

  private static reasonOf(opts: { value: unknown }): TShipDeadReason {
    return opts.value === ShipDeadReasons.SCOPE || opts.value === ShipDeadReasons.TOO_BIG
      ? opts.value
      : ShipDeadReasons.BAD_EVENT;
  }
}
