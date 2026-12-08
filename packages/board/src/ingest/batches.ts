import type { Database } from 'bun:sqlite';
import { IngestConstants, IngestStatuses } from './constants.ts';
import { IngestLines } from './lines.ts';
import { IngestTokens } from './tokens.ts';
import type { IIngestAnswer, IIngestEntry, IIngestGrant } from './types.ts';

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

    // The write of a bind happens once per token; a revoked one is stopped where it is looked up.
    const isOwn =
      grant.origin === undefined
        ? IngestTokens.bind({ db, id: grant.id, origin })
        : grant.origin === origin;

    if (!isOwn) {
      return { status: IngestStatuses.FORBIDDEN };
    }

    const day = new Date(now).toISOString().slice(0, 10);
    const held = this.used.get(grant.id);
    const before = held?.day === day ? held.bytes : 0;
    const bytes = entries.reduce((total, entry) => total + Buffer.byteLength(entry.line), before);

    if (bytes > (this.opts.quotaBytes ?? IngestConstants.QUOTA_BYTES)) {
      const tomorrow = Date.parse(day) + 24 * 60 * 60 * 1000;

      return { status: IngestStatuses.SLOW_DOWN, retryMs: tomorrow - now };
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
      this.used.set(grant.id, { day, bytes });
    }

    return answer;
  }
}
