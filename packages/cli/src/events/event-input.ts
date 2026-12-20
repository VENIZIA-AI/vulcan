import { basename, dirname } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { GuardAgents } from '../hooks/guard-pipeline/common/constants.ts';
import { AntigravityTools } from '../hooks/guard-tools.ts';
import { ClaudeHookEvents, EventSources } from './common/index.ts';
import type { TEventSource } from './common/index.ts';

/** What an agent's event is to the events hooks: the Claude-shaped record (or none when there is nothing to log), who wrote it and where its project is. */
export interface IEventInput {
  /** The record `EventHook` and `PromptContext` read; `undefined` for an event or a tool that is not logged. */
  input: Record<string, unknown> | undefined;
  /** `VULCAN_ACTOR` for this call, when the agent's own session id is not the actor. */
  actor?: string;
  /** The project, when the agent names it (every agent but Claude Code, which sets `CLAUDE_PROJECT_DIR`). */
  root?: string;
  /** The hook that wrote the line; none for Claude Code, whose lines are `claude-hook`. */
  source?: TEventSource;
}

const snake = (name: string): string => {
  return name.replace(/[A-Z]/g, (letter) => {
    return `_${letter.toLowerCase()}`;
  });
};

/** The record Claude Code sends a hook is snake_case at every depth; the adapter writes camelCase and turns it into that form here. */
export class WireRecord {
  static of(value: unknown): Record<string, unknown> {
    const wired = WireRecord.wire(value);

    return typeof wired === 'object' && wired !== null && !Array.isArray(wired) ? { ...wired } : {};
  }

  private static wire(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => {
        return WireRecord.wire(item);
      });
    }

    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
          return [snake(key), WireRecord.wire(item)];
        }),
      );
    }

    return value;
  }
}

const ACTOR_SHORT = 8;

const SUBAGENT_ID = /"conversationId":\s*"([0-9a-f-]{36})"/;

const text = (opts: { value: unknown }): string => {
  return typeof opts.value === 'string' ? opts.value : '';
};

/** The Claude field each of an agy tool's arguments becomes, per Claude tool. */
const FIELDS = new Map<string, Record<string, string>>([
  [ClaudeHookEvents.BASH_TOOL, { CommandLine: 'command' }],
  ['Write', { Path: 'file_path', TargetFile: 'file_path' }],
  ['Edit', { Path: 'file_path', TargetFile: 'file_path' }],
  [ClaudeHookEvents.SEND_MESSAGE_TOOL, { Message: 'message', Recipient: 'to' }],
]);

/**
 * Antigravity's event as the Claude record `EventHook` reads (agy 1.5.25, print mode, the events seen in a real run): `SessionStart`,
 * and `PostToolUse` of the shell tool, the file tools, `send_message` (a message) and `invoke_subagent` (a subagent start). Every
 * other event and tool is nothing to log. The session is `rootConversationId` (a child's edits mark its parent's session) and the actor
 * carries the `conversationId`, so a child is told from its parent in the log.
 */
export class AntigravityEvent {
  /** The actor label of a conversation: the same short form the log writes for it, so a recipient joins to its own lines. */
  static actorOf(opts: { id: string }): string {
    return `antigravity:${opts.id.slice(0, ACTOR_SHORT)}`;
  }

