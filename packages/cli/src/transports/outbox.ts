import type { Database } from 'bun:sqlite';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { ShipperConstants, ShipWriteResults } from './constants.ts';
import { ShipperLock } from './lock.ts';
import { MovedNumbers } from './moved-numbers.ts';
import type { IShipDead, IShipRow, TShipWriteResult } from './types.ts';

/** What a shipper keeps of a cursor row. */
export interface IShipCursor {
  destination: string;
  ackedSeq: number;
  tries: number;
  nextTryMs: number | null;
  /** The fingerprint the name was halted with; `null` while it is not halted. */
  halted: string | null;
}

/** The outbox of one transport: the `event` table past its cursor, and the writes a shipper makes, each fenced by its lock. */
export class ShipOutbox {
  static cursor(opts: { db: Database; name: string }): IShipCursor | undefined {
    const row = opts.db
      .query<
        {
          destination: string;
          ackedSeq: number;
          tries: number;
          nextTryMs: number | null;
          halted: string | null;
        },
        [string]
      >(
        'SELECT destination, acked_seq AS ackedSeq, tries, next_try_ms AS nextTryMs, halted_fingerprint AS halted FROM ship_cursor WHERE transport = ?',
      )
      .get(opts.name);

    return row === null
      ? undefined
      : {
          destination: row.destination,
          ackedSeq: row.ackedSeq,
          tries: row.tries,
          nextTryMs: row.nextTryMs,
          halted: row.halted,
        };
  }

  /**
   * The next rows past `after`, as they go out (a moved number under its new id), at most `events` of them and, the first always,
   * at most `bytes` of line.
   */
  static rows(opts: { db: Database; after: number; events: number; bytes: number }): IShipRow[] {
    const found = opts.db
      .query<IShipRow, [number, number]>(
        'SELECT seq, line FROM event WHERE seq > ? ORDER BY seq LIMIT ?',
      )
      .all(opts.after, opts.events);
    const moved = MovedNumbers.of({ db: opts.db });
    const rows: IShipRow[] = [];
    let size = 0;

    for (const stored of found) {
      const row = { seq: stored.seq, line: MovedNumbers.rename({ line: stored.line, moved }) };

      size += Buffer.byteLength(row.line);

      if (rows.length > 0 && size > opts.bytes) {
        break;
      }

      rows.push(row);
    }

    return rows;
  }

  /**
   * Moves the cursor to `seq` and writes the refused rows to `ship_dead`, in one fenced transaction. `'lost'` means the lock is
   * no longer this shipper's; `'moved'` means the destination of the cursor changed under it.
   */
  static advance(opts: {
    db: Database;
    name: string;
    owner: string;
    destination: string;
    seq: number;
    dead: IShipDead[];
    now: number;
  }): TShipWriteResult {
    const { db } = opts;
    const fenced = ShipperLock.fenced({
      db,
      name: opts.name,
      owner: opts.owner,
      run: () => {
        const moved = db
          .prepare(
            `UPDATE ship_cursor SET acked_seq = max(acked_seq, ?), tries = 0, next_try_ms = NULL, last_error = NULL, updated_ms = ?
             WHERE transport = ? AND destination = ?`,
          )
          .run(opts.seq, opts.now, opts.name, opts.destination);

        if (moved.changes === 0) {
          return false;
        }

        const insert = db.prepare(
          'INSERT OR IGNORE INTO ship_dead (transport, seq, id, line, reason, ts) VALUES (?, ?, ?, ?, ?, ?)',
        );

        for (const one of opts.dead) {
          const id = ShipOutbox.idOf({ line: one.row.line });

          insert.run(
            opts.name,
            one.row.seq,
            id,
            one.row.line,
            one.reason,
            new Date(opts.now).toISOString(),
          );
        }

        return true;
      },
    });

    if (fenced === undefined) {
      return ShipWriteResults.LOST;
    }

    return fenced.value ? ShipWriteResults.DONE : ShipWriteResults.MOVED;
  }

