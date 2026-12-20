import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CommitHook, CommitHookPlan, CommitHookStates, GitHooks } from '../../commit/index.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { EventStore } from '../../events/index.ts';
import { SyncStatuses } from '../../sync/index.ts';
import { git, GitTestEnv, initRepo } from '../helpers/git-repo.helper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(60_000);

const CLI = join(import.meta.dir, '..', '..', 'entry', 'cli.ts');

const ON = VulcanConfigSchema.parse({ events: { postCommit: { use: true } } });

const OFF = VulcanConfigSchema.parse({});

const plan = (opts: { root: string; config?: typeof ON }) => {
  return CommitHookPlan.plan({
    root: opts.root,
    config: opts.config ?? ON,
    hook: GitHooks.POST_COMMIT,
  });
};

const hookFile = (opts: { root: string }): string => {
  return join(opts.root, '.git/hooks/post-commit');
};

/** The project's own commands, with no Claude Code session in the environment. */
const run = (opts: { root: string; args: string[]; env?: Record<string, string> }) => {
  return runCli({
    args: opts.args,
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'owner-1', CLAUDECODE: '', ...opts.env },
  });
};

const commitsOf = (root: string) => {
  return EventStore.readAll({ root }).events.filter((event) => {
    return event.type === 'commit';
  });
};

const refsOf = (root: string): (string | undefined)[] => {
  return commitsOf(root).map((event) => {
    return event.ref;
  });
};

const head = (root: string): string => {
  return git({ cwd: root, args: ['rev-parse', 'HEAD'] });
};

const commit = (root: string, ...more: string[]): void => {
  git({ cwd: root, args: ['commit', '--quiet', '--allow-empty', '-m', 'work', ...more] });
};

interface IProject {
  root: string;
  /** The folder the stub vulcan counts its finished runs in, outside the repository so it never dirties it. */
  runs: string;
}

/**
 * A project in a repository whose installed vulcan is a stub: it waits `delay` ms, runs this checkout's CLI with no output and no
 * Claude Code session in its environment, and then adds one dot to `runs.txt`, so a test can wait for a run instead of for a time.
 */
const project = (opts: { delay?: number; isLogOn?: boolean } = {}): IProject => {
  const runs = createProject({ files: {} });
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: opts.isLogOn ?? true },
      }),
      'node_modules/@venizia/vulcan/package.json': '{}',
      'node_modules/.bin/vulcan': `import { appendFileSync } from 'node:fs';
await Bun.sleep(${opts.delay ?? 0});
const env = { ...process.env };
delete env.CLAUDECODE;
Bun.spawnSync([${JSON.stringify(process.execPath)}, ${JSON.stringify(CLI)}, ...Bun.argv.slice(2)], { cwd: process.cwd(), env, stdout: 'ignore', stderr: 'ignore' });
appendFileSync(${JSON.stringify(join(runs, 'runs.txt'))}, '.');
`,
    },
  });

  initRepo({ cwd: root });
  git({ cwd: root, args: ['branch', '-M', 'main'] });

  const [created] = plan({ root });

  created?.apply();

  return { root, runs };
};

const runsOf = (opts: { runs: string }): number => {
  const file = join(opts.runs, 'runs.txt');

  return existsSync(file) ? readFileSync(file, 'utf8').length : 0;
};

const waitForRuns = async (opts: { runs: string; count: number }): Promise<number> => {
  for (let tries = 0; tries < 300 && runsOf(opts) < opts.count; tries++) {
    await Bun.sleep(50);
  }

  return runsOf(opts);
};

const flow = (opts: { root: string; state?: string }): string => {
  const id =
    run({ root: opts.root, args: ['flow', 'add', '--title', 'Work'] })
      .stdout.trim()
      .split('\n')
      .at(-1) ?? '';

  if (opts.state !== undefined) {
    run({ root: opts.root, args: ['flow', 'set', id, opts.state] });
  }

  return id;
};

/** A git command that may fail, as a conflict does: what git answered. */
const tryGit = (opts: {
  root: string;
  args: string[];
}): { code: number; stderr: string; stdout: string } => {
  const result = Bun.spawnSync(['git', '-c', 'core.editor=true', ...opts.args], {
    cwd: opts.root,
    env: GitTestEnv.of(),
    stdout: 'pipe',
    stderr: 'pipe',
  });

  return {
    code: result.exitCode ?? -1,
    stderr: result.stderr.toString(),
    stdout: result.stdout.toString(),
  };
};