  static parse(opts: { payload: Record<string, unknown>; hookCwd: string }): IEventInput {
    const { payload } = opts;
    const conversation = text({ value: payload.conversationId });
    const session = text({ value: payload.rootConversationId }) || conversation;
    const workspaces = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [];
    const workspace = text({ value: workspaces[0] });
    // An agy hook runs from the folder of the hooks file (`.agents`), so the project is the folder above it, the one whose sync wrote the entry; the first workspace
    // (with several, it may be another project) only when the hook runs from somewhere else.
    const root =
      basename(opts.hookCwd) === '.agents'
        ? dirname(opts.hookCwd)
        : workspace === ''
          ? opts.hookCwd
          : workspace;
    const base: Omit<IEventInput, 'input'> = {
      ...(conversation === '' ? {} : { actor: AntigravityEvent.actorOf({ id: conversation }) }),
      root,
      source: EventSources.ANTIGRAVITY_HOOK,
    };
    const toolCall = payload.toolCall;
    const call = RecordValue.isRecord(toolCall) ? toolCall : {};
    const args = RecordValue.isRecord(call.args) ? call.args : {};
    // Only where a command ran counts as a folder of its own (a `Cwd` the call names); the payload `cwd` is the workspace, which with several may be another project,
    // so the project is the folder above the hooks file.
    const cwd = text({ value: args.Cwd });
    const cwdField = cwd === '' ? {} : { cwd };

    if (payload.hookEventName === ClaudeHookEvents.SESSION_START) {
      const model = text({ value: payload.modelName });

      return {
        ...base,
        input: WireRecord.of({
          hookEventName: ClaudeHookEvents.SESSION_START,
          sessionId: session,
          ...cwdField,
          ...(model === '' ? {} : { model }),
        }),
      };
    }

    // A call agy reports as failed did not do its work: nothing is logged for it.
    if (
      payload.hookEventName !== ClaudeHookEvents.POST_TOOL_USE ||
      text({ value: payload.error }) !== ''
    ) {
      return { ...base, input: undefined };
    }

    if (call.name === AntigravityTools.INVOKE_SUBAGENT) {
      const id = SUBAGENT_ID.exec(text({ value: payload.result }))?.[1];
      const role = text({ value: args.Role });

      return {
        ...base,
        input: WireRecord.of({
          hookEventName: ClaudeHookEvents.SUBAGENT_START,
          sessionId: session,
          ...cwdField,
          ...(role === '' ? {} : { agentType: role }),
          ...(id === undefined ? {} : { agentId: id.slice(0, ACTOR_SHORT) }),
        }),
      };
    }

    const callName = text({ value: call.name });
    const tool =
      callName === AntigravityTools.SEND_MESSAGE
        ? ClaudeHookEvents.SEND_MESSAGE_TOOL
        : AntigravityTools.COVERED.get(callName);
    const fields = tool === undefined ? undefined : FIELDS.get(tool);

    if (tool === undefined || fields === undefined) {
      return { ...base, input: undefined };
    }

    return {
      ...base,
      input: WireRecord.of({
        hookEventName: ClaudeHookEvents.POST_TOOL_USE,
        sessionId: session,
        ...cwdField,
        toolName: tool,
        toolInput: Object.fromEntries(
          Object.entries(fields).flatMap(([from, to]) => {
            return text({ value: args[from] }) === ''
              ? []
              : [
                  [
                    to,
                    to === 'to'
                      ? AntigravityEvent.actorOf({ id: text({ value: args[from] }) })
                      : args[from],
                  ],
                ];
          }),
        ),
      }),
    };
  }
}

/** The Claude tool each omp tool is logged as, and the field of its input that becomes the Claude one. */
const OMP_TOOLS = new Map<string, { tool: string; from: string; to: string }>([
  ['bash', { tool: ClaudeHookEvents.BASH_TOOL, from: 'command', to: 'command' }],
  ['write', { tool: 'Write', from: 'path', to: 'file_path' }],
  ['edit', { tool: 'Edit', from: 'path', to: 'file_path' }],
]);

/**
 * omp's event as the Claude record `EventHook` reads, from the record `base/extensions/vulcan-events.ts` sends (omp 19.0.1): `session_start`
 * and `tool_result` of `bash`, `write` and `edit` (the extension drops a call that failed and sends one field of the input: the command or the path, and for a `bash` call that names a `cwd` that folder as the record's `cwd`). Every other tool is nothing to log. The
 * session is omp's session id, the actor `omp:<first 8>` and the project the one the extension found from its folder.
 */
