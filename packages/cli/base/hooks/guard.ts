/**
 * One process answers every guard for one tool call: `bun guard.ts <agent>`, with the agent's event on stdin. `<agent>` is `claude`, `antigravity`, `codex`
 * or `omp` (the omp extension hands it the Claude-shaped event it builds). The guards that cover the call run in the order of the three scripts it
 * replaces (writes V-W-02 and V-W-03, git, outside V-B-08), and the answer is printed in the agent's own shape.
 *
 * It never exits non-zero for a call it started: a guard that threw, or an input it could not read, is answered here (a shell call is denied, a write or
 * an edit asks, and is denied where every ask is held), so a non-zero exit means bun or this file did not get that far, which the agent's wrapper answers
 * by denying the call. Stdout is always one JSON line: the agent's answer, or `{"decision":"allow"}` for an allow, so an empty stdout (a truncated file, an early exit) is never read as one. A missing or unknown agent exits 2.
 *
 * `VULCAN_GUARDS=off` switches the git and outside guards and the flow rule off, and never the writes guard. It is read from the environment by the pipeline.
 * It reads the policy from the manifest `vulcan project sync` wrote, never from the config.
 */

// A module, so the awaits below are top-level; it has no static import, by design.
export {};

/** The agents of `GuardAgents`, spelt out: this file must name them before it loads anything (a test holds the two equal). */
const AGENTS = ['claude', 'antigravity', 'codex', 'omp'];
/** What an allow prints for every agent: the agent's supervisor or wrapper turns it into the agent's own allow, and reads an empty stdout as a failure. */
const ALLOW = '{"decision":"allow"}';
const agent = process.argv[2];

if (agent === undefined || !AGENTS.includes(agent)) {
  console.error(
    `vulcan: guard.ts needs the agent as its first argument: one of ${AGENTS.join(', ')}`,
  );
  process.exit(2);
}

const text = await Bun.stdin.text();

/** The tool name of an Antigravity event, read from the parsed payload (never a search of the raw text, which carries what the model wrote); `undefined` when there is none. */
const nameOf = (opts: { text: string }): string | undefined => {
  try {
    const payload: unknown = JSON.parse(opts.text);
    const toolCall: unknown =
      typeof payload === 'object' && payload !== null
        ? Reflect.get(payload, 'toolCall')
        : undefined;
    const name: unknown =
      typeof toolCall === 'object' && toolCall !== null ? Reflect.get(toolCall, 'name') : undefined;

    return typeof name === 'string' ? name : undefined;
    // eslint-disable-next-line @venizia/no-silent-catch -- a payload that is not JSON has no name: the pipeline answers it
  } catch {
    return undefined;
  }
};

