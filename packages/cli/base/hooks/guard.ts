/**
 * One process answers every guard for one tool call: `bun guard.ts <agent>`, with the agent's event on stdin. `<agent>` is `claude`, `antigravity`, `codex`
 * or `omp` (the omp extension hands it the Claude-shaped event it builds). The guards that cover the call run in the order of the three scripts it
 * replaces (writes V-W01-001 and V-W01-002, git, outside V-B01-001), and the answer is printed in the agent's own shape.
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

/** The tool call of an Antigravity event, read from the parsed payload (never a search of the raw text, which carries what the model wrote); the name is `undefined` when there is none. */
const callOf = (opts: { text: string }): { name: string | undefined; args: unknown } => {
  try {
    const payload: unknown = JSON.parse(opts.text);
    const toolCall: unknown =
      typeof payload === 'object' && payload !== null
        ? Reflect.get(payload, 'toolCall')
        : undefined;
    const name: unknown =
      typeof toolCall === 'object' && toolCall !== null ? Reflect.get(toolCall, 'name') : undefined;
    const args: unknown =
      typeof toolCall === 'object' && toolCall !== null ? Reflect.get(toolCall, 'args') : undefined;

    return { name: typeof name === 'string' ? name : undefined, args };
    // eslint-disable-next-line @venizia/no-silent-catch -- a payload that is not JSON has no name: the pipeline answers it
  } catch {
    return { name: undefined, args: undefined };
  }
};

