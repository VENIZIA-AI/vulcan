import { RecordValue } from '../common/record.ts';
import type { TRulesLookup } from '../rules/index.ts';
import { EventActor } from './actor.ts';
import {
  ClaudeHookEvents,
  EventConstants,
  EventSources,
  EventTypes,
  GitActivities,
} from './common/index.ts';
import type {
  IEvent,
  IHookEvent,
  TEventSource,
  TEventType,
  TGitActivity,
  TIsOver,
} from './common/index.ts';
import { FlowSteps } from './flow-steps.ts';
import { EventFlow } from './flow.ts';
import { EventLog } from './log.ts';
import { SessionMark } from './session-mark.ts';
import { EventSettings } from './settings.ts';
import { EventStore } from './store.ts';
import { EventText } from './text.ts';
import { VulzLogger } from './vulz-logger.ts';

const text = (opts: { value: unknown }): string => {
  return typeof opts.value === 'string' ? opts.value : '';
};

/** What Claude Code tells a hook, turned into log lines. It reads names and short labels, never bodies. */
export class EventHook {
  /**
   * The event a payload stands for, or `undefined` when the payload is not one to log. Only these fields are
   * read: `source` and `model` of a session start, `agent_type` and `agent_id` of a subagent stop,
   * and `to` and `summary` of a SendMessage call (the label the sender gave it, or a fixed one). A turn that ends,
   * a notification and a tool that is used are not events. `last_assistant_message`, the text of a message,
   * `tool_response`, every command and every other part of a tool's input stay unread.
   */
  static map(opts: {
    input: unknown;
    env?: Record<string, string | undefined>;
  }): IHookEvent | undefined {
    const { input } = opts;

    if (!RecordValue.isRecord(input)) {
      return undefined;
    }

    switch (input.hook_event_name) {
      case ClaudeHookEvents.SESSION_START: {
        const model = text({ value: input.model });

        return {
          type: EventTypes.SESSION_START,
          summary: [text({ value: input.source }), model]
            .filter((word) => {
              return word !== '';
            })
            .join(' '),
          ...(model === '' ? {} : { model }),
        };
      }

      case ClaudeHookEvents.SUBAGENT_START: {
        return {
          type: EventTypes.SUBAGENT_START,
          summary: [text({ value: input.agent_type }), text({ value: input.agent_id })]
            .filter((word) => {
              return word !== '';
            })
            .join(' '),
        };
      }

      case ClaudeHookEvents.SUBAGENT_STOP: {
        return {
          type: EventTypes.SUBAGENT_STOP,
          summary: [text({ value: input.agent_type }), text({ value: input.agent_id })]
            .filter((word) => {
              return word !== '';
            })
            .join(' '),
        };
      }

      case ClaudeHookEvents.POST_TOOL_USE: {
        return EventHook.mapSend({ input, env: opts.env });
      }

      default: {
        return undefined;
      }
    }
  }

  /**
   * Who a message went to, without where. A name stays as it is; an address with a path (`uds:/run/user/1000/cc-socks/3326301.sock`)
   * keeps its scheme and the last part of the path, so no folder of the machine is logged.
   */
  private static recipientOf(opts: { to: string }): string {
    if (!/[\\/]/.test(opts.to)) {
      return opts.to;
    }

    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(opts.to)?.[1];
    const last =
      opts.to
        .split(/[\\/]/)
        .filter((part) => {
          return part !== '';
        })
        .pop() ?? '';

    return scheme === undefined ? last : `${scheme}:${last}`;
  }

