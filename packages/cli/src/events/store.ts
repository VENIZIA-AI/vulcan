import { Database, SQLiteError } from 'bun:sqlite';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { EventStoreConstants } from './common/index.ts';
import type { IEvent, IEventRead, TAliasOutcome } from './common/index.ts';
import { AliasStore } from './alias-store.ts';
import { EventLog } from './log.ts';
import { EventStoreError } from './store-error.ts';
import { EventSettings } from './settings.ts';
import { TransportCursors } from '../transports/cursors.ts';
import type { ITransportSet } from '../transports/active.ts';

export interface IEventStoreOptions {
  /** The project root; the database is `<root>/.agents/local/vulz.db`. */
  root: string;
  /** Open an existing file and never migrate it: a missing file or a newer MAJOR throws. */
  readonly?: true;
  /** A hook: the short busy timeout, and no checkpoint inside the connection. */
  hook?: true;
}

/** A row as retention sees it. */
export interface IRetentionRow {
  seq: number;
  bytes: number;
  ts: string;
  type: string;
  flowId: string | null;
  state: string | null;
}

/** Where a transcript was read to, written in the same transaction as the usage events it produced. */
export interface IUsageCursor {
  ref: string;
  offset: number;
  message?: string;
}

/** The one connection a hook process keeps: the file it was opened on (and its inode, so a file made anew is seen), and the store. */
interface ISharedStore {
  file: string;
  inode: number;
  store: EventStore;
}

/**
 * The event log in a SQLite database that several processes write at once (WAL: many readers, one writer at a time). The
 * file must be on a local disk. An event is appended and read back in the shape `EventLog` builds and parses; the project,
 * flow numbers, session marks and the usage cursor live in the same file.
 */
export class EventStore implements Disposable {
  private static shared: ISharedStore | undefined;

  private isShared = false;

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
   * Every event of a project at or after `since`, as `read` gives them; with no database there are none, and none is made.
   * Opens read-only and closes before it returns.
   */
  static readAll(opts: { root: string; since?: number; project?: string }): IEventRead {
    using store = EventStore.openRead(opts);

    return store === undefined ? { events: [], skipped: 0 } : store.read(opts);
  }

  /**
   * A read-only handle, or `undefined` when there is nothing to read yet: no file, or one that has no tables yet. A reader
   * never makes the file. A file of an older schema is first brought up as a write would, and read as it is when it cannot be.
   */
  static openRead(opts: { root: string }): EventStore | undefined {
    if (!EventStore.exists(opts)) {
      return undefined;
    }

    const store = EventStore.open({ root: opts.root, readonly: true });

    const version = store.version();

    if (version === 0) {
      store.close();

      return undefined;
    }

    if (version < EventStoreConstants.VERSION) {
      // Read-only or locked: the older tables are still all there, migrations only add.
      Fallback.of({ read: () => EventStore.open({ root: opts.root }).close(), orElse: undefined });
    }

    return store;
  }

