import { dirname } from 'node:path';
import { RecordValue } from '../../common/record.ts';
import { ClaudeHookEvents } from '../common/index.ts';
import type { IEventInput } from './types.ts';
import { WireRecord } from './wire.ts';

const ACTOR_SHORT = 8;
const SUBAGENT_ID = /"conversationId":\s*"([0-9a-f-]{36})"/;

const text = (opts: { value: unknown }): string =>
  typeof opts.value === 'string' ? opts.value : '';

/** Antigravity's tool, as the Claude tool and the field names `EventHook` reads. */
const TOOLS = new Map<string, { tool: string; fields: Record<string, string> }>([
  ['run_command', { tool: 'Bash', fields: { CommandLine: 'command' } }],
  ['write_file', { tool: 'Write', fields: { Path: 'file_path' } }],
  ['edit_file', { tool: 'Edit', fields: { Path: 'file_path' } }],
  [
    'send_message',
    { tool: ClaudeHookEvents.SEND_MESSAGE_TOOL, fields: { Message: 'message', Recipient: 'to' } },
  ],
]);

/**
 * Antigravity's event as the Claude record `EventHook` reads (agy 1.5.25, print mode, the events seen in a real run): `SessionStart`,
 * and `PostToolUse` of the shell tool, the file tools, `send_message` (a message) and `invoke_subagent` (a subagent start). Every
 * other event and tool is nothing to log. The session is `rootConversationId` (a child's edits mark its parent's session) and the actor
 * carries the `conversationId`, so a child is told from its parent in the log.
 */
export class AntigravityEvent {
  static parse(opts: { payload: Record<string, unknown>; hookCwd: string }): IEventInput {
    const { payload } = opts;
    const conversation = text({ value: payload.conversationId });
    const session = text({ value: payload.rootConversationId }) || conversation;
    const workspaces = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [];
    const workspace = text({ value: workspaces[0] });
    // An agy hook runs from the folder of the hooks file (`.agents`): with no workspace named, the project is the folder above it.
    const root = workspace === '' ? dirname(opts.hookCwd) : workspace;
    const base = {
      ...(conversation === ''
        ? {}
        : { actor: `antigravity:${conversation.slice(0, ACTOR_SHORT)}` }),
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

    if (payload.hookEventName !== ClaudeHookEvents.POST_TOOL_USE) {
      return { ...base, input: undefined };
    }

    if (call.name === 'invoke_subagent') {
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

    const mapped = TOOLS.get(text({ value: call.name }));

    if (mapped === undefined) {
      return { ...base, input: undefined };
    }

    return {
      ...base,
      input: WireRecord.of({
        hookEventName: ClaudeHookEvents.POST_TOOL_USE,
        sessionId: session,
        cwd,
        toolName: mapped.tool,
        toolInput: Object.fromEntries(
          Object.entries(mapped.fields).flatMap(([from, to]) =>
            text({ value: args[from] }) === '' ? [] : [[to, args[from]]],
          ),
        ),
        // A call agy reports as failed did not do its work: the Claude record says so the way `EventHook` reads it.
        ...(text({ value: payload.error }) === '' ? {} : { toolResponse: { isError: true } }),
      }),
    };
  }
}