  private static mapSend(opts: {
    input: Record<string, unknown>;
    env?: Record<string, string | undefined>;
  }): IHookEvent | undefined {
    const { input } = opts;
    const call = input.tool_input;

    if (input.tool_name !== ClaudeHookEvents.SEND_MESSAGE_TOOL || !RecordValue.isRecord(call)) {
      return undefined;
    }

    // Only a send that failed on its own account is left out; a reply shape this does not know still logs.
    if (RecordValue.isRecord(input.tool_response) && input.tool_response.success === false) {
      return undefined;
    }

    const message = text({ value: call.message });
    const label = EventText.oneLine({
      text: text({ value: call.summary }),
      max: EventConstants.SUMMARY_MAX,
    });
    const recipient = text({ value: call.to });

    return {
      type: EventTypes.MSG_SENT,
      summary: label === '' ? EventConstants.MESSAGE_SENT_LABEL : label,
      ...(recipient === ''
        ? {}
        : { ref: `to:${EventHook.recipientNameOf({ to: recipient, env: opts.env })}` }),
      flowText: message,
    };
  }

  /** The name of the session a socket address reaches, where the registry names it; else `recipientOf`. */
  private static recipientNameOf(opts: {
    to: string;
    env?: Record<string, string | undefined>;
  }): string {
    const name =
      opts.env === undefined
        ? undefined
        : EventActor.nameOfSocket({ address: opts.to, env: opts.env });

    return name ?? EventHook.recipientOf({ to: opts.to });
  }

  /**
   * Whether the tool result says the call failed or was interrupted. Claude Code runs a failed tool through
   * `PostToolUseFailure`, so this is only a second guard for a result that carries a flag or an exit code.
   */
  private static hasFailed(opts: { input: Record<string, unknown> }): boolean {
    const result = opts.input.tool_response;

    if (!RecordValue.isRecord(result)) {
      return false;
    }

    const code = result.exit_code ?? result.exitCode;

    return (
      result.interrupted === true ||
      result.success === false ||
      result.is_error === true ||
      (typeof code === 'number' && code !== 0)
    );
  }

  /**
   * A file edit by a tool of this session: the time goes to the session's file of `OWN_EDIT_DIR`, so the Stop hook counts
   * only the edits of this session in a working tree that other sessions share. No path and no content is read, and no line
   * is logged. A subagent's edit marks its parent session, whose work it is. An unknown actor and a failed call mark nothing.
   */
  private static markEdit(opts: {
    root: string;
    input: Record<string, unknown>;
    env: Record<string, string | undefined>;
    now?: number;
  }): void {
    const actor = EventActor.resolve({
      sessionId: text({ value: opts.input.session_id }),
      env: opts.env,
    });

    if (actor === EventConstants.UNKNOWN_ACTOR || EventHook.hasFailed({ input: opts.input })) {
      return;
    }

    // Kept per session, not per name: two sessions may share a name.
    const session = text({ value: opts.input.session_id });

    SessionMark.write({
      root: opts.root,
      folder: EventConstants.OWN_EDIT_DIR,
      actor: session === '' ? actor : session,
      now: opts.now ?? Date.now(),
    });
  }