export class OmpEvent {
  static parse(opts: { payload: Record<string, unknown>; hookCwd: string }): IEventInput {
    const { payload } = opts;
    const session = text({ value: payload.sessionId });
    const root = text({ value: payload.root }) || opts.hookCwd;
    const cwd = text({ value: payload.cwd });
    const cwdField = cwd === '' ? {} : { cwd };
    const base: Omit<IEventInput, 'input'> = {
      ...(session === '' ? {} : { actor: `omp:${session.slice(0, ACTOR_SHORT)}` }),
      root,
      source: EventSources.OMP_HOOK,
    };

    if (payload.event === 'session_start') {
      const model = text({ value: payload.model });

      return {
        ...base,
        input: WireRecord.of({
          hookEventName: ClaudeHookEvents.SESSION_START,
          sessionId: session,
          ...cwdField,
          ...(model === '' ? {} : { model }),
        }),
      };
    }

    const mapped = OMP_TOOLS.get(text({ value: payload.toolName }));
    const input = RecordValue.isRecord(payload.input) ? payload.input : {};

    // A call before it runs is read for the edit tools only: the rules hook asks about a file, never about a command.
    const isCall = payload.event === 'tool_call' && mapped?.tool !== ClaudeHookEvents.BASH_TOOL;

    if ((payload.event !== 'tool_result' && !isCall) || mapped === undefined) {
      return { ...base, input: undefined };
    }

    return {
      ...base,
      input: WireRecord.of({
        hookEventName: isCall ? ClaudeHookEvents.PRE_TOOL_USE : ClaudeHookEvents.POST_TOOL_USE,
        sessionId: session,
        ...cwdField,
        toolName: mapped.tool,
        toolInput: Object.fromEntries([[mapped.to, input[mapped.from]]]),
      }),
    };
  }
}

/** The agents the events hooks read: Claude Code's payload is the record itself; Antigravity's and omp's are mapped onto it. */
export class EventInput {
  static readonly CLAUDE = GuardAgents.CLAUDE;
  static readonly ANTIGRAVITY = GuardAgents.ANTIGRAVITY;
  static readonly OMP = GuardAgents.OMP;
  static readonly AGENTS: readonly string[] = [
    GuardAgents.CLAUDE,
    GuardAgents.ANTIGRAVITY,
    GuardAgents.OMP,
  ];

  /**
   * `agent`'s event, or `undefined` when `text` is not an object of JSON. `hookCwd` is the folder the hook runs from. A payload that
   * is JSON and holds nothing to log gives an input of `undefined`.
   */
  static parse(opts: { agent: string; text: string; hookCwd: string }): IEventInput | undefined {
    // Text that is not JSON is unreadable input: the hook says so and passes.
    const payload: unknown = Fallback.of({
      read: () => {
        return JSON.parse(opts.text);
      },
      orElse: undefined,
    });

    if (!RecordValue.isRecord(payload)) {
      return undefined;
    }

    if (opts.agent === EventInput.ANTIGRAVITY) {
      return AntigravityEvent.parse({ payload, hookCwd: opts.hookCwd });
    }

    return opts.agent === EventInput.OMP
      ? OmpEvent.parse({ payload, hookCwd: opts.hookCwd })
      : { input: payload };
  }

  /** What `board-context` prints for `block` (Claude's shape) on this agent: Claude Code reads the block as it is; Antigravity reads a JSON object whose `injectSteps` add a system message to the session (agy's own hooks documentation: plain text is dropped). */
  static render(opts: {
    agent: string;
    block: { hookSpecificOutput: { additionalContext: string } };
  }): string {
    return opts.agent === EventInput.ANTIGRAVITY
      ? JSON.stringify({
          injectSteps: [
            { systemMessage: { systemMessage: opts.block.hookSpecificOutput.additionalContext } },
          ],
        })
      : JSON.stringify(opts.block);
  }
}