/** A commit that changes `file` and nothing else: the event log under the project is written by the hook while a rebase runs. */
const save = (opts: { root: string; file: string; text: string }): void => {
  writeFileSync(join(opts.root, opts.file), opts.text);
  git({ cwd: opts.root, args: ['add', opts.file] });
  commit(opts.root);
};

/**
 * A commit the hook logs, made after a case that must log nothing and awaited: runs start in the order of their commits, so once this
 * one is logged every run before it has finished, and what is in the log is all there will be.
 */
const sentinel = async (opts: { project: IProject; runs: number }): Promise<string> => {
  commit(opts.project.root);

  const sha = head(opts.project.root);

  await waitForRuns({ runs: opts.project.runs, count: opts.runs });

  return sha;
};

describe('the post-commit hook file', () => {
  test('sync writes it executable once, a second run changes nothing, and the key off takes it back', () => {
    const root = createProject({ files: {} });

    git({ cwd: root, args: ['init', '--quiet'] });

    const [created] = plan({ root });

    expect(created?.status).toBe(SyncStatuses.CREATED);
    created?.apply();

    const text = readFileSync(hookFile({ root }), 'utf8');

    expect(text).toContain('# vulcan:post-commit');
    expect(text).toContain('event commit-hook --repo');
    expect(text.trimEnd().endsWith('exit 0')).toBe(true);
    expect(lstatSync(hookFile({ root })).mode & 0o111).not.toBe(0);
    expect(
      plan({ root }).map((action) => {
        return action.status;
      }),
    ).toEqual([SyncStatuses.UNCHANGED]);
    expect(
      plan({ root, config: OFF }).map((action) => {
        return action.status;
      }),
    ).toEqual([SyncStatuses.REMOVED]);
    plan({ root, config: OFF })[0]?.apply();
    expect(existsSync(hookFile({ root }))).toBe(false);
    expect(plan({ root, config: OFF })).toEqual([]);
  });

  test('a hook of yours, one that only mentions our marker, or a core.hooksPath is not touched', () => {
    const own = createProject({ files: {} });

    git({ cwd: own, args: ['init', '--quiet'] });
    mkdirSync(dirname(hookFile({ root: own })), { recursive: true });

    for (const text of [
      '#!/bin/sh\necho mine\n',
      '#!/bin/sh\n# vulcan:post-commit is mentioned here\n',
    ]) {
      writeFileSync(hookFile({ root: own }), text);
      chmodSync(hookFile({ root: own }), 0o755);

      for (const config of [ON, OFF]) {
        const [skipped] = plan({ root: own, config });

        expect(skipped?.status === SyncStatuses.REMOVED).toBe(false);
        expect(skipped?.status === SyncStatuses.REPLACED).toBe(false);
      }

      expect(plan({ root: own })[0]?.note).toContain('event commit-hook');
      expect(readFileSync(hookFile({ root: own }), 'utf8')).toBe(text);
    }

    const owned = createProject({ files: {} });

    git({ cwd: owned, args: ['init', '--quiet'] });
    git({ cwd: owned, args: ['config', 'core.hooksPath', '.githooks'] });

    const status = CommitHook.stateOf({ root: owned, config: ON, hook: GitHooks.POST_COMMIT });

    expect(status.state).toBe(CommitHookStates.UNWIRED);
    expect(status.note).toContain('core.hooksPath is .githooks');
    expect(plan({ root: owned })[0]?.status).toBe(SyncStatuses.SKIPPED);
    expect(existsSync(join(owned, '.git/hooks/post-commit'))).toBe(false);
  });

  test('the commit-msg hook does not see it, and a second project in the repository does not touch it', () => {
    const root = createProject({ files: { 'sub/package.json': '{}' } });

    git({ cwd: root, args: ['init', '--quiet'] });
    plan({ root })[0]?.apply();

    expect(CommitHook.stateOf({ root, config: ON }).state).toBe(CommitHookStates.OFF);

    const other = CommitHook.stateOf({
      root: join(root, 'sub'),
      config: ON,
      hook: GitHooks.POST_COMMIT,
    });

    expect(other.state).toBe(CommitHookStates.OTHER_PROJECT);
    expect(plan({ root: join(root, 'sub') })[0]?.status).toBe(SyncStatuses.SKIPPED);
  });
});