  /**
   * A shell call that committed, opened a pull request or merged one: a line for it: the fixed label of a pull request, and for a commit the
   * first line of its message (the fixed label when git cannot say; a commit's ref is the sha `HEAD` points to after it), on the flow of the branch, else the one this session last opened or updated (none when neither is found). The command itself is never
   * read here; the script gives only its class, and every other shell call writes nothing. A commit's body and trailers are never read.
   */
  private static logActivity(opts: {
    root: string;
    input: Record<string, unknown>;
    env: Record<string, string | undefined>;
    now?: number;
    activity?: TGitActivity;
    isHeadMoved?: boolean;
    isOver?: TIsOver;
    refuses?: TIsOver;
    source?: TEventSource;
  }): IEvent | undefined {
    const labels: Record<TGitActivity, { type: TEventType; summary: string }> = {
      [GitActivities.COMMIT]: { type: EventTypes.COMMIT, summary: EventConstants.COMMIT_LABEL },
      [GitActivities.PR_OPEN]: { type: EventTypes.PR, summary: EventConstants.PR_OPEN_LABEL },
      [GitActivities.PR_MERGE]: { type: EventTypes.PR, summary: EventConstants.PR_MERGE_LABEL },
    };
    const label = opts.activity === undefined ? undefined : labels[opts.activity];

    // A call that failed or was interrupted did not commit, open or merge anything.
    if (
      label === undefined ||
      opts.isOver === undefined ||
      EventHook.hasFailed({ input: opts.input })
    ) {
      return undefined;
    }

    const actor = EventActor.resolve({
      sessionId: text({ value: opts.input.session_id }),
      env: opts.env,
    });
    const key = EventSettings.keyOf({ root: opts.root });
    const known = EventStore.readAll({
      root: opts.root,
      since: (opts.now ?? Date.now()) - EventConstants.MIRROR_DAYS * EventConstants.DAY_MS,
    }).events;
    const { isOver, refuses } = opts;

    const find = (skips: TIsOver): string | undefined => {
      return FlowSteps.flowOf({
        events: known,
        cwd: text({ value: opts.input.cwd }) || opts.root,
        session: text({ value: opts.input.session_id }),
        isOver: (id) => {
          return skips({ events: known, flowId: id, key });
        },
      });
    };

    // A flow a commit may go on comes first, as the git guard sees it; else the newest that is not over.
    const flowId = (refuses === undefined ? undefined : find(refuses)) ?? find(isOver);

    // Work on a flow that is over is not logged on it.
    if (flowId !== undefined && isOver({ events: known, flowId, key })) {
      return undefined;
    }

    const head =
      opts.activity === GitActivities.COMMIT && opts.isHeadMoved !== true
        ? EventFlow.commitOf({ cwd: text({ value: opts.input.cwd }) || opts.root })
        : undefined;
    // A sha already logged is no new commit (a commit that did nothing and left `HEAD` where it was): no ref is claimed.
    const commit = known.some((entry) => {
      return entry.type === EventTypes.COMMIT && entry.ref === head;
    })
      ? undefined
      : head;
    const subject =
      commit === undefined
        ? undefined
        : EventFlow.subjectOf({ cwd: text({ value: opts.input.cwd }) || opts.root, sha: commit });

    return EventHook.writeLine({
      root: opts.root,
      type: label.type,
      summary: subject ?? label.summary,
      actor,
      ...(flowId === undefined ? {} : { flowId }),
      ...(commit === undefined ? {} : { ref: commit }),
      ...(opts.now === undefined ? {} : { now: opts.now }),
      ...(opts.source === undefined ? {} : { source: opts.source }),
    });
  }

  /** A shell call that read the rules: one `rules-read` line, its summary how. A call that failed read nothing. */
  private static logRulesRead(opts: {
    root: string;
    input: Record<string, unknown>;
    env: Record<string, string | undefined>;
    lookup: TRulesLookup;
    now?: number;
    source?: TEventSource;
  }): IEvent | undefined {
    const actor = EventActor.resolve({
      sessionId: text({ value: opts.input.session_id }),
      env: opts.env,
    });

    // A line no session can be told from is no count: it is left out, as for an edit.
    if (actor === EventConstants.UNKNOWN_ACTOR || EventHook.hasFailed({ input: opts.input })) {
      return undefined;
    }

    return EventHook.writeLine({
      root: opts.root,
      type: EventTypes.RULES_READ,
      summary: opts.lookup,
      actor,
      ...(opts.now === undefined ? {} : { now: opts.now }),
      ...(opts.source === undefined ? {} : { source: opts.source }),
    });
  }

  /** One line of the event log, written by a hook of an agent: the line it wrote, or `undefined` when the logger wrote none. */
  static writeLine(
    opts: Omit<Parameters<typeof EventLog.build>[0], 'source'> & {
      root: string;
      source?: TEventSource;
    },
  ): IEvent | undefined {
    const { root, source = EventSources.CLAUDE_HOOK, ...fields } = opts;
    const event = EventLog.build({ ...fields, source });
    const [written] = VulzLogger.commit({
      root,
      source,
      events: [event],
    });

    return written;
  }

