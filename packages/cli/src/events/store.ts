import { Database, SQLiteError } from 'bun:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { EventStoreConstants } from './common/index.ts';
import type { IEvent, IEventRead } from './common/index.ts';
import { EventLog } from './log.ts';
import { EventSettings } from './settings.ts';

export interface IEventStoreOptions {
  /** The project root; the database is `<root>/.agents/local/vulz.db`. */
  root: string;
  /** Open an existing file and never migrate it: a missing file or a newer MAJOR throws. */
  readonly?: true;
  /** A hook: the short busy timeout, and no checkpoint inside the connection. */
  hook?: true;
  busyTimeoutMs?: number;
}

/** Where a transcript was read to, written in the same transaction as the usage events it produced. */
export interface IUsageCursor {
  ref: string;
  offset: number;
  message?: string;
}

/** The error of the store; it imports nothing, so a hook that loads the store loads no package. */
export class EventStoreError extends Error {
  static of(opts: { message: string }): EventStoreError {
    return new EventStoreError(opts.message);
  }
}

/**
 * The event log in a SQLite database that several processes write at once (WAL: many readers, one writer at a time). The
 * file must be on a local disk. An event is appended and read back in the shape `EventLog` builds and parses; the project,
 * flow numbers, session marks and the usage cursor live in the same file.
 */
export class EventStore implements Disposable {
  private constructor(private readonly db: Database) {}

  /** The path of the database of a project. */
  static fileOf(opts: { root: string }): string {
    return join(opts.root, '.agents', 'local', EventStoreConstants.FILE);
  }

  /** Whether the project has a database yet. */
  static exists(opts: { root: string }): boolean {
    return existsSync(EventStore.fileOf(opts));
  }

  /** The flow key of the project; throws, naming what to run, when it has none. */
  static keyOf(opts: { root: string }): string {
    const key = EventSettings.keyOf({ root: opts.root });

    if (key === undefined) {
      throw EventStoreError.of({
        message:
          'the project has no flow key: run bun node_modules/.bin/vulcan project sync, or set project.key in the manifest',
      });
    }

    return key;
  }

  /**
   * Commits events that were built elsewhere (the flow commands build them in pure code): sets `project`, opens the
   * database for this one call and closes it. Throws when the project has no key or the commit cannot be made. A hook
   * calls this and never loads the logger, so it loads no console code.
   */
  static commit(opts: { root: string; events: IEvent[]; hook?: true }): IEvent[] {
    const project = EventStore.keyOf({ root: opts.root });
    const events = opts.events.map((event): IEvent => ({ ...event, project }));
    using store = EventStore.open({
      root: opts.root,
      ...(opts.hook === true ? { hook: true } : {}),
    });

    store.append({ project, events });

    return events;
  }

  /**
   * Every event of a project at or after `since`, as `read` gives them; with no database there are none, and none is made.
   * Opens read-only and closes before it returns.
   */
  static readAll(opts: { root: string; since?: number; project?: string }): IEventRead {
    if (!EventStore.exists(opts)) {
      return { events: [], skipped: 0 };
    }

    using store = EventStore.open({ root: opts.root, readonly: true });

    return store.read(opts);
  }

