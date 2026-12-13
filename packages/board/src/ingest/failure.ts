import { LoggerFactory } from '@venizia/ignis-helpers';
import { TextValue } from '@venizia/vulcan/board';
import { IngestStatuses } from './constants.ts';

const logger = LoggerFactory.getLogger(['ingest']);

/** What every listener says when its own work throws. */
export class IngestFailure {
  /** 503 while another process holds the database; else 500, with the message in the server's log. */
  static statusOf(opts: { error: unknown; what: string }): number {
    const { error } = opts;

    if (error instanceof Error && 'code' in error && String(error.code).startsWith('SQLITE_BUSY')) {
      return IngestStatuses.BUSY;
    }

    // The message only: a line of a project never reaches the server's log.
    logger.error(`${opts.what} failed: ${TextValue.messageOf({ error })}`);

    return IngestStatuses.FAILED;
  }
}
