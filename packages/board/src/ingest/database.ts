import { mkdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { getError } from '@venizia/ignis-helpers/core';
import type { Database } from 'bun:sqlite';
import { EventStore } from '@venizia/vulcan/ingest';
import { IngestConstants } from './constants.ts';

/** The database of one server, in the data folder of its config. */
export class IngestDatabase {
  /**
   * One immediate transaction at `synchronous = FULL`: what a server answers must survive a power loss. The level cannot be set
   * inside a transaction, so this is never nested.
   */
  static durably<TResult>(opts: { db: Database; run: () => TResult }): TResult {
    opts.db.run('PRAGMA synchronous = FULL');

    try {
      return opts.db.transaction(opts.run).immediate();
    } finally {
      opts.db.run('PRAGMA synchronous = NORMAL');
    }
  }

  /**
   * Made and migrated. A folder made here is its owner's alone, and one others can enter or read is refused: the database holds
   * every line of every project. So is a project's `.agents/local` itself, where that project's retention and shippers would act
   * on what was ingested.
   */
  static open(opts: { folder: string }): EventStore {
    mkdirSync(opts.folder, { recursive: true, mode: 0o700 });

    const folder = realpathSync(opts.folder);

    if (basename(folder) === 'local' && basename(dirname(folder)) === '.agents') {
      throw getError({ message: `the data folder cannot be a project's .agents/local: ${folder}` });
    }

    if (process.platform !== 'win32' && (statSync(folder).mode & 0o077) !== 0) {
      throw getError({
        statusCode: 500,
        message: `the data folder is open to other users: run chmod 700 ${folder}`,
      });
    }

    return EventStore.openFile({ file: join(folder, IngestConstants.FILE) });
  }
}
