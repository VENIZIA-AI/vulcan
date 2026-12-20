import { SQLiteError } from 'bun:sqlite';
import type { Database } from 'bun:sqlite';
import { EventStoreConstants } from './common/index.ts';

/** The schema of `vulz.db`: its version, and bringing a file up to the current one. */
export class StoreSchema {
  static migrate(opts: { db: Database; timeout: number }): void {
    const { db, timeout } = opts;

    // Both are settings of the file, and the first only takes while the file is empty.
    StoreSchema.whenFree({
      run: () => {
        return db.run('PRAGMA auto_vacuum = INCREMENTAL');
      },
      timeout,
    });
    StoreSchema.whenFree({
      run: () => {
        return db.run('PRAGMA journal_mode = WAL');
      },
      timeout,
    });

    // The version is read again under the write lock: another process may have migrated meanwhile.
    db.transaction(() => {
      const from = StoreSchema.versionOf({ db });

      if (from >= EventStoreConstants.VERSION) {
        return;
      }

      const pendingMigrations = EventStoreConstants.MIGRATIONS.slice(
        from % EventStoreConstants.MAJOR_STEP,
      );

      for (const sql of pendingMigrations) {
        db.run(sql);
      }

      db.run(`PRAGMA user_version = ${EventStoreConstants.VERSION}`);
    }).immediate();
  }

  static versionOf(opts: { db: Database }): number {
    const found = opts.db
      .query<{ version: number }, []>('SELECT user_version AS version FROM pragma_user_version')
      .get();

    return found?.version ?? 0;
  }

  /** Runs a statement that SQLite refuses at once, without waiting, while another process holds the file. */
  static whenFree(opts: { run: () => void; timeout: number }): void {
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
