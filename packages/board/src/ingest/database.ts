import { mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { getError } from '@venizia/ignis-helpers/core';
import { EventStore } from '@venizia/vulcan/ingest';
import { IngestConstants } from './constants.ts';

/** The database of one server, in the data folder of its config. */
export class IngestDatabase {
  /**
   * Made and migrated; the folder is the owner's alone. A project's `.agents/local` is refused: that project's retention and
   * shippers would act on what was ingested.
   */
  static open(opts: { folder: string }): EventStore {
    mkdirSync(opts.folder, { recursive: true, mode: 0o700 });

    const folder = realpathSync(opts.folder);

    if (basename(folder) === 'local' && basename(dirname(folder)) === '.agents') {
      throw getError({ message: `the data folder cannot be a project's .agents/local: ${folder}` });
    }

    return EventStore.openFile({ file: join(folder, IngestConstants.FILE) });
  }
}
