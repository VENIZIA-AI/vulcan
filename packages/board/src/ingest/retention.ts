import type { Database } from 'bun:sqlite';
import { getError } from '@venizia/ignis-helpers/core';
import { EventConstants, EventStoreConstants } from '@venizia/vulcan/board';
import { EventTypes, FlowStates } from '@venizia/vulcan/ingest';
import type { EventStore } from '@venizia/vulcan/ingest';
import { IngestConstants } from './constants.ts';

/** A row as retention reads it. */
interface IRetained {
  seq: number;
  bytes: number;
  project: string;
  type: string;
  flowId: string | null;
  receivedMs: number | null;
}

/** What one flow says so far: the statement that holds, and its newest `flow` line. */
interface ISaid {
  project: string;
  flowId: string;
  at?: string;
  state?: string | null;
  statedSeq?: number;
  newest: string;
  newestSeq: number;
}

/** What a run decides before it removes anything: the rows that stay, and what each project weighs. */
interface IPlan {
  /** The last position there was when the run started; a later row is not its business. */
  last: number;
  kept: Set<number>;
  /** The statement that closed a flow, by position: it goes only after every other line of that flow. */
  closing: Map<number, { project: string; flowId: string }>;
  bytes: Map<string, number>;
  /** Of those, what may go: not a kept row or an alias. */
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

const COLUMNS =
  'seq, length(CAST(line AS BLOB)) AS bytes, project, type, flow_id AS flowId, received_ms AS receivedMs';

/**
 * How much a server keeps. Rows go by when they were received, then by size. An alias stays, as do the newest queue of a
 * project and what says an open flow is open. "Newest" is judged as the board folds, by the time a line says, because a server
 * gets lines in whatever order its senders have them. It reads a bounded range at a time and lets other work run between.
 */
export class IngestRetention {
  /**
   * First every row received more than `maxAgeDays` ago. Then, while the file holds more than `maxBytes`, the oldest row of
   * the project that holds the most, so the flood of one project does not remove the history of a smaller one.
   */
  static async run(opts: {
    store: EventStore;
    now: number;
    maxAgeDays?: number;
    maxBytes?: number;
    /** What the database holds; default what its pages say. */
    liveBytes?: () => number;
  }): Promise<{ rows: number; bytes: number }> {
    const { store, now } = opts;
    const maxAgeDays = opts.maxAgeDays ?? IngestConstants.RETENTION_DAYS;
    const maxBytes = opts.maxBytes ?? IngestConstants.RETENTION_BYTES;
    const liveBytes = opts.liveBytes ?? ((): number => store.liveBytes());

    if (!(maxAgeDays > 0) || !(maxBytes >= 0)) {
      throw getError({
        message: `retention takes days above 0 and bytes from 0, got ${maxAgeDays} and ${maxBytes}`,
      });
    }

    const taken: ITaken = { store, pending: [], pendingBytes: 0, rows: 0, bytes: 0 };
    const plan = await IngestRetention.plan({ db: store.database() });
    const cutoff = now - maxAgeDays * EventConstants.DAY_MS;

    await IngestRetention.byAge({ taken, plan, cutoff });

    let removed = -1;

    // A row costs more than its line: the indexes hold it too. Each pass takes what that estimate says and measures again.
    while (liveBytes() > maxBytes && removed !== taken.rows) {
      removed = taken.rows;
      await IngestRetention.bySize({ taken, plan, live: liveBytes(), maxBytes });
    }

    if (taken.rows > 0) {
      store.shrink();
    }

    return { rows: taken.rows, bytes: taken.bytes };
  }

  /** One pass over the rows, a range at a time; it holds one entry per flow and project, never the rows. */
  private static async plan(opts: { db: Database }): Promise<IPlan> {
    const { db } = opts;
    const last = db.query<{ last: number | null }, []>('SELECT max(seq) AS last FROM event').get();
    const range = db.query<
      IRetained & { id: string; ts: string; at: string | null; state: string | null },
      [number, number]
    >(
      `SELECT ${COLUMNS}, id, ts, json_extract(line, '$.said.at') AS at, json_extract(line, '$.said.state') AS state FROM event WHERE seq > ? AND seq <= ? ORDER BY seq`,
    );
    const plan: IPlan = {
      last: last?.last ?? 0,
      kept: new Set(),
      closing: new Map(),
      bytes: new Map(),
      removable: new Map(),
    };
    const flows = new Map<string, ISaid>();
    const queues = new Map<string, { newest: string; seq: number }>();

    for (let low = 0; low < plan.last; low += IngestConstants.RETENTION_RANGE) {
      const high = Math.min(low + IngestConstants.RETENTION_RANGE, plan.last);

      for (const row of range.all(low, high)) {
        const { seq, project, type, flowId } = row;
        const newest = `${row.ts} ${row.id}`;

        plan.bytes.set(project, (plan.bytes.get(project) ?? 0) + row.bytes);

        if (type !== EventTypes.ALIAS) {
          plan.removable.set(project, (plan.removable.get(project) ?? 0) + row.bytes);
        }

        if (type === EventTypes.QUEUE) {
          const held = queues.get(project);

          if (held === undefined || newest >= held.newest) {
            queues.set(project, { newest, seq });
          }
        } else if (type === EventTypes.FLOW && flowId !== null) {
          const key = `${project} ${flowId}`;
          const held = flows.get(key) ?? { project, flowId, newest, newestSeq: seq };

          if (newest >= held.newest) {
            held.newest = newest;
            held.newestSeq = seq;
          }

          if (row.at !== null && (held.at === undefined || row.at >= held.at)) {
            held.at = row.at;
            held.state = row.state;
            held.statedSeq = seq;
          }

          flows.set(key, held);
        }
      }

      await Bun.sleep(0);
    }

    for (const { seq } of queues.values()) {
      plan.kept.add(seq);
    }

    for (const { project, flowId, state, statedSeq, newestSeq } of flows.values()) {
      const isClosed = state === FlowStates.DONE || state === FlowStates.DROPPED;

      if (!isClosed) {
        plan.kept.add(newestSeq).add(statedSeq ?? newestSeq);
      } else if (statedSeq !== undefined) {
        plan.closing.set(statedSeq, { project, flowId });
      }
    }

    // The kept rows are known only now: take them off what may go.
    const size = db.query<{ project: string; bytes: number }, [number]>(
      'SELECT project, length(CAST(line AS BLOB)) AS bytes FROM event WHERE seq = ?',
    );

    for (const seq of plan.kept) {
      const row = size.get(seq);

      if (row !== null) {
        plan.removable.set(row.project, (plan.removable.get(row.project) ?? 0) - row.bytes);
      }
    }

    return plan;
  }

