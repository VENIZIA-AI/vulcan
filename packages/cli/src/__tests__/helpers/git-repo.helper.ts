import { SpawnUtility } from '@venizia/dev-configs/testing';
import { GitQueries } from '../../hooks/git-queries.ts';

export class GitTestEnv {
  /** Variables that could send a test's git to a real repository, index, object store or template, besides those a query drops. */
  private static readonly ALSO_DROPPED = [
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_TEMPLATE_DIR',
    'GIT_CONFIG',
  ];

  /** Variables of this prefix can name a file git writes to. */
  private static readonly TRACE_PREFIX = 'GIT_TRACE';

  /** Git without the machine's configuration: no global hook, identity or template reaches a test repository. */
  static of(opts: { home?: string } = {}): Record<string, string | undefined> {
    const env = {
      ...GitQueries.environment(),
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      ...(opts.home === undefined ? {} : { HOME: opts.home, XDG_CONFIG_HOME: opts.home }),
    };

    return Object.fromEntries(
      Object.entries(env).filter(
        ([name]) =>
          !GitTestEnv.ALSO_DROPPED.includes(name) && !name.startsWith(GitTestEnv.TRACE_PREFIX),
      ),
    );
  }
}

const GIT_ENV = GitTestEnv.of();

/** Runs `git args` in `cwd`; throws with git's own message when it fails. */
export const git = (opts: { cwd: string; args: string[] }): string => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: ['git', ...opts.args],
    cwd: opts.cwd,
    env: GIT_ENV,
  });

  if (result.exitCode !== 0) {
    throw new Error(`git ${opts.args.join(' ')} failed: ${result.stderr.toString()}`);
  }

  return result.stdout.toString().trim();
};

export const commitAll = (opts: { cwd: string }): void => {
  git({ cwd: opts.cwd, args: ['add', '-A'] });
  git({ cwd: opts.cwd, args: ['commit', '--quiet', '--allow-empty', '-m', 'commit'] });
};

/** Makes `cwd` a repository with a local identity, and commits everything in it. */
export const initRepo = (opts: { cwd: string }): void => {
  git({ cwd: opts.cwd, args: ['init', '--quiet'] });
  git({ cwd: opts.cwd, args: ['config', 'user.name', 'Test'] });
  git({ cwd: opts.cwd, args: ['config', 'user.email', 'test@example.dev'] });
  git({ cwd: opts.cwd, args: ['config', 'commit.gpgsign', 'false'] });
  commitAll({ cwd: opts.cwd });
};
