import { CodexPatch, PatchedTools } from '../codex-patch.ts';
import { AntigravityTools } from '../guard-tools.ts';
import { GuardAgents, GuardTools } from './common/index.ts';
import type { TGuardCall, TGuardInput } from './common/index.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const textOf = (value: unknown): string | undefined => {
  return typeof value === 'string' && value !== '' ? value : undefined;
};

/** The shell tool under the names the hosts give it. */
const SHELL_NAMES = new Set(['Bash', 'Shell', 'shell', 'bash']);

export class GuardInput {
  /** The calls an agent's event holds, in the Claude names, or why it could not be read. */
  static parse(opts: { agent: string; text: string }): TGuardInput {
    let payload: unknown;

    try {
      payload = JSON.parse(opts.text);
      // eslint-disable-next-line @venizia/no-silent-catch -- a payload that is not JSON is an unreadable input, answered by the failure rule; the hook speaks only its protocol
    } catch {
      return { isReadable: false, why: 'the input is not JSON' };
    }

    if (!isRecord(payload)) {
      return { isReadable: false, why: 'the input is not an object' };
    }

    switch (opts.agent) {
      case GuardAgents.ANTIGRAVITY: {
        return GuardInput.antigravity({ payload });
      }
      case GuardAgents.CODEX: {
        return GuardInput.codex({ payload });
      }
      default: {
        return GuardInput.claude({ payload });
      }
    }
  }

  /** Claude's event, and the one the omp extension builds from its own. */
  private static claude(opts: { payload: Record<string, unknown> }): TGuardInput {
    const { payload } = opts;
    // The wire names are snake_case; they stay behind string-literal access here, at the boundary (V-C08-003).
    const toolInput = payload['tool_input'];
    const input = isRecord(toolInput) ? toolInput : {};
    const name = textOf(payload['tool_name']);
    const cwd = textOf(payload['cwd']);
    const sessionId = textOf(payload['session_id']);

    if (name === undefined) {
      return { isReadable: false, why: 'the event names no tool' };
    }

    const tool = SHELL_NAMES.has(name) ? GuardTools.BASH : name;

    if (tool === GuardTools.BASH) {
      const command = textOf(input['command']);

      return command === undefined
        ? { isReadable: false, why: 'the shell call has no command' }
        : { isReadable: true, calls: [GuardInput.call({ tool, command, cwd, sessionId })], cwd };
    }

    if (!GuardTools.FILE.has(tool)) {
      return { isReadable: true, calls: [], cwd };
    }

    const filePath = textOf(input['file_path']) ?? textOf(input['notebook_path']);

    return filePath === undefined
      ? { isReadable: false, why: `the ${tool} call names no file` }
      : { isReadable: true, calls: [GuardInput.call({ tool, filePath, cwd, sessionId })], cwd };
  }

  private static antigravity(opts: { payload: Record<string, unknown> }): TGuardInput {
    const { payload } = opts;
    const toolCall = payload['toolCall'];
    const name = isRecord(toolCall) ? textOf(toolCall['name']) : undefined;
    const args = isRecord(toolCall) && isRecord(toolCall['args']) ? toolCall['args'] : {};
    const workspaces = Array.isArray(payload['workspacePaths']) ? payload['workspacePaths'] : [];
    const workspace = textOf(workspaces[0]);
    // Cwd is only where the command runs: the project is the workspace, never a folder the model names.
    const cwd = textOf(args['Cwd']) ?? workspace ?? textOf(payload['cwd']);
    const root = workspace ?? textOf(payload['cwd']);
    const rootField = root === undefined ? {} : { root };

    if (name === undefined) {
      return { isReadable: false, why: 'the event names no tool' };
    }

    const tool = AntigravityTools.COVERED.get(name);

    if (name === AntigravityTools.WORKFLOW) {
      return {
        isReadable: true,
        calls: [GuardInput.call({ tool: GuardTools.WORKFLOW, cwd })],
        cwd,
        ...rootField,
      };
    }

    if (tool === undefined) {
      return {
        isReadable: true,
        calls: AntigravityTools.isSafe({ name, args })
          ? []
          : [GuardInput.call({ tool: GuardTools.UNKNOWN, cwd, toolName: name })],
        cwd,
        ...rootField,
      };
    }

    if (tool === GuardTools.BASH) {
      const command = textOf(args['CommandLine']);

      return command === undefined
        ? { isReadable: false, why: `${name} has no CommandLine` }
        : { isReadable: true, calls: [GuardInput.call({ tool, command, cwd })], cwd, ...rootField };
    }

    const filePath = textOf(args['Path']) ?? textOf(args['TargetFile']);

    return filePath === undefined
      ? { isReadable: false, why: `${name} has no Path` }
      : { isReadable: true, calls: [GuardInput.call({ tool, filePath, cwd })], cwd, ...rootField };
  }

  private static codex(opts: { payload: Record<string, unknown> }): TGuardInput {
    const { payload } = opts;
    const toolInput = payload['tool_input'];
    const name = textOf(payload['tool_name']);
    const command = isRecord(toolInput) ? textOf(toolInput['command']) : undefined;
    const cwd = textOf(payload['cwd']);
    const sessionId = textOf(payload['session_id']);

    if (name === undefined) {
      return { isReadable: false, why: 'the event names no tool' };
    }

    if (name !== 'Bash' && name !== 'apply_patch') {
      return { isReadable: true, calls: [], cwd };
    }

    if (command === undefined) {
      return { isReadable: false, why: `${name} has no command` };
    }

    if (name === 'Bash') {
      return {
        isReadable: true,
        calls: [GuardInput.call({ tool: GuardTools.BASH, command, cwd, sessionId })],
        cwd,
      };
    }

    const base = cwd ?? process.cwd();
    const files = CodexPatch.patchedFilesOf({ patch: command, cwd: base });

    if (files.length === 0) {
      return { isReadable: false, why: 'the patch names no file it can read' };
    }

    return {
      isReadable: true,
      cwd,
      calls: files.map((file) => {
        return GuardInput.call({
          tool: file.tool === PatchedTools.WRITE ? GuardTools.WRITE : GuardTools.EDIT,
          filePath: file.path,
          cwd,
          sessionId,
        });
      }),
    };
  }

  private static call(opts: {
    tool: string;
    command?: string;
    filePath?: string;
    cwd: string | undefined;
    sessionId?: string | undefined;
    toolName?: string;
  }): TGuardCall {
    return {
      tool: opts.tool,
      command: opts.command,
      filePath: opts.filePath,
      cwd: opts.cwd,
      ...(opts.sessionId === undefined ? {} : { sessionId: opts.sessionId }),
      ...(opts.toolName === undefined ? {} : { toolName: opts.toolName }),
    };
  }
}
