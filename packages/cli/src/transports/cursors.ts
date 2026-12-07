import type { Database } from 'bun:sqlite';
import { EventStoreConstants, EventTypes } from '../events/common/index.ts';
import type { IEvent } from '../events/common/index.ts';
import { EventLog } from '../events/log.ts';
import type { ITransportSet } from './active.ts';

/** The cursor rows of the transports in `vulz.db`: created by the writer, read by retention. SQL only; a hook loads it. */
export class TransportCursors {
  /**
   * Run by the writer inside its event transaction, before its insert, for every active transport. A new
   * name gets a row at the end of the log, or at the position of an unlisted name that had the same destination (a rename); in a
   * database that a relay wrote into, never past `meta('relay_floor')`. A name whose destination changed is rebound at the end of
   * the log, unless a reader that loaded its config later has rebound it already. Returns the `needs-owner` lines to store.
   */
  static bind(opts: { db: Database; set: ITransportSet; source: string; now: number }): IEvent[] {
    const { db, set } = opts;
    const listed = JSON.stringify(set.names);
    const running = JSON.stringify(set.active.map((one) => one.name));
    const notes: IEvent[] = [];

    const note = (summary: string): void => {
      notes.push(
        EventLog.build({
          type: EventTypes.NEEDS_OWNER,
          actor: EventStoreConstants.TRANSPORT_ACTOR,
          source: opts.source,
          summary,
          now: opts.now,
        }),
      );
    };

    const read = db.query<{ destination: string }, [string]>(
      'SELECT destination FROM ship_cursor WHERE transport = ?',
    );
    const heir = db.query<{ acked: number | null }, [string, string, string]>(
      'SELECT min(acked_seq) AS acked FROM ship_cursor WHERE destination = ? AND transport <> ? AND transport NOT IN (SELECT value FROM json_each(?))',
    );
    const idle = db.query<{ count: number }, [string]>(
      'SELECT count(*) AS count FROM ship_cursor WHERE transport NOT IN (SELECT value FROM json_each(?))',
    );
    // The stamp is when the config that chose this destination was loaded, not when the row was written: a writer that waited for
    // the lock with an older config must not look newer than one that loaded a newer config meanwhile.
    const create = db.query(
      `INSERT OR IGNORE INTO ship_cursor (transport, destination, acked_seq, bound_ms, updated_ms)
       SELECT ?, ?, coalesce(?, min(coalesce(max(seq), 0), coalesce((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'relay_floor'), coalesce(max(seq), 0)))), ?, ? FROM event`,
    );
    const rebind = db.query(
      `UPDATE ship_cursor SET destination = ?, bound_ms = ?, acked_seq = (SELECT coalesce(max(seq), 0) FROM event), tries = 0,
         next_try_ms = NULL, last_error = NULL, halted_fingerprint = NULL, updated_ms = ?
       WHERE transport = ? AND destination <> '' AND destination <> ? AND bound_ms <= ?`,
    );
    // A cursor older than the oldest row kept: the rows between were deleted while this name was off (retention only waits for
    // active names). The hard cap has its own record, so a name that has a `ship_loss` row for the range is left alone.
    const gone = db.query(
      `UPDATE ship_cursor SET acked_seq = (SELECT min(seq) - 1 FROM event), updated_ms = ?
       WHERE transport = ? AND acked_seq < (SELECT min(seq) - 1 FROM event)
         AND NOT EXISTS (SELECT 1 FROM ship_loss WHERE ship_loss.transport = ship_cursor.transport AND ship_loss.to_seq >= ship_cursor.acked_seq)`,
    );

    for (const one of set.active) {
      const row = read.get(one.name);

      if (row === null) {
        const taken = heir.get(one.destination, one.name, listed)?.acked ?? null;
        const stale = idle.get(running)?.count ?? 0;

        create.run(one.name, one.destination, taken, set.loadedMs, opts.now);

        if (taken === null && stale > 0) {
          note(
            `transport ${one.name}: it starts at the end of the log; the events before are not sent there, and the cursors of other names do not carry over: run vulcan event ship ${one.name} --backfill <since> to send them`,
          );
        }
      } else if (row.destination !== one.destination) {
        const changed = rebind.run(
          one.destination,
          set.loadedMs,
          opts.now,
          one.name,
          one.destination,
          set.loadedMs,
        );

        if (changed.changes > 0) {
          note(
            `transport ${one.name}: its destination changed; it starts again at the end of the log: run vulcan event ship ${one.name} --backfill <since> to send the events before`,
          );
        }
      }

      if (gone.run(opts.now, one.name).changes > 0) {
        note(
          `transport ${one.name} was off while the log deleted events that it had not been sent: they cannot be sent now, the rest goes on from the oldest kept event`,
        );
      }
    }

    return notes;
  }

