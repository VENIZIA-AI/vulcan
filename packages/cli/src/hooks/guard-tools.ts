/**
 * The Antigravity tools the guards know, as plain data with no import: `base/hooks/guard.ts` loads it before it loads anything else, and its crash
 * answer reads it too, so the three places that decide a tool (the matcher `vulcan project sync` writes, `GuardInput`, `guard.ts`) cannot drift.
 * A name on none of the lists is a tool the guards have never seen: it asks (a deny where every ask is held).
 */
export class AntigravityTools {
  /** The tools whose command or path a guard reads, as the Claude tool each stands for: agy 1.5.25 first, then the 1.4 names, kept for older builds. */
  static readonly COVERED: ReadonlyMap<string, string> = new Map([
    ['run_command', 'Bash'],
    ['write_file', 'Write'],
    ['edit_file', 'Edit'],
    ['write_to_file', 'Write'],
    ['replace_file_content', 'Edit'],
    ['multi_replace_file_content', 'Edit'],
  ]);

  /** The tool that sends a message to another session, and the one that starts a child agent: the events hook logs both. */
  static readonly SEND_MESSAGE = 'send_message';
  static readonly INVOKE_SUBAGENT = 'invoke_subagent';

  /** `run_workflow` runs a Python script the guards cannot read: it is denied unless the owner allows it (`guard.antigravity.runWorkflow`). */
  static readonly WORKFLOW = 'run_workflow';

  /**
   * Tools seen in a payload (agy 1.5.25) that write nothing themselves, whatever their arguments. `manage_task`, `schedule`, `define_subagent`,
   * `manage_subagents`, `ask_question`, `update_steps` and `search_web` were never seen in a payload, so they are not here.
   */
  static readonly SAFE: ReadonlySet<string> = new Set([
    'read_file',
    'enter_plan_mode',
    'exit_plan_mode',
    AntigravityTools.SEND_MESSAGE,
    'post_message',
    'read_board',
    'swarm_wait',
  ]);

  /**
   * Seen in a payload, safe only for a child that stays in this workspace: what it writes goes through the covered tools, which run the same hook in the
   * child. A child in another workspace may load no hook of this project, so a call that names one is not safe.
   */
  static readonly SAFE_IN_WORKSPACE: ReadonlySet<string> = new Set([
    AntigravityTools.INVOKE_SUBAGENT,
    'swarm',
  ]);

  /** The tools whose PostToolUse the events hook reads: the shell and file tools, a message and a child agent. */
  static readonly EVENT_TOOLS: readonly string[] = [
    ...AntigravityTools.COVERED.keys(),
    AntigravityTools.SEND_MESSAGE,
    AntigravityTools.INVOKE_SUBAGENT,
  ];

  /** Whether a call to `name` with these arguments is known to write nothing; false for every other call, an unknown tool included. */
  static isSafe(opts: { name: string; args: unknown }): boolean {
    if (AntigravityTools.SAFE.has(opts.name)) {
      return true;
    }

    if (!AntigravityTools.SAFE_IN_WORKSPACE.has(opts.name)) {
      return false;
    }

    const args: unknown = opts.args;
    const record = typeof args === 'object' && args !== null ? args : {};
    const upper: unknown = Reflect.get(record, 'Workspace');
    const lower: unknown = Reflect.get(record, 'workspace');

    return [upper, lower].every((value) => {
      return value === undefined || value === 'inherit';
    });
  }
}
