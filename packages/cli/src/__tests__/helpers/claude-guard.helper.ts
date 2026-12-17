import { join } from 'node:path';

/** The one guard process every guard test runs for Claude Code: `bun <CLAUDE_GUARD> claude`, the event on stdin. */
export const CLAUDE_GUARD = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'guard.ts');

/** The command line of `CLAUDE_GUARD`, ready for a spawn. */
export const CLAUDE_GUARD_COMMAND: string[] = [process.execPath, CLAUDE_GUARD, 'claude'];

/** What the process prints for an allow; the old scripts printed nothing, and a test that means "allowed" reads it through `quiet`. */
export const ALLOW_ANSWER = '{"decision":"allow"}';

/** The stdout of the guard process with an allow read as the empty answer it replaces. */
export const quiet = (opts: { stdout: string }): string => {
  return opts.stdout.trim() === ALLOW_ANSWER ? '' : opts.stdout.trim();
};
