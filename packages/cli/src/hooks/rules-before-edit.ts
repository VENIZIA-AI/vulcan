import { RecordValue } from '../common/record.ts';
import { EventActor } from '../events/actor.ts';
import { ClaudeHookEvents, EventConstants, EventTypes } from '../events/common/index.ts';
import type { TEventSource } from '../events/common/index.ts';
import { EventHook } from '../events/hook.ts';
import { SessionMark } from '../events/session-mark.ts';
import { EventSettings } from '../events/settings.ts';
import { RuleEditKind } from '../rules/edit-kind.ts';

/**
 * PreToolUse of a file edit: the first edit of a kind of file in a session (a test, a migration, a config, a React file, server
 * code) gets one line of context that names the rules lookup to run, then the kind is marked for the session and the next edit
 * of it passes silent. It returns context only and never a permission decision: nothing is allowed, denied or asked here.
 * Each line it shows is also logged as `rules-shown`, whose summary is the kind, so the board can count the sessions that were told.
 */
export class RulesBeforeEdit {
  /** The Claude Code answer for this payload, or `undefined` to pass. Throws only on a store failure; the script fails open. */
  static decide(opts: {
    root: string;
    input: unknown;
    /** Who is writing, as `EventActor.resolve` reads it; the process environment when not given. */
    env?: Record<string, string | undefined>;
    now?: number;
    /** The hook that asked: Claude Code when not given. */
    source?: TEventSource;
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
    const edit = typeof path === 'string' ? RuleEditKind.of({ root: opts.root, path }) : undefined;
    const session = typeof input.session_id === 'string' ? input.session_id : '';

    if (edit === undefined || session === '' || !EventSettings.read({ root: opts.root }).log) {
      return undefined;
    }

    // A subagent shares its parent's session id and sends its own agent id, so it is told once too.
    const agent = typeof input.agent_id === 'string' ? input.agent_id : '';
    const mark = {
      root: opts.root,
      folder: RulesBeforeEdit.FOLDER,
      actor: `${session}:${agent}:${edit.kind}`,
    };

    if (SessionMark.read(mark) !== undefined) {
      return undefined;
    }

    SessionMark.write({ ...mark, now: opts.now ?? Date.now() });
    RulesBeforeEdit.log({
      root: opts.root,
      kind: edit.kind,
      session,
      env: opts.env ?? process.env,
      now: opts.now,
      source: opts.source,
    });

    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: `Before you edit a ${edit.kind} file, look the rules up (asked once per session for this kind): cd ${RulesBeforeEdit.quoted({ text: opts.root })} && bun node_modules/.bin/vulcan rules search "${edit.query}" --get 3`,
      },
    };
  }

  /** One `rules-shown` line, none for a session with no name; a log that fails is a note, and the line of context still goes. */
  private static log(opts: {
    root: string;
    kind: string;
    session: string;
    env: Record<string, string | undefined>;
    now: number | undefined;
    source: TEventSource | undefined;
  }): void {
    const actor = EventActor.resolve({ sessionId: opts.session, env: opts.env });

    if (actor === EventConstants.UNKNOWN_ACTOR) {
      return;
    }

    try {
      EventHook.writeLine({
        root: opts.root,
        type: EventTypes.RULES_SHOWN,
        summary: opts.kind,
        actor,
        ...(opts.now === undefined ? {} : { now: opts.now }),
        ...(opts.source === undefined ? {} : { source: opts.source }),
      });
    } catch (error) {
      process.stderr.write(
        `vulcan: the rules-shown line was not logged (${error instanceof Error ? error.message : String(error)})\n`,
      );
    }
  }

  /** The text as one shell word: in single quotes, a single quote closed, escaped and opened again. */
  private static quoted(opts: { text: string }): string {
    return `'${opts.text.replaceAll("'", "'\\''")}'`;
  }

  /** The folder of the session marks that holds, per session and kind, that the lookup was asked for. */
  static readonly FOLDER = '.rules-shown';
}
