/**
 * Answers a call for one of the three guard entries of release 0.5.0-18 and earlier (`guard-writes`, `guard-git`,
 * `guard-outside`) by asking `guard.ts`, in the shape those entries read: nothing for an allow.
 *
 * The three paths stay in the package because a project's settings name them until `vulcan project sync` runs, and an
 * entry whose file is gone refuses every call but `bun install` and `sync`. A config the new release no longer takes
 * stops `sync`, and the agent then has no way to repair it.
 */

// A module, so the awaits below are top-level; it has no static import, by design.
export {};

const input = await Bun.stdin.bytes();

const guard = Bun.spawnSync(
  [
    process.execPath,
    '--no-env-file',
    '--config=/dev/null',
    `${import.meta.dir}/guard.ts`,
    'claude',
  ],
  { stdin: input, stderr: 'inherit' },
);

const answer = guard.stdout.toString().trim();

// No answer is never an allow: the entry that called blocks or asks.
if (guard.exitCode !== 0 || answer === '') {
  process.exit(2);
}

if (answer !== '{"decision":"allow"}') {
  console.log(answer);
}
