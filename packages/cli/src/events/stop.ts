import { ProjectLayout } from '../common/constants.ts';
import { RecordValue } from '../common/record.ts';
import { EventConstants, EventTypes, FlowStates } from './common/index.ts';
import type { TIsOver } from './common/index.ts';
import { EventText } from './text.ts';
import { SessionFlow } from './session-flow.ts';
import type { ISessionFlow } from './session-flow.ts';
import { SessionMark } from './session-mark.ts';
import { EventSettings } from './settings.ts';
import { FallbackUtility } from '../common/utilities/fallback.utility.ts';

/**
 * The `Stop` hook's one reminder. It holds the end of a turn once when the session edited a file with a tool and its
 * last edit is more than `EDIT_HOLD_MS` after both the newest `flow` line the session wrote and its last reminder; a
 * session that has written no flow line and has not been reminded is held at its first edit. It never blocks twice in a
 * turn (`stop_hook_active`), never with `events.log` off or for an unknown actor, and any problem is no block. Edits
 * made through shell commands are not seen.
 */
export class BoardStop {
  /** The JSON the hook prints to hold the turn, or `undefined` to let it end. */
  static decide(opts: {
    root: string;
    input: unknown;
    env: Record<string, string | undefined>;
    isOver: TIsOver;
    now?: number;
  }): { decision: 'block'; reason: string } | undefined {
    const { input } = opts;

    if (!RecordValue.isRecord(input) || input.stop_hook_active === true) {
      return undefined;
    }

    const found = SessionFlow.of(opts);

    if (found === undefined) {
      return undefined;
    }

    // The marks are the session's own; only a hook with no session id goes by the name.
    const actor = found.session === undefined || found.session === '' ? found.actor : found.session;
    const dir = EventSettings.dirOf({ root: opts.root });
    const now = opts.now ?? Date.now();
    const edit = SessionMark.read({ dir, folder: EventConstants.OWN_EDIT_DIR, actor });
    const reminded = SessionMark.read({ dir, folder: EventConstants.REMINDER_DIR, actor });
    const since = Math.max(BoardStop.writtenAt({ found }), reminded ?? 0);

    // An edit older than the days the hook reads is not judged: the flow lines written after it may be out of view.
    const isOld =
      edit !== undefined && now - edit > EventConstants.MIRROR_DAYS * EventConstants.DAY_MS;

    if (edit === undefined || isOld || edit - since <= EventConstants.EDIT_HOLD_MS) {
      return undefined;
    }

    // A reminder that cannot be remembered would repeat every turn: no reminder.
    const isRemembered = FallbackUtility.of({
      read: () => {
        SessionMark.write({ dir, folder: EventConstants.REMINDER_DIR, actor, now });
        SessionMark.prune({ dir, folder: EventConstants.REMINDER_DIR, now });
        SessionMark.prune({ dir, folder: EventConstants.OWN_EDIT_DIR, now });

        return true;
      },
      otherwise: false,
    });

    return isRemembered ? { decision: 'block', reason: BoardStop.reasonOf({ found }) } : undefined;
  }

  /** When this session last wrote a `flow` line in the days the hook reads; 0 when it wrote none. */
  private static writtenAt(opts: { found: ISessionFlow }): number {
    const { session, known } = opts.found;
    const own = known.findLast(
      (event) =>
        event.type === EventTypes.FLOW && session !== undefined && event.session === session,
    );

    return own === undefined ? 0 : Date.parse(own.ts);
  }

  private static reasonOf(opts: { found: ISessionFlow }): string {
    const { flow, own } = opts.found;
    const command = `${ProjectLayout.VULCAN_COMMAND} flow`;
    const quoted = (id: string): string => EventText.shellQuote({ text: id });

    if (flow !== undefined) {
      return `The board has not heard from this work on ${flow.id}: say where it is, for example ${command} set ${quoted(flow.id)} ${FlowStates.DOING} --next '<what is done, what comes next>' (states: ${FlowStates.values().join(', ')})`;
    }

    const ended =
      own === undefined
        ? ''
        : `, or if work on ${own} goes on: ${command} set ${quoted(own)} ${FlowStates.DOING}`;

    return `This session edited files and no open flow was found for it. If this work already has one (named by the branch, older than ${EventConstants.MIRROR_DAYS} days, or made by another session): ${command} set <its id> ${FlowStates.DOING}${ended}; only if it has none: ${command} add --title '<what this work is>'`;
  }
}
