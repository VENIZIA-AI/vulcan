import type { Database } from 'bun:sqlite';
import { getError } from '@venizia/ignis-helpers/core';
import { EventConstants, EventStoreConstants } from '@venizia/vulcan/board';
import { RetentionKeeps } from '@venizia/vulcan/ingest';
import type { EventStore, IKeepRow } from '@venizia/vulcan/ingest';
import { IngestConstants } from './constants.ts';

/** A row as retention reads it. */
interface IRetained {
  seq: number;
  bytes: number;
  project: string;
  receivedMs: number | null;
}

/** What a run decides before it removes anything: the rows that stay, and what each project weighs. */
interface IPlan {
  /** The last position there was when the run started; a later row is not its business. */
  last: number;
  kept: Set<number>;
  bytes: Map<string, number>;
  /** Of those bytes, what may go. */
  removable: Map<string, number>;
}

/** The rows chosen and not yet deleted, and what is gone. */
interface ITaken {
  store: EventStore;
  pending: number[];
  pendingBytes: number;
  rows: number;
  bytes: number;
}

const COLUMNS = 'seq, length(CAST(line AS BLOB)) AS bytes, project, received_ms AS receivedMs';

/**
 * How much a server keeps. Rows go by when they were received, then by size; `RetentionKeeps` says which stay whatever the
 * limits. It reads a bounded range at a time and lets other work run between.
 */
export class IngestRetention {
  /**
   * First every row received more than `maxAgeDays` ago. Then, while the lines that may go are more than `maxBytes`, the
   * oldest row of the project that holds the most, so the flood of one project does not remove the history of a smaller one.
   * What no retention removes, rows and flow numbers alike, counts against no limit: the file is larger than `maxBytes`.
   */
  static async run(opts: {
    store: EventStore;
    now: number;
    maxAgeDays?: number;
    maxBytes?: number;
    /** Ends the run at the next range: what was removed stays removed, and no row that must stay has gone. */
    signal?: AbortSignal;
  }): Promise<{ rows: number; bytes: number }> {
    const { store, now } = opts;
    const maxAgeDays = opts.maxAgeDays ?? IngestConstants.RETENTION_DAYS;
    const maxBytes = opts.maxBytes ?? IngestConstants.RETENTION_BYTES;

    if (!(maxAgeDays > 0) || !(maxBytes >= 0)) {
      throw getError({
        message: `retention takes days above 0 and bytes from 0, got ${maxAgeDays} and ${maxBytes}`,
      });
    }

    const taken: ITaken = { store, pending: [], pendingBytes: 0, rows: 0, bytes: 0 };
    const { signal } = opts;
    const plan = await IngestRetention.plan({ db: store.database(), signal });
    const cutoff = now - maxAgeDays * EventConstants.DAY_MS;

    // A plan cut short does not know every row that must stay, so nothing is removed by it.
    if (signal?.aborted === true) {
      return { rows: 0, bytes: 0 };
    }

    await IngestRetention.byAge({ taken, plan, cutoff, signal });

    const loose = [...plan.removable.values()].reduce((sum, bytes) => {
      return sum + bytes;
    }, 0);

    if (loose > maxBytes) {
      await IngestRetention.bySize({ taken, plan, bytes: loose - maxBytes, signal });
    }

    if (taken.rows > 0 && !signal?.aborted) {
      store.shrink();
    }

    return { rows: taken.rows, bytes: taken.bytes };
  }

  /** What to say when the file is far past the limit of its lines; `undefined` while it is not. */
  static warningOf(opts: { fileBytes: number; maxBytes: number }): string | undefined {
    const { fileBytes, maxBytes } = opts;

    return fileBytes > 2 * maxBytes
      ? `the database holds ${fileBytes} bytes, more than twice retention.maxBytes (${maxBytes}): the limit bounds the lines retention can remove, not the kept lines, the flow numbers or the indexes`
      : undefined;
  }

  /** One pass over the rows, a range at a time; it holds one entry per flow and alias, never the rows. */
  private static async plan(opts: { db: Database; signal?: AbortSignal }): Promise<IPlan> {
    const { db } = opts;
    const last = db.query<{ last: number | null }, []>('SELECT max(seq) AS last FROM event').get();
    const range = db.query<IKeepRow, [number, number]>(
      "SELECT seq, length(CAST(line AS BLOB)) AS bytes, project, type, flow_id AS flowId, id, ts, CASE WHEN type = 'flow' THEN line -> '$.said' END AS said FROM event WHERE seq > ? AND seq <= ? ORDER BY seq",
    );
    const keeps = new RetentionKeeps({ db });
    const plan: IPlan = {
      last: last?.last ?? 0,
      kept: new Set(),
      bytes: new Map(),
      removable: new Map(),
    };

    for (let low = 0; low < plan.last; low += IngestConstants.RETENTION_RANGE) {
      if (opts.signal?.aborted === true) {
        break;
      }

      const high = Math.min(low + IngestConstants.RETENTION_RANGE, plan.last);

      const rangeRows = range.all(low, high);

      for (const row of rangeRows) {
        keeps.see(row);
        plan.bytes.set(row.project, (plan.bytes.get(row.project) ?? 0) + row.bytes);
      }

      await Bun.sleep(0);
    }

    plan.removable = new Map(plan.bytes);

    const keptRows = keeps.rows();

    for (const { seq, project, bytes } of keptRows) {
      plan.kept.add(seq);
      plan.removable.set(project, (plan.removable.get(project) ?? 0) - bytes);
    }

    return plan;
  }

