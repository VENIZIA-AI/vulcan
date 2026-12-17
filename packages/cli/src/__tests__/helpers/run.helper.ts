import { onTestFinished } from 'bun:test';
import { join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { Fallback } from '../../common/fallback.ts';

export const CLI = join(import.meta.dir, '..', '..', 'entry', 'cli.ts');

export interface ICliResult {
  code: number;
  stdout: string;
  stderr: string;
}

export const runCli = (opts: {
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  entry?: string;
  /** Flags for `bun` itself, before the entry: what auto-start passes, say. */
  bunFlags?: string[];
}): ICliResult => {
  const child = SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, ...(opts.bunFlags ?? []), opts.entry ?? CLI, ...opts.args],
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    stdout: 'pipe',
    stderr: 'pipe',
  });

  return {
    code: child.exitCode ?? 1,
    stdout: child.stdout.toString(),
    stderr: child.stderr.toString(),
  };
};

/**
 * The CLI runs the board as a child of its own, so killing the CLI alone can leave a server behind. Spawn it
 * `detached` and this kills its whole process group when the test ends, however it ends.
 */
export const killGroupAfterTest = (opts: { pid: number }): void => {
  onTestFinished(() => {
    // No group left is the normal case.
    Fallback.of({
      read: () => {
        return process.kill(-opts.pid, 'SIGKILL');
      },
      orElse: false,
    });
  });
};
