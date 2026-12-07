import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Database } from 'bun:sqlite';
import { Fallback } from '../common/fallback.ts';
import { EventFlags, EventSubcommands } from '../events/common/constants.ts';
import { ShipperConstants } from './constants.ts';
import type { ITransportSet } from './active.ts';

/** Starts the shippers. Reads a few indexed rows and may spawn one process: a hook runs it, so it loads no package and never throws. */
export class ShipperSpawner {
  /** The vars a spawned process must not inherit: they change how bun loads code. */
  private static readonly LOADER_ENV = /^(BUN_OPTIONS|NODE_OPTIONS|BUN_CONFIG_.*|BUN_INSPECT.*)$/;

  /** The active names that have rows to send, no live lock, no wait left, and are not halted. */
  static due(opts: { db: Database; set: ITransportSet; now: number }): string[] {
    if (opts.set.active.length === 0) {
      return [];
    }

    return opts.db
      .query<{ name: string }, [string, number, number, number]>(
        `SELECT c.transport AS name FROM ship_cursor c LEFT JOIN shipper_lock l ON l.transport = c.transport
         WHERE c.transport IN (SELECT value FROM json_each(?)) AND c.halted_fingerprint IS NULL
           AND (c.next_try_ms IS NULL OR c.next_try_ms <= ?)
           AND (l.transport IS NULL OR l.beat_ms < ? OR l.beat_ms > ?)
           AND EXISTS (SELECT 1 FROM event WHERE seq > c.acked_seq)
         ORDER BY c.transport`,
      )
      .all(
        JSON.stringify(opts.set.active.map((one) => one.name)),
        opts.now,
        opts.now - ShipperConstants.STALE_MS,
        opts.now + ShipperConstants.STALE_MS,
      )
      .map((row) => row.name);
  }

  /** One spawn per call: the shipper of the one due name, or one `event ship --wake` for two or more (no shipper spawns another). */
  static after(opts: { root: string; db: Database; set: ITransportSet; now?: number }): void {
    Fallback.of({
      read: () => {
        const due = ShipperSpawner.due({ db: opts.db, set: opts.set, now: opts.now ?? Date.now() });

        if (due.length === 1) {
          ShipperSpawner.start({ root: opts.root, args: [due[0] ?? ''] });
        } else if (due.length > 1) {
          ShipperSpawner.start({ root: opts.root, args: [EventFlags.WAKE] });
        }
      },
      orElse: undefined,
    });
  }

  /** `<root>/node_modules/.bin/vulcan event ship <args>`, detached and silent; nothing happens when that project has no vulcan installed. */
  static start(opts: { root: string; args: string[] }): void {
    const bin = join(opts.root, 'node_modules', '.bin', 'vulcan');

    if (!existsSync(bin)) {
      return;
    }

    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !ShipperSpawner.LOADER_ENV.test(key)),
    );
    const child = spawn(
      'bun',
      ['--no-env-file', '--config=/dev/null', bin, 'event', EventSubcommands.SHIP, ...opts.args],
      { cwd: opts.root, env, detached: true, stdio: 'ignore' },
    );

    child.on('error', () => {});
    child.unref();
  }
}