  /** A try that failed: `tries` goes up and the next try waits `retryMs`, or the backoff of the contract (cap 5 minutes, jittered). */
  static fail(opts: {
    db: Database;
    name: string;
    owner: string;
    destination: string;
    error: string;
    retryMs?: number;
    now: number;
  }): TShipWriteResult {
    const { db } = opts;
    const fenced = ShipperLock.fenced({
      db,
      name: opts.name,
      owner: opts.owner,
      run: () => {
        const tries =
          db
            .query<{ tries: number }, [string, string]>(
              'SELECT tries FROM ship_cursor WHERE transport = ? AND destination = ?',
            )
            .get(opts.name, opts.destination)?.tries ?? 0;
        const wait =
          opts.retryMs === undefined
            ? Math.min(ShipperConstants.BACKOFF_CAP_MS, 1000 * 2 ** Math.min(tries, 20)) *
              (0.5 + Math.random() / 2)
            : Math.min(ShipperConstants.BACKOFF_CAP_MS, opts.retryMs);

        return (
          db
            .prepare(
              'UPDATE ship_cursor SET tries = tries + 1, next_try_ms = ?, last_error = ?, updated_ms = ? WHERE transport = ? AND destination = ?',
            )
            .run(
              opts.now + Math.round(wait),
              opts.error.slice(0, 200),
              opts.now,
              opts.name,
              opts.destination,
            ).changes > 0
        );
      },
    });

    if (fenced === undefined) {
      return ShipWriteResults.LOST;
    }

    return fenced.value ? ShipWriteResults.DONE : ShipWriteResults.MOVED;
  }

  /** Ends a halt whose cause changed, only while the lock is this owner's; the next halt is told again. */
  static unhalt(opts: { db: Database; name: string; owner: string; now: number }): void {
    ShipperLock.fenced({
      db: opts.db,
      name: opts.name,
      owner: opts.owner,
      run: () => {
        opts.db
          .prepare(
            'UPDATE ship_cursor SET halted_fingerprint = NULL, tries = 0, next_try_ms = NULL, updated_ms = ? WHERE transport = ?',
          )
          .run(opts.now, opts.name);
        opts.db.prepare('DELETE FROM meta WHERE key = ?').run(`notice:${opts.name}`);
      },
    });
  }

  /**
   * Counts one more event the destination refused on its own. The count is stored, so a new shipper goes on from it: only a batch
   * the destination takes, or the owner, starts it again.
   */
  static countRefused(opts: { db: Database; name: string; owner: string }): number {
    const counted = ShipperLock.fenced({
      db: opts.db,
      name: opts.name,
      owner: opts.owner,
      run: () => {
        return (
          opts.db
            .query<{ total: number }, [string]>(
              "INSERT INTO meta (key, value) VALUES (?, '1') ON CONFLICT (key) DO UPDATE SET value = CAST(value AS INTEGER) + 1 RETURNING CAST(value AS INTEGER) AS total",
            )
            .get(`refused:${opts.name}`)?.total ?? 0
        );
      },
    });

    return counted?.value ?? 0;
  }

  /** Stops the transport until the owner acts: the fingerprint blocks a respawn, and the lock goes. */
  static halt(opts: {
    db: Database;
    name: string;
    owner: string;
    destination: string;
    fingerprint: string;
    error: string;
    now: number;
  }): void {
    ShipperLock.fenced({
      db: opts.db,
      name: opts.name,
      owner: opts.owner,
      run: () => {
        opts.db
          .prepare(
            'UPDATE ship_cursor SET halted_fingerprint = ?, last_error = ?, updated_ms = ? WHERE transport = ? AND destination = ?',
          )
          .run(opts.fingerprint, opts.error.slice(0, 200), opts.now, opts.name, opts.destination);
        ShipperLock.drop({ db: opts.db, name: opts.name, owner: opts.owner });
      },
    });
  }

  /** The id of a stored line; a line that does not parse has none, and must not throw out of a fenced write. */
  private static idOf(opts: { line: string }): string {
    const event: unknown = Fallback.of({
      read: () => {
        return JSON.parse(opts.line);
      },
      orElse: undefined,
    });

    return RecordValue.isRecord(event) && typeof event['id'] === 'string' ? event['id'] : '';
  }
}
