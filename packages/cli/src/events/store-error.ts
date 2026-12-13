/** The error of the store; it imports nothing, so a hook that loads the store loads no package. */
export class EventStoreError extends Error {
  /** The file was written by a newer vulcan: it is healthy, and the fix is to upgrade, not to move it. */
  isNewer = false;

  static of(opts: { message: string; cause?: unknown; isNewer?: boolean }): EventStoreError {
    const error = new EventStoreError(
      opts.message,
      opts.cause === undefined ? undefined : { cause: opts.cause },
    );

    error.isNewer = opts.isNewer === true;

    return error;
  }
}