try {
  // Plain data with no import: loaded before the pipeline, so a tool that writes nothing is answered without loading the pipeline, and the crash answer below reads the same list.
  const { AntigravityTools } = await import('../../src/hooks/guard-tools.ts');
  const toolName = agent === 'antigravity' ? nameOf({ text }) : undefined;

  if (toolName !== undefined && AntigravityTools.SAFE.has(toolName)) {
    console.log(ALLOW);
  } else {
    const { GuardInput } = await import('../../src/hooks/guard-pipeline/guard-input.ts');
    const { GuardOutput } = await import('../../src/hooks/guard-pipeline/guard-output.ts');
    const { GuardPipeline } = await import('../../src/hooks/guard-pipeline/guard-pipeline.ts');
    const { GuardRoot } = await import('../../src/hooks/guard-pipeline/guard-root.ts');
    const { dirname } = await import('node:path');
    const input = GuardInput.parse({ agent, text });
    const root = GuardRoot.of({
      env: process.env,
      // Antigravity names its project in the event; with none, the project is the folder above the hooks file (a `Cwd` is only where the command runs).
      cwd: input.isReadable
        ? (input.root ?? (agent === 'antigravity' ? dirname(process.cwd()) : input.cwd))
        : undefined,
    });
    const outcome = await GuardPipeline.run({ input, root, env: process.env });
    const output = GuardOutput.render({ agent, outcome });

    console.log(output ?? ALLOW);
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);

  console.error(`vulcan: the guard failed (${message}); run bun install`);

  // The imports may be what failed, so the answer is written by hand, from node: modules only, by the same rule as `GuardFailure`.
  const { existsSync, readFileSync, readdirSync } = await import('node:fs');
  const { dirname } = await import('node:path');
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const field = (value: unknown, name: string): unknown =>
    isRecord(value) ? value[name] : undefined;
  let payload: unknown;

  try {
    payload = JSON.parse(text);
    // eslint-disable-next-line @venizia/no-silent-catch -- an input that is not JSON is an unreadable call, answered below
  } catch {
    payload = undefined;
  }

  const name =
    agent === 'antigravity'
      ? field(field(payload, 'toolCall'), 'name')
      : field(payload, 'tool_name');
  const args =
    agent === 'antigravity'
      ? field(field(payload, 'toolCall'), 'args')
      : field(payload, 'tool_input');
  const rawCommand = agent === 'antigravity' ? field(args, 'CommandLine') : field(args, 'command');
  const command = typeof rawCommand === 'string' ? rawCommand : undefined;
  const isShell =
    agent === 'antigravity'
      ? name === 'run_command'
      : name === 'Bash' || name === 'Shell' || name === 'shell' || name === 'bash';
  // Antigravity: every tool the shared list does not know to be harmless is covered, `run_workflow` and an unknown name included. With the list itself
  // unloadable nothing is known to be harmless: every named tool is covered.
  let safe = new Set<string>();

  try {
    const { AntigravityTools } = await import('../../src/hooks/guard-tools.ts');

    safe = new Set(AntigravityTools.SAFE);
    // eslint-disable-next-line @venizia/no-silent-catch -- the list cannot load: no tool is known to be harmless, which is the empty set
  } catch {
    safe = new Set<string>();
  }

  const isCovered =
    agent === 'antigravity'
      ? typeof name === 'string' && !safe.has(name)
      : agent === 'codex'
        ? name === 'Bash' || name === 'apply_patch'
        : ['Bash', 'Shell', 'shell', 'bash', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(
            String(name),
          );
  const isRepair =
    isShell &&
    command !== undefined &&
    /^\s*(bun (install|i)( (--frozen-lockfile|--production|-p|--no-save|--ignore-scripts|--force|--verbose|--silent))*|bun node_modules\/\.bin\/vulcan project sync( --?[a-z][a-z-]*( [\w./@-]+)?)*)\s*$/.test(
      command,
    );
  // The project is the event's (Antigravity: its first workspace, else the folder above the hooks file; never a folder the model names), then the nearest
  // folder up with the manifest, as `GuardRoot` does.
  const workspaces = field(payload, 'workspacePaths');
  const workspace = Array.isArray(workspaces) ? workspaces[0] : undefined;
  const eventCwd = field(payload, 'cwd');
  const seed =
    typeof workspace === 'string'
      ? workspace
      : typeof eventCwd === 'string'
        ? eventCwd
        : agent === 'antigravity'
          ? dirname(process.cwd())
          : process.cwd();
  let root = process.env.CLAUDE_PROJECT_DIR ?? seed;

  if (process.env.CLAUDE_PROJECT_DIR === undefined) {
    for (let directory = seed; ; directory = dirname(directory)) {
      if (existsSync(`${directory}/.agents/local/vulcan.manifest.json`)) {
        root = directory;
        break;
      }

      if (dirname(directory) === directory) {
        break;
      }
    }
  }

  const manifest = `${root}/.agents/local/vulcan.manifest.json`;
  let isHeld = process.env.VULCAN_GUARD_ASKS === 'deny';

  if (!isHeld && !existsSync(manifest)) {
    // No local manifest in a project that has a config: a clone that did not sync is held like an unreadable manifest.
    try {
      isHeld = readdirSync(`${root}/.configs`).some((file) => file.startsWith('vulcan.config.'));
      // eslint-disable-next-line @venizia/no-silent-catch -- no .configs folder: no config, nothing to hold
    } catch {
      isHeld = false;
    }
  }

  if (!isHeld && existsSync(manifest)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(manifest, 'utf8'));

      isHeld = !isRecord(parsed) || field(field(parsed, 'guard'), 'asks') === 'deny';
      // eslint-disable-next-line @venizia/no-silent-catch -- a manifest that exists and cannot be read holds every ask
    } catch {
      isHeld = true;
    }
  }

  let decision: string | undefined;
  let reason = '';

  if (isCovered && isRepair) {
    decision = undefined;
  } else if (isCovered && isShell && command !== undefined) {
    decision = 'deny';
    reason = `A VULCAN guard failed (${message}), so this command was not checked, and a shell call is denied until the guards run. Nothing was run: run bun install to repair the install, or hand this to the owner (V-W-06).`;
  } else if (!isRecord(payload) || typeof name !== 'string' || isCovered) {
    decision = isHeld ? 'deny' : 'ask';
    reason = `A VULCAN guard failed (${message}), so this call was not checked. Confirm only if the owner asked for exactly this; run bun install to repair the install.${isHeld ? '\n\nThis project denies every call that would need a human to confirm it (guard.asks: deny). Nothing was run: hand this to the owner.' : ''}`;
  }

  if (decision === undefined) {
    console.log(ALLOW);
  } else if (agent === 'antigravity') {
    console.log(JSON.stringify({ decision, reason }));
  } else {
    const shown =
      agent === 'codex' && decision === 'ask'
        ? `${reason}\n(Codex cannot ask about a tool call: a human must confirm this)`
        : reason;
    const final = agent === 'codex' ? 'deny' : decision;

    // Codex gets only the nested shape, as from `GuardOutput`; the others also read the top-level fields.
    const nested = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: final,
        permissionDecisionReason: shown,
      },
    };

    console.log(
      JSON.stringify(
        agent === 'codex'
          ? nested
          : { ...nested, permissionDecision: final, permissionDecisionReason: shown },
      ),
    );
  }
}
