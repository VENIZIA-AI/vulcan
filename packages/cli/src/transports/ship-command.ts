import type { Database } from 'bun:sqlite';
import { randomBytes } from 'node:crypto';
import { ExitCodes } from '../common/index.ts';
import { EventFlags } from '../events/common/index.ts';
import type { ICommandContext } from '../common/index.ts';
import { EventSettings } from '../events/settings.ts';
import { EventStore } from '../events/store.ts';
import { StoreOrigin } from '../events/store-origin.ts';
import { ActiveTransports } from './active.ts';
import { TransportTypes } from './constants.ts';
import { ShipperLock } from './lock.ts';
import { ParentSender } from './parent-sender.ts';
import { Shipper } from './shipper.ts';
import { ShipperSpawner } from './spawner.ts';
import type { IShipSender } from './types.ts';

const USAGE =
  'usage: vulcan event ship <name> [--resume | --forget | --backfill <since>], or vulcan event ship --wake';

/** `vulcan event ship`: run the shipper of one transport name, or the commands that act on it under its lock. */
export class ShipCommand {
  static async run(opts: ICommandContext): Promise<number> {
    const root = EventSettings.rootOf({ cwd: opts.cwd });
    const parsed = ShipCommand.parse({ args: opts.args });

    if (parsed === undefined) {
      return ShipCommand.fail({ text: USAGE });
    }

    if (parsed.wake) {
      return ShipCommand.wake({ root });
    }

    const set = ActiveTransports.read({ root });
    const name = parsed.name ?? '';
    const known = set.names.includes(name) || ShipCommand.hasCursor({ root, name });

    if (!known) {
      return ShipCommand.fail({
        text: `unknown transport "${name}"; the names are: ${set.names.join(', ') || '(none listed)'}`,
      });
    }

    if (parsed.forget) {
      return ShipCommand.forget({
        root,
        name,
        isActive: set.active.some((one) => {
          return one.name === name;
        }),
      });
    }

    if (parsed.resume) {
      return ShipCommand.resume({ root, name });
    }

    if (parsed.since !== undefined) {
      return ShipCommand.backfill({ root, name, sinceMs: parsed.since });
    }

    const entry = set.active.find((one) => {
      return one.name === name;
    });

    if (entry === undefined) {
      process.stdout.write(`transport ${name} is not active on this machine: nothing to ship\n`);

      return ExitCodes.OK;
    }

    if (entry.type === TransportTypes.PARENT) {
      return Shipper.run({
        root,
        name,
        sender: ShipCommand.senderOf({ root, path: entry.destination }),
      });
    }

    // Loaded here only: the config loader it needs must stay out of every other `vulcan event` command.
    const { TransportSenders } = await import('./senders.ts');

    using store = EventStore.open({ root });

    const built = await TransportSenders.build({
      root,
      db: store.database(),
      name,
      origin: StoreOrigin.of({ db: store.database() }),
    });

    // The allocating entry's shipper is the one process that gives temporary flow ids their numbers.
    const key = EventSettings.keyOf({ root });

    if (built.entry?.isAllocator !== true || key === undefined) {
      const { AllocatorGate } = await import('./allocator-gate.ts');
      const isHeld = await AllocatorGate.of({ root, key, name });
      const code = await Shipper.run({
        root,
        name,
        ...built,
        ...(isHeld === undefined ? {} : { isHeld }),
      });

      return code;
    }

    const { FlowAllocator } = await import('./allocator.ts');
    const code = await Shipper.run({
      root,
      name,
      ...built,
      beforeSend: () => {
        return FlowAllocator.enroll({ root, key, entry: built.entry });
      },
      afterSent: () => {
        return FlowAllocator.resolve({ root, key, entry: built.entry });
      },
    });

    return code;
  }

  private static parse(opts: {
    args: string[];
  }):
    | { name?: string; wake: boolean; resume: boolean; forget: boolean; since?: number }
    | undefined {
    const words: string[] = [];
    const flags = new Set<string>();
    let since: number | undefined;

    for (let at = 0; at < opts.args.length; at += 1) {
      const arg = opts.args[at] ?? '';

      if (arg === EventFlags.BACKFILL) {
        since = ShipCommand.timeOf({ text: opts.args[at + 1] ?? '' });
        at += 1;
        flags.add(arg);
      } else if (arg.startsWith('--')) {
        flags.add(arg);
      } else {
        words.push(arg);
      }
    }

    const modes = [
      EventFlags.WAKE,
      EventFlags.RESUME,
      EventFlags.FORGET,
      EventFlags.BACKFILL,
    ].filter((flag) => {
      return flags.has(flag);
    });
    const unknown = [...flags].some((flag) => {
      return ![EventFlags.WAKE, EventFlags.RESUME, EventFlags.FORGET, EventFlags.BACKFILL].includes(
        flag,
      );
    });

    if (unknown || modes.length > 1 || (since !== undefined && !Number.isFinite(since))) {
      return undefined;
    }

    if (flags.has(EventFlags.BACKFILL) && since === undefined) {
      return undefined;
    }

    if (flags.has(EventFlags.WAKE)) {
      return words.length === 0 ? { wake: true, resume: false, forget: false } : undefined;
    }

    return words.length === 1
      ? {
          name: words[0],
          wake: false,
          resume: flags.has(EventFlags.RESUME),
          forget: flags.has(EventFlags.FORGET),
          ...(since === undefined ? {} : { since }),
        }
      : undefined;
  }

