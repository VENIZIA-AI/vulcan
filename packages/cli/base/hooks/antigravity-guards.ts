/**
 * Antigravity's PreToolUse hook command (`.agents/hooks.json`, written by `vulcan project sync`): a supervisor. It runs the one guard process,
 * `guard.ts antigravity`, with the event on stdin and a deadline of 25 s (`VULCAN_GUARD_DEADLINE_MS` may only shorten it), and prints what that process
 * printed: `{ "decision": "allow" | "ask" | "deny", "reason": "..." }`. The guards, the held rule and input it cannot read (asks, or denies where every
 * ask is held) are the process's; so is `VULCAN_GUARDS=off`, which never silences the writes guard.
 *
 * It has no import, so it can answer when nothing else loads. When the process cannot answer (it could not be started, a timeout, a non-zero exit, output
 * that is not exactly one JSON answer) nothing was checked: every call is denied, bar a repair line (`bun install`, `vulcan project sync`), as the settings
 * wrapper does when this file cannot start. The wrapper keeps its own crash branch for when bun itself dies.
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
    [process.execPath, '--no-env-file', '--config=/dev/null', GUARD, 'antigravity'],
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

const isAnswer =
  isRecord(answer) &&
  typeof answer.decision === 'string' &&
  ['allow', 'ask', 'deny'].includes(answer.decision);

if (why === undefined && isAnswer) {
  console.log(out);
} else {
  const parsed = parseJson({ text: stdin });
  const toolCall = isRecord(parsed) ? parsed.toolCall : undefined;
  const args = isRecord(toolCall) ? toolCall.args : undefined;
  const command = isRecord(args) ? args.CommandLine : undefined;
  const isRepair =
    isRecord(toolCall) &&
    toolCall.name === 'run_command' &&
    typeof command === 'string' &&
    REPAIR.test(command);

  console.log(
    JSON.stringify(
      isRepair
        ? { decision: 'allow' }
        : {
            decision: 'deny',
            reason: `The VULCAN guards could not run (${why ?? 'guard.ts printed something that is not an answer'}), so this call was not checked, and every call is denied until they do. Nothing was run: run bun install to repair the install, or hand this to the owner (V-W00-001).`,
          },
    ),
  );
}