  /**
   * Logs what a payload stands for, when the manifest says the log is on. Returns the line it wrote.
   * `root` is the project, where the manifest is; the flow comes from the message, else the branch at the
   * payload's `cwd`.
   */
  static run(opts: {
    root: string;
    input: unknown;
    env: Record<string, string | undefined>;
    now?: number;
    /** `FlowState.isClosed`, given by the script only for a commit or a pull request: it reaches the board, which the other calls do not load. */
    isOver?: TIsOver;
    /** `FlowState.isOver`, given with `isOver`: a commit or a pull request goes first on a flow it does not name. */
    refuses?: TIsOver;
    /** What a `Bash` call did, as `GitActivity.describe` says it (the script reads the command and passes only the class). */
    activity?: TGitActivity;
    /** A later command of the commit's line moves `HEAD`, as `GitActivity.describe` says: the commit line then has no ref. */
    isHeadMoved?: boolean;
    /** What a `Bash` call read of the rules, as `RulesLookupCommand.describe` says (the script reads the command and passes only the class). */
    lookup?: TRulesLookup;
    /** The hook that wrote the call: Claude Code when not given. */
    source?: TEventSource;
  }): IEvent | undefined {
    const settings = EventSettings.read({ root: opts.root });

    if (!settings.log) {
      return undefined;
    }

    if (
      RecordValue.isRecord(opts.input) &&
      ClaudeHookEvents.EDIT_TOOLS.has(text({ value: opts.input.tool_name }))
    ) {
      EventHook.markEdit({
        root: opts.root,
        input: opts.input,
        env: opts.env,
        ...(opts.now === undefined ? {} : { now: opts.now }),
      });

      return undefined;
    }

    if (RecordValue.isRecord(opts.input) && opts.input.tool_name === ClaudeHookEvents.BASH_TOOL) {
      // A line can read the rules and commit: both are logged, and the call's line is the commit or the pull request.
      const read =
        opts.lookup === undefined
          ? undefined
          : EventHook.logRulesRead({
              root: opts.root,
              input: opts.input,
              env: opts.env,
              lookup: opts.lookup,
              ...(opts.now === undefined ? {} : { now: opts.now }),
              ...(opts.source === undefined ? {} : { source: opts.source }),
            });

      return (
        EventHook.logActivity({
          root: opts.root,
          input: opts.input,
          env: opts.env,
          ...(opts.now === undefined ? {} : { now: opts.now }),
          ...(opts.activity === undefined ? {} : { activity: opts.activity }),
          ...(opts.isHeadMoved === undefined ? {} : { isHeadMoved: opts.isHeadMoved }),
          ...(opts.isOver === undefined ? {} : { isOver: opts.isOver }),
          ...(opts.refuses === undefined ? {} : { refuses: opts.refuses }),
          ...(opts.source === undefined ? {} : { source: opts.source }),
        }) ?? read
      );
    }

    const mapped = EventHook.map({ input: opts.input, env: opts.env });

    if (mapped === undefined || !RecordValue.isRecord(opts.input)) {
      return undefined;
    }

    const cwd = text({ value: opts.input.cwd }) || opts.root;
    const flowId =
      (mapped.flowText === undefined ? undefined : EventFlow.fromText({ text: mapped.flowText })) ??
      EventFlow.fromBranch({ cwd });

    return EventHook.writeLine({
      root: opts.root,
      type: mapped.type,
      summary: mapped.summary,
      actor: EventActor.resolve({
        sessionId: text({ value: opts.input.session_id }),
        env: opts.env,
      }),
      ...(flowId === undefined ? {} : { flowId }),
      ...(mapped.ref === undefined ? {} : { ref: mapped.ref }),
      ...(mapped.model === undefined ? {} : { model: mapped.model }),
      ...(opts.now === undefined ? {} : { now: opts.now }),
      ...(opts.source === undefined ? {} : { source: opts.source }),
    });
  }
}
