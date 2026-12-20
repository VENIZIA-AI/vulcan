import { DurationUnits } from '@venizia/vulcan-okf';
import type { Database } from 'bun:sqlite';
import { IngestConstants, IngestStatuses } from './constants.ts';
import { IngestLines } from './lines.ts';
import { IngestTokens } from './tokens.ts';
import type { IIngestAnswer, IIngestEntry, IIngestGrant, TIngestRoom } from './types.ts';

/**
 * What every transport does with a batch once its token is known: the copy the token is bound to, the share of the day, then the
 * store. The share is counted in memory, so a restart of the server starts it again.
 */
export class IngestBatches {
  private readonly used = new Map<string, { day: string; bytes: number }>();

  constructor(private readonly opts: { db: Database; quotaBytes?: number; maxAgeDays?: number }) {}

  accept(opts: {
    grant: IIngestGrant;
    origin: string;
    entries: IIngestEntry[];
    now: number;
  }): IIngestAnswer {
    const { db } = this.opts;
    const { grant, origin, entries, now } = opts;

    // A revoked token is stopped where it is looked up.
    if (!IngestTokens.isOf({ db, grant, origin })) {
      return { status: IngestStatuses.FORBIDDEN };
    }

    const bytes = entries.reduce((total, entry) => {
      return total + Buffer.byteLength(entry.line);
    }, 0);
    const room = this.roomFor({ id: grant.id, bytes, now });

    if (room.isFull) {
      return { status: IngestStatuses.SLOW_DOWN, retry: room.retry };
    }

    const answer = IngestLines.store({
      db,
      origin,
      projects: grant.projects,
      entries,
      now,
      maxAgeDays: this.opts.maxAgeDays,
    });

    if (answer.status === IngestStatuses.OK) {
      room.count();
    }

    return answer;
  }

  /**
   * Whether `bytes` more fit what the token `id` may send today. They are counted only by `count`; when they do not fit,
   * `retry` is what is left of the day.
   */
  roomFor(opts: { id: string; bytes: number; now: number }): TIngestRoom {
    const { id, now } = opts;
    const day = new Date(now).toISOString().slice(0, 10);
    const held = this.used.get(id);
    const bytes = (held?.day === day ? held.bytes : 0) + opts.bytes;

    if (bytes > (this.opts.quotaBytes ?? IngestConstants.QUOTA_BYTES)) {
      return {
        isFull: true,
        retry: {
          value: Date.parse(day) + 24 * 60 * 60 * 1000 - now,
          unit: DurationUnits.MILLISECOND,
        },
      };
    }

    return {
      isFull: false,
      count: () => {
        return this.used.set(id, { day, bytes });
      },
    };
  }
}
