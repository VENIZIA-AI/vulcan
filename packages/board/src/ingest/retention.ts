import { EventRetention } from '@venizia/vulcan/ingest';
import type { EventStore, IRetentionRow } from '@venizia/vulcan/ingest';
import { IngestConstants } from './constants.ts';

/** A row a server may remove. */
interface IRemovable {
  seq: number;
  bytes: number;
  receivedMs: number | null;
}

/** The lines of one project: what they weigh, and those that may go, oldest first. */
interface IHeld {
  bytes: number;
  rows: IRemovable[];
  /** How many of `rows` are chosen. */
  gone: number;
}

/**
 * How much a server keeps. Rows go by when they were received, then by size, with the keep rules of a project's own log. No
 * transport position holds a row back, and the numbers of the flows are in their own table, which this never touches.
 */
export class IngestRetention {
  /**
   * First every row received more than `maxAgeDays` ago. Then, while what the file holds is over `maxBytes`, the oldest row of
   * the project that holds the most, so the flood of one project does not remove the history of a smaller one.
   */
  static run(opts: { store: EventStore; now: number; maxAgeDays?: number; maxBytes?: number }): {
    rows: number;
    bytes: number;
  } {
    const { store, now } = opts;
    const maxBytes = opts.maxBytes ?? IngestConstants.RETENTION_BYTES;
    const cutoff = now - (opts.maxAgeDays ?? IngestConstants.RETENTION_DAYS) * 24 * 60 * 60 * 1000;
    const projects = IngestRetention.read({ store });
    const sizes = new Map<number, number>();
    let live = store.liveBytes();

    const take = (held: IHeld, row: IRemovable): void => {
      sizes.set(row.seq, row.bytes);
      held.bytes -= row.bytes;
      held.gone += 1;
      live -= row.bytes;
    };

    for (const held of projects) {
      // Received times rise with the position, so the old rows are the first ones.
      for (const row of held.rows) {
        if (row.receivedMs === null || row.receivedMs >= cutoff) {
          break;
        }

        take(held, row);
      }
    }

    while (live > maxBytes) {
      const [largest] = projects
        .filter((held) => held.gone < held.rows.length)
        .toSorted((first, second) => second.bytes - first.bytes);

      if (largest === undefined) {
        break;
      }

      take(largest, largest.rows[largest.gone]);
    }

    let rows = 0;

    for (const chunk of EventRetention.chunks({ seqs: [...sizes.keys()], sizes })) {
      rows += store.deleteRows({ seqs: chunk });
    }

    if (rows > 0) {
      store.shrink();
    }

    return { rows, bytes: [...sizes.values()].reduce((total, bytes) => total + bytes, 0) };
  }

  /** One project at a time: the keep rules are of a project, and a server holds far more rows than a project does. */
  private static read(opts: { store: EventStore }): IHeld[] {
    const db = opts.store.database();
    const rowsOf = db.query<IRetentionRow & { receivedMs: number | null }, [string]>(
      "SELECT seq, length(CAST(line AS BLOB)) AS bytes, ts, type, flow_id AS flowId, json_extract(line, '$.said.state') AS state, received_ms AS receivedMs FROM event WHERE project = ? ORDER BY seq",
    );

    return db
      .query<{ project: string }, []>('SELECT DISTINCT project FROM event')
      .all()
      .map(({ project }) => {
        const all = rowsOf.all(project);
        const kept = EventRetention.exempt({ rows: all });

        return {
          bytes: all.reduce((total, row) => total + row.bytes, 0),
          rows: all.flatMap(({ seq, bytes, receivedMs }) =>
            kept.has(seq) ? [] : [{ seq, bytes, receivedMs }],
          ),
          gone: 0,
        };
      });
  }
}