  /**
   * The database, made and brought to this version's schema unless `readonly`; throws for one a newer vulcan wrote, and
   * for a read-only open of a file that is not there.
   */
  static open(opts: IEventStoreOptions): EventStore {
    const file = EventStore.fileOf(opts);

    if (opts.readonly === true && !existsSync(file)) {
      throw EventStoreError.of({ message: `${file} does not exist` });
    }

    if (opts.readonly !== true) {
      mkdirSync(dirname(file), { recursive: true });
    }

    const db = opts.readonly === true ? new Database(file, { readonly: true }) : new Database(file);

    try {
      const timeout =
        opts.busyTimeoutMs ??
        (opts.hook === true
          ? EventStoreConstants.HOOK_BUSY_TIMEOUT_MS
          : EventStoreConstants.BUSY_TIMEOUT_MS);

      db.run(`PRAGMA busy_timeout = ${timeout}`);

      if (opts.readonly !== true) {
        db.run('PRAGMA synchronous = NORMAL');
      }

      // Set by every version: an older vulcan writes to tables a newer one added references to.
      db.run('PRAGMA foreign_keys = ON');

      const version = EventStore.versionOf({ db });

      if (Math.floor(version / EventStoreConstants.MAJOR_STEP) > EventStoreConstants.MAJOR) {
        throw EventStoreError.of({
          message: `${file} was written by a newer vulcan (schema ${version}): upgrade @venizia/vulcan here`,
        });
      }

      if (opts.readonly !== true) {
        if (version < EventStoreConstants.VERSION) {
          EventStore.migrate({ db });
        }

        if (opts.hook === true) {
          // The commit that crosses the threshold would run the checkpoint's fsyncs inside a hook.
          db.run('PRAGMA wal_autocheckpoint = 0');
        }
      }

      return new EventStore(db);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /**
   * Adds the events in one transaction and returns how many were new: an event whose `(project, id)` is already there is
   * left as it is, and one whose time cannot be read is left out. The line carries `project` after `id` and `ts`. With a
   * `cursor` the usage position is saved in the same transaction, so a kill between the two leaves neither.
   */
  append(opts: { project: string; events: IEvent[]; cursor?: IUsageCursor }): number {
    const insert = this.db.prepare(
      'INSERT INTO event (line) VALUES (?) ON CONFLICT (project, id) DO NOTHING',
    );
    const all = this.db.transaction((events: IEvent[]) => {
      const count = events.reduce((total, event) => {
        const time = Date.parse(event.ts);

        if (Number.isNaN(time)) {
          return total;
        }

        // One written form of a time, so that the order of the text is the order of the moments.
        const { id, ts: _ts, ...rest } = event;
        const line = JSON.stringify({
          id,
          ts: new Date(time).toISOString(),
          project: opts.project,
          ...rest,
        });

        return total + insert.run(line).changes;
      }, 0);

      if (opts.cursor !== undefined) {
        this.db
          .prepare(
            'INSERT INTO usage_cursor (ref, offset, message, ts) VALUES (?, ?, ?, ?) ON CONFLICT (ref) DO UPDATE SET offset = excluded.offset, message = excluded.message, ts = excluded.ts',
          )
          .run(
            opts.cursor.ref,
            opts.cursor.offset,
            opts.cursor.message ?? null,
            new Date().toISOString(),
          );
      }

      return count;
    });

    try {
      return all.immediate(opts.events);
    } finally {
      insert.finalize();
    }
  }

  /**
   * Every event at or after `since` (milliseconds), oldest first, events of one moment in the order they were written;
   * with `project` only that project's. A row that is not an event is counted and skipped.
   */
  read(opts: { since?: number; project?: string }): IEventRead {
    const from = opts.since === undefined ? '' : new Date(opts.since).toISOString();
    const rows =
      opts.project === undefined
        ? this.db
            .query<{ line: string }, [string]>(
              'SELECT line FROM event WHERE ts >= ? ORDER BY ts, seq',
            )
            .all(from)
        : this.db
            .query<{ line: string }, [string, string]>(
              'SELECT line FROM event WHERE ts >= ? AND project = ? ORDER BY ts, seq',
            )
            .all(from, opts.project);
    const events = rows.flatMap(({ line }) => EventLog.parse({ line }) ?? []);

    return { events, skipped: rows.length - events.length };
  }

  /**
   * Gives out the next flow number of a project, `VULZ-<key>-<n>`. `seed` is the highest number the project already used
   * (read by the caller before this call, from the files an older vulcan wrote); the counter starts above it and never
   * goes down. The counter, the flow row and the project row are one immediate transaction at `synchronous = FULL`: a
   * power loss with NORMAL could roll the counter back and give a number out twice.
   */
  flowNext(opts: { project: string; seed: number; name?: string }): string {
    const now = new Date().toISOString();

    this.db.run('PRAGMA synchronous = FULL');

    try {
      return this.db
        .transaction(() => {
          this.db
            .prepare(
              'INSERT INTO project (key, name, created) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET name = excluded.name',
            )
            .run(opts.project, opts.name ?? opts.project, now);
          this.db
            .prepare(
              'INSERT INTO flow_counter (project, next) VALUES (?, ?) ON CONFLICT (project) DO UPDATE SET next = max(next, excluded.next)',
            )
            .run(opts.project, Math.max(0, opts.seed) + 1);

          const taken = this.db
            .query<{ number: number }, [string]>(
              'UPDATE flow_counter SET next = next + 1 WHERE project = ? RETURNING next - 1 AS number',
            )
            .get(opts.project);

          if (taken === null) {
            throw EventStoreError.of({ message: `no flow counter for ${opts.project}` });
          }

          const id = `VULZ-${opts.project}-${taken.number}`;

          this.db
            .prepare('INSERT INTO flow (id, project, num, is_temp, created) VALUES (?, ?, ?, 0, ?)')
            .run(id, opts.project, taken.number, now);

          return id;
        })
        .immediate();
    } finally {
      this.db.run('PRAGMA synchronous = NORMAL');
    }
  }

  /** The raw lines of the `flow` and `queue` events before `before` (milliseconds), oldest first: all the board needs from before its window. */
  olderLines(opts: { before: number }): string[] {
    return this.db
      .query<{ line: string }, [string]>(
        "SELECT line FROM event WHERE ts < ? AND type IN ('flow', 'queue') ORDER BY ts, seq",
      )
      .all(new Date(opts.before).toISOString())
      .map((row) => row.line);
  }

  /** Whether the project already has a flow counter row, that is, whether it ever gave out a number here. */
  hasCounter(opts: { project: string }): boolean {
    return (
      this.db
        .query<{ one: number }, [string]>('SELECT 1 AS one FROM flow_counter WHERE project = ?')
        .get(opts.project) !== null
    );
  }

  /** The moment (milliseconds) `actor` last wrote a mark for `folder`, if it did. */
  markRead(opts: { folder: string; actor: string }): number | undefined {
    return (
      this.db
        .query<{ at: number }, [string, string]>(
          'SELECT at_ms AS at FROM session_mark WHERE folder = ? AND actor = ?',
        )
        .get(opts.folder, opts.actor)?.at ?? undefined
    );
  }

  /** Records the mark and drops those older than `keepMs`, in one transaction. */
  markWrite(opts: { folder: string; actor: string; now: number; keepMs: number }): void {
    this.db
      .transaction(() => {
        this.db
          .prepare(
            'INSERT INTO session_mark (folder, actor, at_ms) VALUES (?, ?, ?) ON CONFLICT (folder, actor) DO UPDATE SET at_ms = excluded.at_ms',
          )
          .run(opts.folder, opts.actor, opts.now);
        this.db.prepare('DELETE FROM session_mark WHERE at_ms < ?').run(opts.now - opts.keepMs);
      })
      .immediate();
  }

  /** Where the transcript `ref` was read to; none means it was never read. */
  usageOffset(opts: { ref: string }): { offset: number; message?: string } | undefined {
    const row = this.db
      .query<{ offset: number; message: string | null }, [string]>(
        'SELECT offset, message FROM usage_cursor WHERE ref = ?',
      )
      .get(opts.ref);

    return row === null
      ? undefined
      : { offset: row.offset, ...(row.message === null ? {} : { message: row.message }) };
  }

  close(): void {
    this.db.close();
  }

  [Symbol.dispose](): void {
    this.close();
  }

  private static migrate(opts: { db: Database }): void {
    const { db } = opts;

    // Both are settings of the file, and the first only takes while the file is empty.
    EventStore.whenFree({ run: () => db.run('PRAGMA auto_vacuum = INCREMENTAL') });
    EventStore.whenFree({ run: () => db.run('PRAGMA journal_mode = WAL') });

    // The version is read again under the write lock: another process may have migrated meanwhile.
    db.transaction(() => {
      const from = EventStore.versionOf({ db });

      if (from >= EventStoreConstants.VERSION) {
        return;
      }

      for (const sql of EventStoreConstants.MIGRATIONS.slice(
        from % EventStoreConstants.MAJOR_STEP,
      )) {
        db.run(sql);
      }

      db.run(`PRAGMA user_version = ${EventStoreConstants.VERSION}`);
    }).immediate();
  }

  private static versionOf(opts: { db: Database }): number {
    const found = opts.db
      .query<{ version: number }, []>('SELECT user_version AS version FROM pragma_user_version')
      .get();

    return found?.version ?? 0;
  }

  /** Runs a statement that SQLite refuses at once, without waiting, while another process holds the file. */
  private static whenFree(opts: { run: () => void }): void {
    const until = Date.now() + EventStoreConstants.BUSY_TIMEOUT_MS;

    for (;;) {
      try {
        opts.run();

        return;
      } catch (error) {
        const isBusy =
          error instanceof SQLiteError && error.code?.startsWith('SQLITE_BUSY') === true;

        if (!isBusy || Date.now() >= until) {
          throw error;
        }

        Bun.sleepSync(EventStoreConstants.RETRY_MS);
      }
    }
  }
}
