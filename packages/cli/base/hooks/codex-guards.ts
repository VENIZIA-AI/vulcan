/**
 * Codex's PreToolUse hook command (`.codex/hooks.json`, written by `vulcan project sync`): a supervisor. It runs the one guard process,
 * `guard.ts codex`, with the event on stdin and a deadline of 25 s (`VULCAN_GUARD_DEADLINE_MS` may only shorten it), and prints nothing for an allow, else
 * `{ hookSpecificOutput: { permissionDecision: 'deny', ... } }`. Codex cannot ask about a tool call (an `ask` marks the hook failed and the call
 * continues), so the process prints an ask as a deny that says a human must confirm. The guards, the held rule, an `apply_patch` read file by file, input
 * it cannot read (denied) and `VULCAN_GUARDS=off` (which never silences the writes guard) are the process's.
 *
 * It has no import, so it can answer when nothing else loads. When the process cannot answer (it could not be started, a timeout, a non-zero exit, output
 * that is not exactly one JSON answer, an empty output) nothing was checked: every call is denied, bar a repair line (`bun install`, `vulcan project sync`).
 * The wrapper keeps its own crash branch for when bun itself dies.
 */

// A module, so the awaits below are top-level; it has no static import, by design.
export {};

const GUARD = `${import.meta.dir}/guard.ts`;

const CAP_MS = 25_000;

const asked = process.env['VULCAN_GUARD_DEADLINE_MS'] ?? '';

/** Only a positive integer counts, and it can only shorten the deadline: a timeout is the deny of a process that cannot answer. */
const DEADLINE_MS = /^[1-9][0-9]*$/.test(asked) ? Math.min(Number(asked), CAP_MS) : CAP_MS;

/** The commands that pass while a guard cannot run: they are how it is repaired (a copy of `GuardRepair`; a test holds them equal). */
const REPAIR =
  /^\s*(bun (install|i)( (--frozen-lockfile|--production|-p|--no-save|--ignore-scripts|--force|--verbose|--silent))*|bun node_modules\/\.bin\/vulcan project sync( --?[a-z][a-z-]*( [\w./@-]+)?)*)\s*$/;

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const parseJson = (opts: { text: string }): unknown => {
  try {
    return JSON.parse(opts.text);
    // eslint-disable-next-line @venizia/no-silent-catch -- a payload that is not JSON reads as absent: the repair check then finds no command; the hook speaks only its protocol
  } catch {
    return undefined;
  }
};

let stdin = '';

let out = '';

let why: string | undefined;

try {
  const result = await Bun.stdin.text();
  stdin = result;

  const run = Bun.spawnSync(
    [process.execPath, '--no-env-file', '--config=/dev/null', GUARD, 'codex'],
    {
      stdin: new TextEncoder().encode(stdin),
      stdout: 'pipe',
      stderr: 'inherit',
      timeout: DEADLINE_MS,
      killSignal: 'SIGKILL',
      // The project is the event's: a CLAUDE_PROJECT_DIR left by another agent's session is not this agent's.
      env: Object.fromEntries(
        Object.entries(process.env).filter(([name]) => {
          return name !== 'CLAUDE_PROJECT_DIR';
        }),
      ),
    },
  );

  out = run.stdout.toString().trim();
  why =
    run.exitCode === null
      ? 'guard.ts timed out or was killed'
      : run.exitCode === 0
        ? undefined
        : `guard.ts exited ${run.exitCode}`;
} catch (error) {
  why = `guard.ts could not be started: ${error instanceof Error ? error.message : String(error)}`;
}

const answer = parseJson({ text: out });

const output = isRecord(answer) ? answer.hookSpecificOutput : undefined;

const isAllow = isRecord(answer) && answer.decision === 'allow';

const isDeny = isRecord(output) && output.permissionDecision === 'deny';

if (why === undefined && isAllow) {
  // An allow prints nothing: Codex reads an empty answer as one.
} else if (why === undefined && isDeny) {
  console.log(out);
} else {
  const parsed = parseJson({ text: stdin });
  const toolInput = isRecord(parsed) ? parsed['tool_input'] : undefined;
  const command = isRecord(toolInput) ? toolInput['command'] : undefined;
  const isRepair =
    isRecord(parsed) &&
    parsed['tool_name'] === 'Bash' &&
    typeof command === 'string' &&
    REPAIR.test(command);

  if (!isRepair) {
    console.log(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: `The VULCAN guards could not run (${why ?? 'guard.ts printed something that is not an answer'}), so this call was not checked, and every call is denied until they do. Nothing was run: run bun install to repair the install, or hand this to the owner (V-W00-001).`,
        },
      }),
    );
  }
}