  private static async byAge(opts: {
    taken: ITaken;
    plan: IPlan;
    cutoff: number;
    signal?: AbortSignal;
  }): Promise<void> {
    const { taken, plan, cutoff } = opts;
    const range = taken.store
      .database()
      .query<IRetained, [number, number]>(
        `SELECT ${COLUMNS} FROM event WHERE seq > ? AND seq <= ? ORDER BY seq`,
      );

    for (let low = 0; low < plan.last; low += IngestConstants.RETENTION_RANGE) {
      if (opts.signal?.aborted === true) {
        return;
      }

      const high = Math.min(low + IngestConstants.RETENTION_RANGE, plan.last);

      const rangeRows = range.all(low, high);

      for (const row of rangeRows) {
        if (row.receivedMs !== null && row.receivedMs < cutoff && !plan.kept.has(row.seq)) {
          IngestRetention.take({ taken, plan, row });
        }
      }

      IngestRetention.flush({ taken });
      await Bun.sleep(0);
    }
  }

  /**
   * One pass over the positions that takes, of each project above a common level, its oldest rows down to that level: the same
   * rows as taking the oldest of the largest project one at a time, until `bytes` of lines are gone.
   */
  private static async bySize(opts: {
    taken: ITaken;
    plan: IPlan;
    bytes: number;
    signal?: AbortSignal;
  }): Promise<void> {
    const { taken, plan } = opts;
    const db = taken.store.database();
    const quotas = IngestRetention.quotasOf({ plan, bytes: opts.bytes });
    const range = db.query<IRetained, [number, number]>(
      `SELECT ${COLUMNS} FROM event WHERE seq > ? AND seq <= ? ORDER BY seq`,
    );

    for (let low = 0; low < plan.last && quotas.size > 0; low += IngestConstants.RETENTION_RANGE) {
      if (opts.signal?.aborted === true) {
        return;
      }

      const high = Math.min(low + IngestConstants.RETENTION_RANGE, plan.last);

      const rangeRows = range.all(low, high);

      for (const row of rangeRows) {
        const quota = quotas.get(row.project);

        if (quota === undefined || plan.kept.has(row.seq)) {
          continue;
        }

        IngestRetention.take({ taken, plan, row });

        if (quota <= row.bytes) {
          quotas.delete(row.project);
        } else {
          quotas.set(row.project, quota - row.bytes);
        }
      }

      IngestRetention.flush({ taken });
      await Bun.sleep(0);
    }
  }

  /** How much of each project goes for `bytes` to go in all: the largest are brought down to one level, as far as they can be. */
  private static quotasOf(opts: { plan: IPlan; bytes: number }): Map<string, number> {
    const { plan } = opts;

    const above = (level: number): [string, number][] => {
      return [...plan.bytes].map(([project, held]) => {
        return [project, Math.max(0, Math.min(plan.removable.get(project) ?? 0, held - level))];
      });
    };

    const sumAt = (level: number): number => {
      return above(level).reduce((sum, [, bytes]) => {
        return sum + bytes;
      }, 0);
    };

    let low = 0;
    let high = 0;

    const heldBytes = plan.bytes.values();

    for (const held of heldBytes) {
      high = Math.max(high, held);
    }

    // The highest level that still frees enough; level 0 when even everything does not.
    while (high - low > 1) {
      const middle = (low + high) / 2;

      if (sumAt(middle) >= opts.bytes) {
        low = middle;
      } else {
        high = middle;
      }
    }

    return new Map(
      above(low).filter(([, bytes]) => {
        return bytes > 0;
      }),
    );
  }

  private static take(opts: { taken: ITaken; plan: IPlan; row: IRetained }): void {
    const { taken, plan, row } = opts;

    taken.pending.push(row.seq);
    taken.pendingBytes += row.bytes;
    plan.bytes.set(row.project, (plan.bytes.get(row.project) ?? 0) - row.bytes);
    plan.removable.set(row.project, (plan.removable.get(row.project) ?? 0) - row.bytes);

    if (
      taken.pending.length >= EventStoreConstants.RETENTION_CHUNK_ROWS ||
      taken.pendingBytes >= EventStoreConstants.RETENTION_CHUNK_BYTES
    ) {
      IngestRetention.flush({ taken });
    }
  }

  /** One delete under one write lock. */
  private static flush(opts: { taken: ITaken }): void {
    const { taken } = opts;

    if (taken.pending.length === 0) {
      return;
    }

    taken.rows += taken.store.deleteRows({ seqs: taken.pending });
    taken.bytes += taken.pendingBytes;
    taken.pending = [];
    taken.pendingBytes = 0;
  }
}
