import { ClaudeHookEvents, EventConstants } from '../events/common/index.ts';
import { EventActor } from '../events/actor.ts';
import { RecordValue } from '../common/record.ts';
import { SessionMark } from '../events/session-mark.ts';
import { RuleEditKind } from '../rules/edit-kind.ts';

/**
 * PreToolUse of a file edit: the first edit of a kind of file in a session (a test, a migration, a config, a React file, server
 * code) gets one line of context that names the rules lookup to run, then the kind is marked for the session and the next edit
 * of it passes silent. It returns context only and never a permission decision: nothing is allowed, denied or asked here.
 */
export class RulesBeforeEdit {
  /** The Claude Code answer for this payload, or `undefined` to pass. Throws only on a store failure; the script fails open. */
  static decide(opts: {
    root: string;
    input: unknown;
    env: Record<string, string | undefined>;
    now?: number;
  }): Record<string, unknown> | undefined {
    const { input } = opts;

    if (!RecordValue.isRecord(input) || typeof input.tool_name !== 'string') {
      return undefined;
    }

    if (
      !ClaudeHookEvents.EDIT_TOOLS.has(input.tool_name) ||
      !RecordValue.isRecord(input.tool_input)
    ) {
      return undefined;
    }

    const { file_path: filePath, notebook_path: notebookPath } = input.tool_input;
    const path = typeof filePath === 'string' ? filePath : notebookPath;
    const edit = typeof path === 'string' ? RuleEditKind.of({ path }) : undefined;
    const session = typeof input.session_id === 'string' ? input.session_id : '';
    const actor = EventActor.resolve({ sessionId: session, env: opts.env });

    if (edit === undefined || session === '' || actor === EventConstants.UNKNOWN_ACTOR) {
      return undefined;
    }

    const mark = {
      root: opts.root,
      folder: RulesBeforeEdit.FOLDER,
      actor: `${session}:${edit.kind}`,
    };

    if (SessionMark.read(mark) !== undefined) {
      return undefined;
    }

    SessionMark.write({ ...mark, now: opts.now ?? Date.now() });

    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: `Before you edit a ${edit.kind} file, look the rules up (asked once per session for this kind): bun node_modules/.bin/vulcan rules search "${edit.query}" --get 3`,
      },
    };
  }

  /** The folder of the session marks that holds, per session and kind, that the lookup was asked for. */
  static readonly FOLDER = '.rules-shown';
}
