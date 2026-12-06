import { basename, dirname } from 'node:path';
import { RecordValue } from '../../common/record.ts';
import { AntigravityTools } from '../../hooks/guard-tools.ts';
import { ClaudeHookEvents } from '../common/index.ts';
import type { IEventInput } from './types.ts';
import { WireRecord } from './wire.ts';

const ACTOR_SHORT = 8;
const SUBAGENT_ID = /"conversationId":\s*"([0-9a-f-]{36})"/;

const text = (opts: { value: unknown }): string =>
  typeof opts.value === 'string' ? opts.value : '';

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
    const base = {
      ...(conversation === '' ? {} : { actor: AntigravityEvent.actorOf({ id: conversation }) }),
      root,
    };
    const toolCall = payload.toolCall;
    const call = RecordValue.isRecord(toolCall) ? toolCall : {};
    const args = RecordValue.isRecord(call.args) ? call.args : {};
    const cwd = text({ value: args.Cwd }) || text({ value: payload.cwd }) || root;

    if (payload.hookEventName === ClaudeHookEvents.SESSION_START) {
      const model = text({ value: payload.modelName });

      return {
        ...base,
        input: WireRecord.of({
          hookEventName: ClaudeHookEvents.SESSION_START,
          sessionId: session,
          cwd,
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
          cwd,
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
        cwd,
        toolName: tool,
        toolInput: Object.fromEntries(
          Object.entries(fields).flatMap(([from, to]) =>
            text({ value: args[from] }) === ''
              ? []
              : [
                  [
                    to,
                    to === 'to'
                      ? AntigravityEvent.actorOf({ id: text({ value: args[from] }) })
                      : args[from],
                  ],
                ],
          ),
        ),
      }),
    };
  }
}