  /**
   * The one read-write connection of a hook process: opened on first use, kept for the rest of the process, and not closed
   * by `close`. Each close of the last connection of a database restarts its log and costs a disk sync of a few
   * milliseconds, inside the write lock; a hook that opened and closed for every read and write would pay it again and again.
   */
  static hooked(opts: { root: string }): EventStore {
    const file = EventStore.fileOf(opts);
    const held = EventStore.shared;
    const inode = statSync(file, { throwIfNoEntry: false })?.ino;

    if (held !== undefined && held.file === file && held.inode === inode) {
      return held.store;
    }

    held?.store.dispose();

    const store = EventStore.open({ root: opts.root, hook: true });

    store.isShared = true;
    EventStore.shared = { file, inode: statSync(file).ino, store };

    return store;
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
        opts.hook === true
          ? EventStoreConstants.HOOK_BUSY_TIMEOUT_MS
          : EventStoreConstants.BUSY_TIMEOUT_MS;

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
          isNewer: true,
        });
      }

      if (opts.readonly !== true) {
        if (version < EventStoreConstants.VERSION) {
          EventStore.migrate({ db, timeout });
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
  append(opts: {
    project: string;
    events: IEvent[];
    cursor?: IUsageCursor;
    transports?: ITransportSet;
  }): number {
    // Everything that does not need the database is done before the write lock is taken.
    const lines = EventLog.lineOf({ project: opts.project, events: opts.events });
    const insert = this.db.prepare(
      'INSERT INTO event (line) VALUES (?) ON CONFLICT (project, id) DO NOTHING',
    );
    const save =
      opts.cursor === undefined
        ? undefined
        : this.db.prepare(
            'INSERT INTO usage_cursor (ref, offset, message, ts) VALUES (?, ?, ?, ?) ON CONFLICT (ref) DO UPDATE SET offset = excluded.offset, message = excluded.message, ts = excluded.ts',
          );
    const { cursor } = opts;
    const stamp = new Date().toISOString();
    const { transports } = opts;
    const all = this.db.transaction(() => {
      // The cursor of every active transport exists before the event that it must carry.
      const notes =
        transports === undefined || !transports.isReadable
          ? []
          : EventLog.lineOf({
              project: opts.project,
              events: TransportCursors.bind({
                db: this.db,
                set: transports,
                source: opts.events[0]?.source ?? EventStoreConstants.TRANSPORT_ACTOR,
                now: Date.now(),
              }),
            });
      const count = lines.reduce((total, line) => total + insert.run(line).changes, 0);

      for (const line of notes) {
        insert.run(line);
      }

      save?.run(cursor?.ref ?? '', cursor?.offset ?? 0, cursor?.message ?? null, stamp);

      return count;
    });

    try {
      return all.immediate();
    } catch (error) {
      throw EventStoreError.of({
        message: error instanceof Error ? error.message : String(error),
        cause: error,
      });
    } finally {
      insert.finalize();
      save?.finalize();
    }
  }

  /**
   * Every event at or after `since` (milliseconds), oldest first, events of one moment by id;
   * with `project` only that project's. A row that is not an event is counted and skipped.
   */
  read(opts: { since?: number; project?: string }): IEventRead {
    const from = opts.since === undefined ? '' : new Date(opts.since).toISOString();
    const rows =
      opts.project === undefined
        ? this.db
            .query<{ line: string }, [string]>(
              'SELECT line FROM event WHERE ts >= ? ORDER BY ts, id',
            )
            .all(from)
        : this.db
            .query<{ line: string }, [string, string]>(
              'SELECT line FROM event WHERE ts >= ? AND project = ? ORDER BY ts, id',
            )
            .all(from, opts.project);
    const events = rows.flatMap(({ line }) => EventLog.parse({ line }) ?? []);

    return {
      events: AliasStore.inWindow({ db: this.db, events, from, project: opts.project }),
      skipped: rows.length - events.length,
    };
  }

  /**
   * Gives out the next flow number of a project, `VULZ-<key>-<n>`. `seed` is the highest number the project already used
   * (read by the caller before this call, from the files an older vulcan wrote); the counter starts above it and never
   * goes down. The counter, the flow row and the project row are one immediate transaction at `synchronous = FULL`: a
   * power loss with NORMAL could roll the counter back and give a number out twice.
   */
  flowNext(opts: { project: string; seed: number; name?: string }): string {
    const now = new Date().toISOString();
    const project = this.db.prepare(
      'INSERT INTO project (key, name, created) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET name = excluded.name',
    );
    const counter = this.db.prepare(
      `${EventStoreConstants.COUNTER_SEED} DO UPDATE SET next = max(next, excluded.next)`,
    );
    const take = this.db.query<{ number: number }, [string]>(
      'UPDATE flow_counter SET next = next + 1 WHERE project = ? RETURNING next - 1 AS number',
    );
    const row = this.db.prepare(
      'INSERT INTO flow (id, project, num, is_temp, created) VALUES (?, ?, ?, 0, ?)',
    );

    this.db.run('PRAGMA synchronous = FULL');

    try {
      return this.db
        .transaction(() => {
          project.run(opts.project, opts.name ?? opts.project, now);
          counter.run(opts.project, Math.max(0, opts.seed) + 1);

          const taken = take.get(opts.project);

          if (taken === null) {
            throw EventStoreError.of({ message: `no flow counter for ${opts.project}` });
          }

          const id = `VULZ-${opts.project}-${taken.number}`;

          row.run(id, opts.project, taken.number, now);
          this.db.run(EventStoreConstants.FORGET_REGISTRATION);

          return id;
        })
        .immediate();
    } finally {
      this.db.run('PRAGMA synchronous = NORMAL');
      project.finalize();
      counter.finalize();
      take.finalize();
      row.finalize();
    }
  }

  /** A flow with no number yet: see `AliasStore.temp`. */
  flowTemp(opts: { project: string; id?: string }): string {
    return AliasStore.temp({ db: this.db, ...opts });
  }

  /** Gives the flow `from` the numbered id `to`: see `AliasStore.alias`. */
  flowAlias(opts: {
    project: string;
    from: string;
    to: string;
    server?: string;
    transports?: ITransportSet;
  }): TAliasOutcome {
    const { transports, ...pair } = opts;
    const append = (event: IEvent): number =>
      this.append({ project: pair.project, events: [event], transports });

    return AliasStore.alias({ db: this.db, ...pair, append });
  }

  /** The raw lines of the `flow` and `queue` events before `before` (milliseconds), oldest first: all the board needs from before its window. */
  olderLines(opts: { before: number }): string[] {
    const lines = this.db
      .query<{ line: string }, [string]>(
        "SELECT line FROM event WHERE ts < ? AND type IN ('flow', 'queue') ORDER BY ts, id",
      )
      .all(new Date(opts.before).toISOString())
      .map((row) => row.line);

    return AliasStore.rewritten({ db: this.db, lines });
  }

  /** The size of what the file holds, not of the file: pages in use times the page size. The log file of a database never shrinks, so this is the number retention goes by. */
  liveBytes(): number {
    const pages = this.db
      .query<{ used: number; size: number }, []>(
        'SELECT (SELECT page_count FROM pragma_page_count) - (SELECT freelist_count FROM pragma_freelist_count) AS used, (SELECT page_size FROM pragma_page_size) AS size',
      )
      .get();

    return (pages?.used ?? 0) * (pages?.size ?? 0);
  }

  /** What retention needs to choose rows: the position, the payload bytes, the time, the type, the flow and, of a `flow` row, the state it states. */
  retentionRows(): IRetentionRow[] {
    return this.db
      .query<IRetentionRow, []>(
        "SELECT seq, length(CAST(line AS BLOB)) AS bytes, ts, type, flow_id AS flowId, json_extract(line, '$.said.state') AS state FROM event ORDER BY seq",
      )
      .all();
  }

  /** Deletes the rows with these positions in one transaction, with whatever `within` writes in it; returns how many went. */
  deleteRows(opts: { seqs: number[]; within?: () => void }): number {
    const remove = this.db.prepare('DELETE FROM event WHERE seq = ?');

    try {
      return this.db
        .transaction(() => {
          const count = opts.seqs.reduce((total, seq) => total + remove.run(seq).changes, 0);

          opts.within?.();

          return count;
        })
        .immediate();
    } finally {
      remove.finalize();
    }
  }

  /** The connection, for the cursor statements of `TransportCursors`, which retention runs against the same file. */
  database(): Database {
    return this.db;
  }

  /** A value of the `meta` table. */
  metaRead(opts: { key: string }): string | undefined {
    return (
      this.db
        .query<{ value: string }, [string]>('SELECT value FROM meta WHERE key = ?')
        .get(opts.key)?.value ?? undefined
    );
  }

  /** Sets a value of the `meta` table, or removes the key when `value` is `undefined`. */
  metaWrite(opts: { key: string; value: string | undefined }): void {
    if (opts.value === undefined) {
      this.db.run('DELETE FROM meta WHERE key = ?', [opts.key]);

      return;
    }

    this.db.run(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      [opts.key, opts.value],
    );
  }

  /** Gives the pages of deleted rows back to the disk and writes the log into the file, as far as no reader holds it. */
  shrink(): void {
    this.db.run('PRAGMA incremental_vacuum(500)');
    this.db.run('PRAGMA wal_checkpoint(PASSIVE)');
  }

  /** Whether the file passes SQLite's own check; `undefined` when it does, else what it found. */
  problem(): string | undefined {
    const first = this.db.query<[string], []>('PRAGMA quick_check').values()[0]?.[0];

    return first === 'ok' ? undefined : String(first ?? 'no answer');
  }

  /**
   * Makes the flow counter of `project` when it has none, so the next flow is `seed + 1`; a counter that exists is left as it
   * is. Returns whether it made one.
   */
  seedCounter(opts: { project: string; seed: number }): boolean {
    const now = new Date().toISOString();
    const project = this.db.prepare(
      'INSERT INTO project (key, name, created) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING',
    );
    const counter = this.db.prepare(`${EventStoreConstants.COUNTER_SEED} DO NOTHING`);

    return this.db
      .transaction(() => {
        project.run(opts.project, opts.project, now);

        return counter.run(opts.project, Math.max(0, opts.seed) + 1).changes > 0;
      })
      .immediate();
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

  /** Records the mark; with `keepMs` it also drops the marks older than that, in the same transaction. */
  markWrite(opts: { folder: string; actor: string; now: number; keepMs?: number }): void {
    const write = this.db.prepare(
      'INSERT INTO session_mark (folder, actor, at_ms) VALUES (?, ?, ?) ON CONFLICT (folder, actor) DO UPDATE SET at_ms = excluded.at_ms',
    );
    const prune =
      opts.keepMs === undefined
        ? undefined
        : this.db.prepare('DELETE FROM session_mark WHERE at_ms < ?');

    try {
      this.db
        .transaction(() => {
          write.run(opts.folder, opts.actor, opts.now);
          prune?.run(opts.now - (opts.keepMs ?? 0));
        })
        .immediate();
    } finally {
      write.finalize();
      prune?.finalize();
    }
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

  /** The schema version of the file: 0 for one no writer has migrated yet. */
  version(): number {
    return EventStore.versionOf({ db: this.db });
  }

  /** Closes the connection, unless it is the one a hook process keeps (`hooked`). */
  close(): void {
    if (!this.isShared) {
      this.db.close();
    }
  }

  private dispose(): void {
    this.db.close();
  }

  [Symbol.dispose](): void {
    this.close();
  }

  private static migrate(opts: { db: Database; timeout: number }): void {
    const { db, timeout } = opts;

    // Both are settings of the file, and the first only takes while the file is empty.
    EventStore.whenFree({ run: () => db.run('PRAGMA auto_vacuum = INCREMENTAL'), timeout });
    EventStore.whenFree({ run: () => db.run('PRAGMA journal_mode = WAL'), timeout });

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
  private static whenFree(opts: { run: () => void; timeout: number }): void {
    const until = Date.now() + opts.timeout;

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