  private static async byAge(opts: { taken: ITaken; plan: IPlan; cutoff: number }): Promise<void> {
    const { taken, plan, cutoff } = opts;
    const db = taken.store.database();
    const range = db.query<IRetained, [number, number]>(
      `SELECT ${COLUMNS} FROM event WHERE seq > ? AND seq <= ? ORDER BY seq`,
    );
    const isOld = (row: IRetained): boolean => row.receivedMs !== null && row.receivedMs < cutoff;

    for (let low = 0; low < plan.last; low += IngestConstants.RETENTION_RANGE) {
      const high = Math.min(low + IngestConstants.RETENTION_RANGE, plan.last);

      for (const row of range.all(low, high)) {
        if (isOld(row) && IngestRetention.isRemovable({ plan, row })) {
          IngestRetention.take({ taken, plan, row });
        }
      }

      IngestRetention.flush({ taken });
      await Bun.sleep(0);
    }

    // After the rest: a closing statement goes once no other line of its flow is left.
    const one = db.query<IRetained, [number]>(`SELECT ${COLUMNS} FROM event WHERE seq = ?`);

    for (const [seq, flow] of plan.closing) {
      const row = one.get(seq);

      if (row !== null && isOld(row) && IngestRetention.isAlone({ db, seq, ...flow })) {
        IngestRetention.take({ taken, plan, row });
        IngestRetention.flush({ taken });
        await Bun.sleep(0);
      }
    }
  }

  /**
   * One pass over the positions that takes, of each project above a common level, its oldest rows down to that level: the same
   * rows as taking the oldest of the largest project one at a time.
   */
  private static async bySize(opts: {
    taken: ITaken;
    plan: IPlan;
    live: number;
    maxBytes: number;
  }): Promise<void> {
    const { taken, plan } = opts;
    const db = taken.store.database();
    const total = [...plan.bytes.values()].reduce((sum, bytes) => sum + bytes, 0);
    const cost = total === 0 ? 1 : Math.max(1, opts.live / total);
    const quotas = IngestRetention.quotasOf({ plan, bytes: (opts.live - opts.maxBytes) / cost });
    const range = db.query<IRetained, [number, number]>(
      `SELECT ${COLUMNS} FROM event WHERE seq > ? AND seq <= ? ORDER BY seq`,
    );

    for (let low = 0; low < plan.last && quotas.size > 0; low += IngestConstants.RETENTION_RANGE) {
      const high = Math.min(low + IngestConstants.RETENTION_RANGE, plan.last);

      for (const row of range.all(low, high)) {
        const quota = quotas.get(row.project);

        if (quota === undefined) {
          continue;
        }

        const flow = plan.closing.get(row.seq);

        if (flow !== undefined) {
          IngestRetention.flush({ taken });
        }

        const isGoing =
          flow === undefined
            ? IngestRetention.isRemovable({ plan, row })
            : IngestRetention.isAlone({ db, seq: row.seq, ...flow });

        if (!isGoing) {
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
    const above = (level: number): [string, number][] =>
      [...plan.bytes].map(([project, held]) => [
        project,
        Math.max(0, Math.min(plan.removable.get(project) ?? 0, held - level)),
      ]);
    const sumAt = (level: number): number =>
      above(level).reduce((sum, [, bytes]) => sum + bytes, 0);
    let low = 0;
    let high = 0;

    for (const held of plan.bytes.values()) {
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

    return new Map(above(low).filter(([, bytes]) => bytes > 0));
  }

  private static isRemovable(opts: { plan: IPlan; row: IRetained }): boolean {
    const { seq, type } = opts.row;

    return type !== EventTypes.ALIAS && !opts.plan.kept.has(seq) && !opts.plan.closing.has(seq);
  }

  /** Whether no other line of the flow is left; an alias names the id a flow had and does not count. */
  private static isAlone(opts: {
    db: Database;
    project: string;
    flowId: string;
    seq: number;
  }): boolean {
    return (
      opts.db
        .query(
          'SELECT 1 FROM event WHERE flow_id = ? AND project = ? AND seq <> ? AND type <> ? LIMIT 1',
        )
        .get(opts.flowId, opts.project, opts.seq, EventTypes.ALIAS) === null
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
