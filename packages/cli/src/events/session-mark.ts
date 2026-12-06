import { EventConstants } from './common/index.ts';
import { EventStore } from './store.ts';
import { Fallback } from '../common/fallback.ts';

/**
 * A time per session, kept in the `session_mark` table of `vulz.db`, for what the hooks remember without writing a line to
 * the log: when a session was last reminded of a stale flow, and when it last edited a file with a tool.
 */
export class SessionMark {
  /** The time of the actor's mark, or `undefined` when there is none or it cannot be read. */
  static read(opts: { root: string; folder: string; actor: string }): number | undefined {
    return Fallback.of({
      read: () => {
        using store = EventStore.openRead(opts);

        return store?.markRead(opts);
      },
      orElse: undefined,
    });
  }

  /** Writes `now` as the actor's mark and drops the marks nobody touched for `STALE_REMINDER_KEEP_MS`. Throws on failure. */
  static write(opts: { root: string; folder: string; actor: string; now: number }): void {
    EventStore.hooked({ root: opts.root }).markWrite({
      ...opts,
      ...(opts.folder === EventConstants.REMINDER_DIR
        ? { keepMs: EventConstants.STALE_REMINDER_KEEP_MS }
        : {}),
    });
  }
}