  /** The lowest position the given transports have acknowledged; `undefined` with no name. A name with no row counts as 0. */
  static boundOf(opts: { db: Database; names: string[] }): number | undefined {
    if (opts.names.length === 0) {
      return undefined;
    }

    return (
      opts.db
        .query<{ bound: number | null }, [string]>(
          'SELECT min(coalesce(c.acked_seq, 0)) AS bound FROM json_each(?) AS n LEFT JOIN ship_cursor c ON c.transport = n.value',
        )
        .get(JSON.stringify(opts.names))?.bound ?? undefined
    );
  }

  /** The lowest position any cursor row has acknowledged, whatever its name: the bound while the list of names cannot be read. */
  static boundOfAll(opts: { db: Database }): number | undefined {
    return (
      opts.db
        .query<{ bound: number | null }, []>('SELECT min(acked_seq) AS bound FROM ship_cursor')
        .get()?.bound ?? undefined
    );
  }

  /** What each named transport has acknowledged; a name with no row is at 0. */
  static ackedOf(opts: { db: Database; names: string[] }): Map<string, number> {
    const rows = opts.db
      .query<{ name: string; acked: number }, [string]>(
        'SELECT n.value AS name, coalesce(c.acked_seq, 0) AS acked FROM json_each(?) AS n LEFT JOIN ship_cursor c ON c.transport = n.value',
      )
      .all(JSON.stringify(opts.names));

    return new Map(rows.map((row) => [row.name, row.acked]));
  }

  /** One `ship_loss` row per crossing and transport, which a later chunk of the same crossing extends; `true` when this call made the row. */
  static recordLoss(opts: {
    db: Database;
    crossedMs: number;
    transport: string;
    fromSeq: number;
    toSeq: number;
    count: number;
  }): boolean {
    const known =
      opts.db
        .query('SELECT 1 FROM ship_loss WHERE crossed_ms = ? AND transport = ?')
        .get(opts.crossedMs, opts.transport) !== null;

    opts.db
      .query(
        'INSERT INTO ship_loss (crossed_ms, transport, from_seq, to_seq, count) VALUES (?, ?, ?, ?, ?) ON CONFLICT (crossed_ms, transport) DO UPDATE SET to_seq = excluded.to_seq, count = count + excluded.count',
      )
      .run(opts.crossedMs, opts.transport, opts.fromSeq, opts.toSeq, opts.count);

    return !known;
  }

  /**
   * The cursor of a name the config no longer lists once it is older than `cutoffMs`, its stale lock, and the dead letters and
   * loss records past the age. A name that is listed keeps its cursor whatever its age.
   */
  static prune(opts: {
    db: Database;
    names: string[];
    cutoffMs: number;
    staleBeatMs: number;
  }): void {
    const names = JSON.stringify(opts.names);

    opts.db
      .transaction(() => {
        opts.db
          .query(
            'DELETE FROM ship_cursor WHERE transport NOT IN (SELECT value FROM json_each(?)) AND updated_ms < ?',
          )
          .run(names, opts.cutoffMs);
        opts.db
          .query(
            'DELETE FROM shipper_lock WHERE transport NOT IN (SELECT value FROM json_each(?)) AND beat_ms < ?',
          )
          .run(names, opts.staleBeatMs);
        opts.db
          .query('DELETE FROM ship_dead WHERE ts < ?')
          .run(new Date(opts.cutoffMs).toISOString());
        opts.db.query('DELETE FROM ship_loss WHERE crossed_ms < ?').run(opts.cutoffMs);
      })
      .immediate();
  }
}
