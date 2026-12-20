import type { Database } from 'bun:sqlite';
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { EventFlags, EventSubcommands } from '../events/common/constants.ts';
import type { ITransportSet } from './active.ts';
import { ShipperConstants } from './constants.ts';
import { HaltFingerprint } from './fingerprint.ts';
import { ShipperLock } from './lock.ts';

/** Starts the shippers. Reads a few indexed rows and may spawn one process: a hook runs it, so it loads no package and never throws. */
export class ShipperSpawner {
  /** The vars a spawned process must not inherit: they change how bun loads code or how it trusts a server. */
  private static readonly LOADER_ENV =
    /^(BUN_OPTIONS|NODE_OPTIONS|BUN_CONFIG_.*|BUN_INSPECT.*|NODE_TLS_.*|NODE_EXTRA_CA_CERTS)$/;

  /** `env` without those; the rest stays, because a secret of the profile may be a variable. */
  static environment(opts: {
    env: Record<string, string | undefined>;
  }): Record<string, string | undefined> {
    return Object.fromEntries(
      Object.entries(opts.env).filter(([key]) => {
        return !ShipperSpawner.LOADER_ENV.test(key);
      }),
    );
  }

  /** The active names that have rows to send, no live lock, no wait left, and no halt whose cause still stands. */
  static due(opts: { root: string; db: Database; set: ITransportSet; now: number }): string[] {
    if (opts.set.active.length === 0) {
      return [];
    }

    return opts.db
      .query<
        { name: string; halted: string | null; pid: number | null; beatMs: number | null },
        [string, number, number, number]
      >(
        `SELECT c.transport AS name, c.halted_fingerprint AS halted, l.pid AS pid, l.beat_ms AS beatMs FROM ship_cursor c LEFT JOIN shipper_lock l ON l.transport = c.transport
         WHERE c.transport IN (SELECT value FROM json_each(?))
           AND (c.next_try_ms IS NULL OR c.next_try_ms <= ?)
           AND (l.transport IS NULL OR l.beat_ms < ? OR l.beat_ms > ?)
           AND EXISTS (SELECT 1 FROM event WHERE seq > c.acked_seq)
         ORDER BY c.transport`,
      )
      .all(
        JSON.stringify(
          opts.set.active.map((one) => {
            return one.name;
          }),
        ),
        opts.now,
        opts.now - ShipperConstants.STALE_MS,
        opts.now + ShipperConstants.STALE_MS,
      )
      .filter((row) => {
        return (
          row.pid === null ||
          row.beatMs === null ||
          !ShipperLock.isStalled({ pid: row.pid, beatMs: row.beatMs, now: opts.now })
        );
      })
      .filter((row) => {
        return (
          row.halted === null ||
          row.halted !== HaltFingerprint.of({ root: opts.root, db: opts.db, name: row.name })
        );
      })
      .map((row) => {
        return row.name;
      });
  }

  /** A hook process spawns at most once, however many times it commits (a subagent stop commits twice, and the lock row does not exist until the spawned process has started). */
  private static hasSpawned = false;

  /** Lets a process that outlives one hook (a test) spawn again. */
  static resetForTest(): void {
    ShipperSpawner.hasSpawned = false;
  }

  /** One spawn per process: the shipper of the one due name, or one `event ship --wake` for two or more (no shipper spawns another). */
  static after(opts: { root: string; db: Database; set: ITransportSet; now?: number }): void {
    if (ShipperSpawner.hasSpawned) {
      return;
    }

    Fallback.of({
      read: () => {
        const due = ShipperSpawner.due({
          root: opts.root,
          db: opts.db,
          set: opts.set,
          now: opts.now ?? Date.now(),
        });

        if (due.length === 1) {
          ShipperSpawner.hasSpawned = ShipperSpawner.start({
            root: opts.root,
            args: [due[0] ?? ''],
          });
        } else if (due.length > 1) {
          ShipperSpawner.hasSpawned = ShipperSpawner.start({
            root: opts.root,
            args: [EventFlags.WAKE],
          });
        }
      },
      orElse: undefined,
    });
  }

  /**
   * `<root>/node_modules/.bin/vulcan event ship <args>`, detached and silent; `true` when a process was started. Nothing happens when
   * that project has no vulcan installed. An `isForeign` root is another project's (a parent's): it must be a vulcan project (its
   * manifest is there), its binary must resolve to a file inside it, and the process gets only PATH and HOME, not this one's secrets.
   */
  static start(opts: { root: string; args: string[]; isForeign?: boolean }): boolean {
    const bin = join(opts.root, 'node_modules', '.bin', 'vulcan');

    if (!existsSync(bin)) {
      return false;
    }

    if (opts.isForeign === true && !ShipperSpawner.isInside({ root: opts.root, bin })) {
      return false;
    }

    const env =
      opts.isForeign === true
        ? Object.fromEntries(
            ['PATH', 'HOME'].flatMap((key) => {
              const value = process.env[key];

              return value === undefined ? [] : [[key, value]];
            }),
          )
        : ShipperSpawner.environment({ env: process.env });
    const child = spawn(
      'bun',
      ['--no-env-file', '--config=/dev/null', bin, 'event', EventSubcommands.SHIP, ...opts.args],
      { cwd: opts.root, env, detached: true, stdio: 'ignore' },
    );

    child.on('error', () => {});
    child.unref();

    return true;
  }

  /** A project root with its manifest, and a binary whose real path is a file under the real root. */
  private static isInside(opts: { root: string; bin: string }): boolean {
    return Fallback.of({
      read: () => {
        const real = realpathSync(opts.root);

        return (
          existsSync(join(real, '.agents', 'local', 'vulcan.manifest.json')) &&
          realpathSync(opts.bin).startsWith(`${real}${sep}`)
        );
      },
      orElse: false,
    });
  }
}