describe('what the post-commit hook logs', () => {
  test('a commit on a branch that names a flow is logged on it, with the sha; an amend is not', async () => {
    const found = project();
    const { root } = found;
    const id = flow({ root, state: 'doing' });

    git({ cwd: root, args: ['switch', '-q', '-c', `fix/${id}-work`] });
    commit(root);

    const first = head(root);

    await waitForRuns({ runs: found.runs, count: 1 });

    const [line] = commitsOf(root);

    expect(line?.flowId).toBe(id);
    expect(line?.ref).toBe(first);
    expect(line?.source).toBe('git-hook');
    expect(line?.summary).toBe('work');

    commit(root, '--amend');

    const next = await sentinel({ project: found, runs: 2 });

    expect(refsOf(root)).toEqual([first, next]);
  });

  test('a commit logs its subject: the first line only, never the body or the trailers, cut at 200 characters, no control character', async () => {
    const found = project();
    const { root } = found;
    const id = flow({ root, state: 'doing' });
    const long = `${'subject '.repeat(40)}end`;

    git({ cwd: root, args: ['switch', '-q', '-c', `fix/${id}-work`] });
    git({
      cwd: root,
      args: [
        'commit',
        '--quiet',
        '--allow-empty',
        '-m',
        'first line\x1b[31m red',
        '-m',
        'body words',
        '-m',
        'Co-Authored-By: someone',
      ],
    });
    await waitForRuns({ runs: found.runs, count: 1 });
    git({ cwd: root, args: ['commit', '--quiet', '--allow-empty', '-m', long] });
    await waitForRuns({ runs: found.runs, count: 2 });
    git({
      cwd: root,
      args: ['commit', '--quiet', '--allow-empty', '-m', `${'ab '.repeat(66)}😀tail`],
    });
    await waitForRuns({ runs: found.runs, count: 3 });

    const summaries = commitsOf(root).map((event) => {
      return event.summary;
    });

    expect(summaries[2]).toBe(`${'ab '.repeat(66)}😀…`);

    expect(summaries[0]).toBe('first line [31m red');
    expect(summaries[1]).toHaveLength(200);
    expect(summaries[1]?.endsWith('…')).toBe(true);
    expect(JSON.stringify(summaries)).not.toContain('body words');
    expect(JSON.stringify(summaries)).not.toContain('Co-Authored-By');
    expect(summaries.join('')).not.toContain('\x1b');
  });

  test('a branch with no flow in its name takes the one flow that is doing; none or two log nothing', async () => {
    const found = project();
    const { root } = found;

    commit(root);
    await waitForRuns({ runs: found.runs, count: 1 });
    expect(commitsOf(root)).toEqual([]);

    const first = flow({ root, state: 'doing' });
    const one = await sentinel({ project: found, runs: 2 });

    expect(
      commitsOf(root).map((event) => {
        return [event.flowId, event.ref];
      }),
    ).toEqual([[first, one]]);

    flow({ root, state: 'doing' });
    await sentinel({ project: found, runs: 3 });
    expect(refsOf(root)).toEqual([one]);
  });

  test('a flow that is done takes no commit, and the same sha is logged once', async () => {
    const found = project();
    const { root } = found;
    const id = flow({ root, state: 'doing' });

    commit(root);

    const sha = head(root);

    await waitForRuns({ runs: found.runs, count: 1 });

    const args = ['event', 'commit-hook', '--repo', root, '--sha', sha, '--branch', 'main'];

    run({ root, args });
    expect(refsOf(root)).toEqual([sha]);

    run({ root, args: ['flow', 'set', id, 'done'] });
    commit(root);
    await waitForRuns({ runs: found.runs, count: 2 });
    expect(refsOf(root)).toEqual([sha]);
  });

  test('a commit of another repository, an event log that is off and a Claude Code session log nothing', async () => {
    const found = project();
    const { root } = found;

    flow({ root, state: 'doing' });
    commit(root);

    const sha = head(root);

    await waitForRuns({ runs: found.runs, count: 1 });
    git({ cwd: root, args: ['commit', '--quiet', '--allow-empty', '-m', 'again'] });
    await waitForRuns({ runs: found.runs, count: 2 });

    const other = createProject({ files: {} });
    const again = head(root);
    const unseen = 'a'.repeat(40);

    const call = (opts: { repo: string; env?: Record<string, string> }) => {
      return run({
        root,
        args: ['event', 'commit-hook', '--repo', opts.repo, '--sha', unseen, '--branch', ''],
        ...(opts.env === undefined ? {} : { env: opts.env }),
      });
    };

    git({ cwd: other, args: ['init', '--quiet'] });
    call({ repo: other });
    call({ repo: root, env: { CLAUDECODE: '1' } });
    expect(refsOf(root)).toEqual([sha, again]);
    call({ repo: root });
    expect(refsOf(root)).toEqual([sha, again, unseen]);

    const quiet = project({ isLogOn: false });

    flow({ root: quiet.root, state: 'doing' });
    commit(quiet.root);
    await waitForRuns({ runs: quiet.runs, count: 1 });
    expect(commitsOf(quiet.root)).toEqual([]);
  });

  test('the commit that concludes a conflicted merge is logged once', async () => {
    const found = project();
    const { root } = found;

    flow({ root, state: 'doing' });
    save({ root, file: 'x.txt', text: 'base' });
    git({ cwd: root, args: ['switch', '-q', '-c', 'topic'] });
    save({ root, file: 'x.txt', text: 'topic' });
    git({ cwd: root, args: ['switch', '-q', 'main'] });
    save({ root, file: 'x.txt', text: 'main' });
    await waitForRuns({ runs: found.runs, count: 3 });

    const merging = tryGit({ root, args: ['merge', 'topic'] });

    expect(merging.stdout + merging.stderr).toContain('CONFLICT');
    writeFileSync(join(root, 'x.txt'), 'both');
    git({ cwd: root, args: ['add', 'x.txt'] });
    git({ cwd: root, args: ['commit', '--quiet', '--no-edit'] });

    const merged = head(root);

    await waitForRuns({ runs: found.runs, count: 4 });
    expect(commitsOf(root)).toHaveLength(4);
    expect(refsOf(root).at(-1)).toBe(merged);
  });

  test('a rebase, with and without a conflict, and a cherry-pick log nothing', async () => {
    const found = project();
    const { root } = found;

    flow({ root, state: 'doing' });
    save({ root, file: 'x.txt', text: 'base' });
    git({ cwd: root, args: ['switch', '-q', '-c', 'topic'] });
    save({ root, file: 'y.txt', text: 'topic' });
    save({ root, file: 'z.txt', text: 'topic' });
    git({ cwd: root, args: ['switch', '-q', 'main'] });
    save({ root, file: 'y.txt', text: 'main' });
    await waitForRuns({ runs: found.runs, count: 4 });

    const logged = refsOf(root);

    git({ cwd: root, args: ['switch', '-q', 'topic'] });

    const started = tryGit({ root, args: ['rebase', 'main'] });

    expect(started.stdout + started.stderr).toContain('CONFLICT');
    writeFileSync(join(root, 'y.txt'), 'both');
    git({ cwd: root, args: ['add', 'y.txt'] });

    const finished = tryGit({ root, args: ['rebase', '--continue'] });

    expect(finished.code).toBe(0);
    git({ cwd: root, args: ['switch', '-q', 'main'] });
    expect(tryGit({ root, args: ['cherry-pick', 'topic'] }).code).toBe(0);

    const next = await sentinel({ project: found, runs: 5 });

    expect(refsOf(root)).toEqual([...logged, next]);
  });

  test('the command is silent and exits 0 with no --repo, and for a folder that is not a repository', () => {
    const root = createProject({ files: {} });

    for (const args of [
      ['event', 'commit-hook'],
      ['event', 'commit-hook', '--repo', root],
      ['event', 'commit-hook', '--repo', root, '--sha', 'x', '--branch', ''],
    ]) {
      const result = run({ root, args });

      expect(result.code).toBe(0);
      expect(result.stdout + result.stderr).toBe('');
    }
  });
});

describe('the hook never makes a commit wait', () => {
  test('git commit returns long before a slow vulcan finishes, and the line comes afterwards', async () => {
    const found = project({ delay: 4000 });

    flow({ root: found.root, state: 'doing' });

    const started = performance.now();

    commit(found.root);

    const took = performance.now() - started;

    expect(took).toBeLessThan(3000);
    expect(runsOf(found)).toBe(0);
    expect(commitsOf(found.root)).toEqual([]);
    await waitForRuns({ runs: found.runs, count: 1 });
    expect(commitsOf(found.root)).toHaveLength(1);
  });

  test('with no installed vulcan, the commit goes through and the hook prints nothing', () => {
    const root = createProject({ files: {} });

    initRepo({ cwd: root });
    plan({ root })[0]?.apply();

    const result = Bun.spawnSync(['git', 'commit', '--allow-empty', '-m', 'x'], {
      cwd: root,
      env: {
        ...hermeticEnv(),
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });

    expect(result.exitCode).toBe(0);
    expect(result.stderr.toString()).not.toContain('vulcan');
  });
});
