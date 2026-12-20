import type { Database } from 'bun:sqlite';
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { EventStoreConstants } from './common/index.ts';

/**
 * The id of a database copy, which a server knows its flow numbers by. It is kept in a file of its own beside the database, so a
 * database made again keeps it: where the two differ, the file wins.
 */
export class StoreOrigin {
  /** The origin of `db`, the file and the database brought to say the same; writes, so never for a read-only database. */
  static of(opts: { db: Database }): string {
    const { db } = opts;
    const own =
      db.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'origin'").get()?.value ??
      '';
    const held = StoreOrigin.beside({ file: db.filename });

    if (held === undefined) {
      // A folder that takes no file is no reason to fail a command: the database's origin is sent, and the next call tries again.
      Fallback.of({
        read: () => {
          return StoreOrigin.keep({ file: db.filename, origin: own });
        },
        orElse: undefined,
      });

      return own;
    }

    if (held !== own) {
      db.query("UPDATE meta SET value = ? WHERE key = 'origin'").run(held);
    }

    return held;
  }

  /** What the origin file beside the database `file` says; `undefined` when there is none, or it holds no origin. */
  static beside(opts: { file: string }): string | undefined {
    const text = Fallback.of({
      read: () => {
        return readFileSync(StoreOrigin.pathOf(opts), 'utf8').trim();
      },
      orElse: undefined,
    });

    return text !== undefined && EventStoreConstants.ORIGIN.test(text) ? text : undefined;
  }

  /**
   * Renamed into place: a reader sees a whole file, and a link in its place is replaced, not followed. A draft a killed write
   * left is removed first; the one of a writer still at work holds the same origin, so losing its rename changes nothing.
   */
  private static keep(opts: { file: string; origin: string }): void {
    const path = StoreOrigin.pathOf(opts);
    const draft = `${path}.${process.pid}`;

    const siblingNames = readdirSync(dirname(path));

    for (const name of siblingNames) {
      if (EventStoreConstants.ORIGIN_DRAFT.test(name)) {
        rmSync(join(dirname(path), name), { force: true });
      }
    }

    writeFileSync(draft, `${opts.origin}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(draft, path);
  }

  private static pathOf(opts: { file: string }): string {
    return join(dirname(opts.file), EventStoreConstants.ORIGIN_FILE);
  }
}