  /** An ISO 8601 date or date-time; `Date.parse` alone would read `1` as the year 2001 and re-send the whole log. */
  private static timeOf(opts: { text: string }): number {
    return /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(
      opts.text,
    )
      ? Date.parse(opts.text)
      : Number.NaN;
  }

  private static fail(opts: { text: string; code?: number }): number {
    process.stderr.write(`event ship: ${opts.text}\n`);

    return opts.code ?? ExitCodes.USAGE;
  }

  private static hasCursor(opts: { root: string; name: string }): boolean {
    // A lookup never makes the database: `event ship nope` in a project with none says "unknown" and leaves no file.
    using store = EventStore.openRead({ root: opts.root });

    if (store === undefined) {
      return false;
    }

    return (
      store.database().query('SELECT 1 FROM ship_cursor WHERE transport = ?').get(opts.name) !==
      null
    );
  }

  private static senderOf(opts: { root: string; path: string }): IShipSender {
    using store = EventStore.open({ root: opts.root });

    return new ParentSender({
      root: opts.root,
      path: opts.path,
      origin: StoreOrigin.of({ db: store.database() }),
    });
  }

  /**
   * The wake of a parent: the cursors of its active names are made from the relay floor, the floor is deleted, and every name that
   * has rows to send gets its shipper (every due name at once, each its own process). Nothing here sends.
   */
  private static wake(opts: { root: string }): number {
    const set = ActiveTransports.read({ root: opts.root });
    const project = EventSettings.keyOf({ root: opts.root });

    using store = EventStore.open({ root: opts.root });

    // The bind in the write makes the cursors of the active names from the floor and drops it.
    if (project !== undefined) {
      store.append({ project, events: [], transports: set });
    }

    const dueNames = ShipperSpawner.due({
      root: opts.root,
      db: store.database(),
      set,
      now: Date.now(),
    });

    for (const name of dueNames) {
      ShipperSpawner.start({ root: opts.root, args: [name] });
    }

    return ExitCodes.OK;
  }

  /** Runs `run` while holding the lock of `name`; `undefined` when a live shipper holds it. */
  private static underLock<T>(opts: {
    root: string;
    name: string;
    run: (db: Database) => T;
  }): T | undefined {
    using store = EventStore.open({ root: opts.root });

    const db = store.database();
    const owner = randomBytes(8).toString('hex');

    if (!ShipperLock.take({ db, name: opts.name, owner, now: Date.now() })) {
      return undefined;
    }

    try {
      return opts.run(db);
    } finally {
      ShipperLock.drop({ db, name: opts.name, owner });
    }
  }

  private static resume(opts: { root: string; name: string }): number {
    const done = ShipCommand.underLock({
      root: opts.root,
      name: opts.name,
      run: (db) => {
        db.prepare(
          'UPDATE ship_cursor SET halted_fingerprint = NULL, tries = 0, next_try_ms = NULL, updated_ms = ? WHERE transport = ?',
        ).run(Date.now(), opts.name);
        // The trouble notice and the halt notices, so a trouble that is still there is said again.
        db.prepare(
          "DELETE FROM meta WHERE key IN (?, ?) OR (key LIKE 'halt-%' AND key LIKE ?)",
        ).run(`notice:${opts.name}`, `refused:${opts.name}`, `%:${opts.name}`);

        return true;
      },
    });

    if (done === undefined) {
      return ShipCommand.fail({
        text: `a shipper is running for ${opts.name}: it keeps going by itself; stop it first to clear a halt`,
        code: ExitCodes.FAILURE,
      });
    }

    ShipperSpawner.start({ root: opts.root, args: [opts.name] });

    return ExitCodes.OK;
  }

  private static backfill(opts: { root: string; name: string; sinceMs: number }): number {
    const done = ShipCommand.underLock({
      root: opts.root,
      name: opts.name,
      run: (db) => {
        Shipper.rewind({ db, name: opts.name, sinceMs: opts.sinceMs });

        return true;
      },
    });

    if (done === undefined) {
      // A live shipper applies the request before its next batch.
      using store = EventStore.open({ root: opts.root });

      store
        .database()
        .prepare(
          'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        )
        .run(`backfill_request:${opts.name}`, String(opts.sinceMs));

      return ExitCodes.OK;
    }

    ShipperSpawner.start({ root: opts.root, args: [opts.name] });

    return ExitCodes.OK;
  }

  private static forget(opts: { root: string; name: string; isActive: boolean }): number {
    if (opts.isActive) {
      return ShipCommand.fail({
        text: `${opts.name} is active: turn it off in the profile first`,
      });
    }

    const done = ShipCommand.underLock({
      root: opts.root,
      name: opts.name,
      run: (db) => {
        return db
          .transaction(() => {
            for (const table of ['ship_cursor', 'ship_dead', 'shipper_lock']) {
              db.prepare(`DELETE FROM ${table} WHERE transport = ?`).run(opts.name);
            }

            db.prepare('DELETE FROM meta WHERE key = ?').run(`refused:${opts.name}`);

            return true;
          })
          .immediate();
      },
    });

    return done === undefined
      ? ShipCommand.fail({
          text: `a shipper is running for ${opts.name}`,
          code: ExitCodes.FAILURE,
        })
      : ExitCodes.OK;
  }
}
