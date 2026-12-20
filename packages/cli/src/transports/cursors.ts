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

    if (set.active.length === 0) {
      TransportCursors.consumeFloor({ db });

      return [];
    }

    const listed = JSON.stringify(set.names);
    const running = JSON.stringify(
      set.active.map((one) => {
        return one.name;
      }),
    );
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
    // A cursor behind the highest row retention ever deleted: rows it was not sent are gone (retention only waits for active names;
    // rows kept for other reasons, such as open flows, do not hide the gap). The hard cap has its own record, so a name whose
    // `ship_loss` row reaches the deleted position is left alone.
    const deletedTo = `coalesce((SELECT CAST(value AS INTEGER) FROM meta WHERE key = '${EventStoreConstants.RETENTION_DELETED_KEY}'), 0)`;
    const gone = db.query<{ deletedTo: number }, [number, string]>(
      `UPDATE ship_cursor SET acked_seq = ${deletedTo}, updated_ms = ?
       WHERE transport = ? AND acked_seq < ${deletedTo}
         AND NOT EXISTS (SELECT 1 FROM ship_loss WHERE ship_loss.transport = ship_cursor.transport AND ship_loss.to_seq >= ${deletedTo})
       RETURNING acked_seq AS deletedTo`,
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

      const lost = gone.get(opts.now, one.name);

      if (lost !== null) {
        note(
          `transport ${one.name}: events up to seq ${lost.deletedTo} were deleted before it was sent them and cannot be sent now; it goes on after them`,
        );
      }
    }

    TransportCursors.consumeFloor({ db });

    return notes;
  }

  /**
   * The relay floor of a parent is for the names that are active when the first relay lands: the next write of this database, with
   * or without an active name, has read it and drops it, so a name switched on later starts at the end of the log.
   */
  private static consumeFloor(opts: { db: Database }): void {
    opts.db.query("DELETE FROM meta WHERE key = 'relay_floor'").run();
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

  /** The lowest position any cursor row has acknowledged, whatever its name, or 0 with none: the bound while the list of names cannot be read. */
  static boundOfAll(opts: { db: Database }): number | undefined {
    return (
      opts.db
        .query<{ bound: number | null }, []>('SELECT min(acked_seq) AS bound FROM ship_cursor')
        .get()?.bound ?? 0
    );
  }

  /** Every name that has a cursor row. */
  static namesOf(opts: { db: Database }): string[] {
    return opts.db
      .query<{ transport: string }, []>('SELECT transport FROM ship_cursor ORDER BY transport')
      .all()
      .map((row) => {
        return row.transport;
      });
  }

  /** What each named transport has acknowledged; a name with no row is at 0. */
  static ackedOf(opts: { db: Database; names: string[] }): Map<string, number> {
    const rows = opts.db
      .query<{ name: string; acked: number }, [string]>(
        'SELECT n.value AS name, coalesce(c.acked_seq, 0) AS acked FROM json_each(?) AS n LEFT JOIN ship_cursor c ON c.transport = n.value',
      )
      .all(JSON.stringify(opts.names));

    return new Map(
      rows.map((row) => {
        return [row.name, row.acked];
      }),
    );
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
