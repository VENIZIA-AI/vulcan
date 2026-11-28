import { FallbackUtility } from './utilities/fallback.utility.ts';

export class GitAnswer {
  /** What `git args` prints in `root`, trimmed; undefined when git fails or cannot run. */
  static trimmed(opts: { root: string; args: string[] }): string | undefined {
    return FallbackUtility.of({
      read: () => {
        const result = Bun.spawnSync(['git', ...opts.args], {
          cwd: opts.root,
          stdout: 'pipe',
          stderr: 'ignore',
        });

        return result.exitCode === 0 ? result.stdout.toString().trim() : undefined;
      },
      otherwise: undefined,
    });
  }
}