try {
  // Plain data with no import: loaded before the pipeline, so a tool that writes nothing is answered without loading the pipeline, and the crash answer below reads the same list.
  const { AntigravityTools } = await import('../../src/hooks/guard-tools.ts');
  const call = agent === 'antigravity' ? callOf({ text }) : undefined;

  if (call?.name !== undefined && AntigravityTools.isSafe({ name: call.name, args: call.args })) {
    console.log(ALLOW);
  } else {
    const [{ GuardInput }, { GuardOutput }, { GuardPipeline }, { GuardRoot }, { dirname }] =
      await Promise.all([
        import('../../src/hooks/guard-pipeline/guard-input.ts'),
        import('../../src/hooks/guard-pipeline/guard-output.ts'),
        import('../../src/hooks/guard-pipeline/guard-pipeline.ts'),
        import('../../src/hooks/guard-pipeline/guard-root.ts'),
        import('node:path'),
      ]);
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
  const [{ existsSync, readFileSync, readdirSync, realpathSync }, { dirname }] = await Promise.all([
    import('node:fs'),
    import('node:path'),
  ]);

  const isRecord = (value: unknown): value is Record<string, unknown> => {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  };

  const field = (value: unknown, name: string): unknown => {
    return isRecord(value) ? value[name] : undefined;
  };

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
  let isSafe = (): boolean => {
    return false;
  };

  let workflow: string | undefined;

  try {
    const { AntigravityTools } = await import('../../src/hooks/guard-tools.ts');

    isSafe = () => {
      return typeof name === 'string' && AntigravityTools.isSafe({ name, args });
    };

    workflow = AntigravityTools.WORKFLOW;
    // eslint-disable-next-line @venizia/no-silent-catch -- the list cannot load: no tool is known to be harmless, which is what the defaults say
  } catch {
    isSafe = () => {
      return false;
    };
  }

  const isCovered =
    agent === 'antigravity'
      ? typeof name === 'string' && !isSafe()
      : agent === 'codex'
        ? name === 'Bash' || name === 'apply_patch'
        : ['Bash', 'Shell', 'shell', 'bash', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(
            String(name),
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
  const fromEnv = process.env.CLAUDE_PROJECT_DIR;
  const isNamed = fromEnv !== undefined && fromEnv !== '';
  let root = isNamed ? fromEnv : seed;

  // The links of a path followed, from its nearest existing folder (a path that is gone is kept as text), as `GuardRoot` does.
  const realOf = (path: string): string => {
    for (let directory = path; ; directory = dirname(directory)) {
      if (existsSync(directory)) {
        return realpathSync(directory) + path.slice(directory.length);
      }

      if (dirname(directory) === directory) {
        return path;
      }
    }
  };

  // The manifest over the literal path first, then the real one: the project the session sits in governs, and a link never loosens it.
  const manifestRootOf = (starts: string[]): string | undefined => {
    for (const start of starts) {
      for (let directory = start; ; directory = dirname(directory)) {
        if (existsSync(`${directory}/.agents/local/vulcan.manifest.json`)) {
          return directory;
        }

        if (dirname(directory) === directory) {
          break;
        }
      }
    }

    return undefined;
  };

  if (!isNamed) {
    root = manifestRootOf([seed, realOf(seed)]) ?? root;
  }

  // `bun install --cwd .agents/guard` is a repair line only where this file itself runs from `<project>/.agents/guard` (the one folder a project may run its hooks
  // from): that is read from where the file sits, never from the manifest, which may be what is broken.
  const here = realOf(import.meta.dir);
  const rawCallCwd = agent === 'antigravity' ? (field(args, 'Cwd') ?? eventCwd) : eventCwd;
  // The line is relative to the folder the call runs in, so it passes only when that folder is the project (a call with no folder is refused).
  const isInHooksFolder =
    here.startsWith(`${realOf(`${root}/.agents/guard`)}/node_modules/`) &&
    typeof rawCallCwd === 'string' &&
    rawCallCwd.startsWith('/') &&
    realOf(rawCallCwd) === realOf(root);
  const isRepair =
    isShell &&
    command !== undefined &&
    (/^\s*(bun (install|i)( (--frozen-lockfile|--production|-p|--no-save|--ignore-scripts|--force|--verbose|--silent))*|bun node_modules\/\.bin\/vulcan project sync( --?[a-z][a-z-]*( [\w./@-]+)?)*)\s*$/.test(
      command,
    ) ||
      (isInHooksFolder &&
        /^\s*bun (install|i) --cwd [.]agents\/guard( (--frozen-lockfile|--production|-p|--no-save|--ignore-scripts|--force|--verbose|--silent))*\s*$/.test(
          command,
        )));

  const manifest = `${root}/.agents/local/vulcan.manifest.json`;
  let isHeld = process.env.VULCAN_GUARD_ASKS === 'deny';

  if (!isHeld && !existsSync(manifest)) {
    // No local manifest in a project that has a config: a clone that did not sync is held like an unreadable manifest.
    try {
      isHeld = readdirSync(`${root}/.configs`).some((file) => {
        return file.startsWith('vulcan.config.');
      });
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

  const isWorkflow = agent === 'antigravity' && workflow !== undefined && name === workflow;

  if (isCovered && isRepair) {
    decision = undefined;
  } else if (isWorkflow) {
    decision = 'deny';
    reason = `A VULCAN guard failed (${message}), so run_workflow, which runs Python the guards cannot read, is denied until the guards run. Nothing was run: hand this to the owner (V-W00-001).`;
  } else if (isCovered && isShell && command !== undefined) {
    decision = 'deny';
    reason = `A VULCAN guard failed (${message}), so this command was not checked, and a shell call is denied until the guards run. Nothing was run: run bun install to repair the install, or hand this to the owner (V-W00-001).`;
  } else if (!isRecord(payload) || typeof name !== 'string' || isCovered) {
    // Cursor does not enforce an ask on a tool call, so where it runs the hook an ask is a deny that says why; Codex and Antigravity have their own answer.
    const isCursor =
      (agent === 'claude' || agent === 'omp') && process.env.CURSOR_PROJECT_DIR !== undefined;

    decision = isHeld || isCursor ? 'deny' : 'ask';
    reason = `A VULCAN guard failed (${message}), so this call was not checked. Confirm only if the owner asked for exactly this; run bun install to repair the install.${isHeld ? '\n\nThis project denies every call that would need a human to confirm it (guard.asks: deny). Nothing was run: hand this to the owner.' : isCursor ? '\n(Cursor cannot ask about a tool call: hand this to the owner)' : ''}`;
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
