import type { Database } from 'bun:sqlite';
import { uptime } from 'node:os';
import { ShipperConstants } from './constants.ts';

/** The lock row of one shipper per transport name: SQL only, one immediate transaction per step. */
export class ShipperLock {
  /**
   * Takes the lock when there is none, or the holder's last beat is older than the stale limit or in the future (a clock that
   * stepped back). `false` means another shipper is alive.
   */
  static take(opts: { db: Database; name: string; owner: string; now: number }): boolean {
    const { db } = opts;

    return db
      .transaction(() => {
        const held = db
          .query<{ pid: number; beatMs: number }, [string]>(
            'SELECT pid, beat_ms AS beatMs FROM shipper_lock WHERE transport = ?',
          )
          .get(opts.name);

        // A holder that stopped beating but whose process is still there is stalled, not gone: a second shipper would stall the same way.
        if (
          held !== null &&
          ShipperLock.isStalled({ pid: held.pid, beatMs: held.beatMs, now: opts.now })
        ) {
          return false;
        }

        return (
          db
            .prepare(
              `INSERT INTO shipper_lock (transport, owner, pid, beat_ms) VALUES (?, ?, ?, ?)
               ON CONFLICT (transport) DO UPDATE SET owner = excluded.owner, pid = excluded.pid, beat_ms = excluded.beat_ms
               WHERE shipper_lock.beat_ms < ? OR shipper_lock.beat_ms > ?`,
            )
            .run(
              opts.name,
              opts.owner,
              process.pid,
              opts.now,
              opts.now - ShipperConstants.STALE_MS,
              opts.now + ShipperConstants.STALE_MS,
            ).changes > 0
        );
      })
      .immediate();
  }

  /**
   * A lock that stopped beating whose process, on this host, is still there and is not the caller: it is stalled, not gone, and it is
   * never taken over while that process lives, so a hung destination holds one process and no more. A beat older than the host's
   * uptime was made before the last boot: whatever has that pid now is not the shipper.
   */
  static isStalled(opts: { pid: number; beatMs: number; now: number }): boolean {
    const age = opts.now - opts.beatMs;

    if (Math.abs(age) <= ShipperConstants.STALE_MS || age > uptime() * 1000) {
      return false;
    }

    if (opts.pid === process.pid) {
      return false;
    }

    try {
      process.kill(opts.pid, 0);

      return true;
    } catch (error) {
      // EPERM: the process exists and is somebody else's.
      return error instanceof Error && 'code' in error && error.code === 'EPERM';
    }
  }

  /** Runs `run` in an immediate transaction only while `owner` still holds the lock; `undefined` means it does not. */
  static fenced<T>(opts: {
    db: Database;
    name: string;
    owner: string;
    run: () => T;
  }): { value: T } | undefined {
    const { db } = opts;

    return db
      .transaction(() => {
        const held = db
          .query<{ held: number }, [string, string]>(
            'SELECT 1 AS held FROM shipper_lock WHERE transport = ? AND owner = ?',
          )
          .get(opts.name, opts.owner);

        return held === null ? undefined : { value: opts.run() };
      })
      .immediate();
  }

  /** Writes a beat; `false` means the lock is no longer this owner's. */
  static beat(opts: { db: Database; name: string; owner: string; now: number }): boolean {
    return (
      opts.db
        .prepare('UPDATE shipper_lock SET beat_ms = ? WHERE transport = ? AND owner = ?')
        .run(opts.now, opts.name, opts.owner).changes > 0
    );
  }

  /** The idle exit: gives the lock up only while no event is past the cursor (a missing cursor row counts as 0). */
  static release(opts: { db: Database; name: string; owner: string }): boolean {
    const { db } = opts;

    return db
      .transaction(
        () =>
          db
            .prepare(
              `DELETE FROM shipper_lock WHERE transport = ? AND owner = ?
               AND NOT EXISTS (SELECT 1 FROM event WHERE seq > coalesce((SELECT acked_seq FROM ship_cursor WHERE transport = ?), 0))`,
            )
            .run(opts.name, opts.owner, opts.name).changes > 0,
      )
      .immediate();
  }

  /** Gives the lock up whatever is pending: a halted shipper, or one that was told to leave. */
  static drop(opts: { db: Database; name: string; owner: string }): void {
    opts.db
      .prepare('DELETE FROM shipper_lock WHERE transport = ? AND owner = ?')
      .run(opts.name, opts.owner);
  }

  /** Removes the lock of a name whoever holds it: `--resume` and `--forget`, which run under it first. */
  static clear(opts: { db: Database; name: string }): void {
    opts.db.prepare('DELETE FROM shipper_lock WHERE transport = ?').run(opts.name);
  }
}
