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

  /** `run_workflow` runs a Python script the guards cannot read: it is denied unless the owner allows it (`guard.antigravity.runWorkflow`). */
  static readonly WORKFLOW = 'run_workflow';

  /**
   * Tools seen in a payload (agy 1.5.25) that write nothing themselves: what a child agent writes goes through the covered tools, which
   * run the same hook in the child. `manage_task`, `schedule`, `define_subagent` and `manage_subagents` were listed by the model and never called, so they are not here.
   */
  static readonly SAFE: ReadonlySet<string> = new Set([
    'read_file',
    'ask_question',
    'update_steps',
    'search_web',
    'enter_plan_mode',
    'exit_plan_mode',
    'send_message',
    'post_message',
    'read_board',
    'swarm',
    'swarm_wait',
    'invoke_subagent',
  ]);
}
