import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CommitHook, CommitHookPlan, CommitHookStates, GitHooks } from '../../commit/index.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { EventLog } from '../../events/index.ts';
import { SyncStatuses } from '../../sync/index.ts';
import { GitTestEnv, git, initRepo } from '../helpers/git-repo.helper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);
setDefaultTimeout(60_000);

const CLI = join(import.meta.dir, '..', '..', 'entry', 'cli.ts');
const ON = VulcanConfigSchema.parse({ events: { postCommit: { use: true } } });
const OFF = VulcanConfigSchema.parse({});

const plan = (opts: { root: string; config?: typeof ON }) =>
  CommitHookPlan.plan({ root: opts.root, config: opts.config ?? ON, hook: GitHooks.POST_COMMIT });
const hookFile = (opts: { root: string }): string => join(opts.root, '.git/hooks/post-commit');
const run = (opts: { root: string; args: string[] }) =>
  runCli({ args: opts.args, cwd: opts.root, env: { ...hermeticEnv(), VULCAN_ACTOR: 'owner-1' } });
const commitsOf = (root: string) =>
  EventLog.read({ dir: join(root, '.agents/local/events') }).events.filter(
    (event) => event.type === 'commit',
  );

const commit = (root: string, ...more: string[]): void => {
  git({ cwd: root, args: ['commit', '--quiet', '--allow-empty', '-m', 'work', ...more] });
};

/** A project in a repository whose installed vulcan is a stub that waits `delay` ms, then runs this checkout's CLI with no output. */
const project = (opts: { delay?: number } = {}): string => {
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
      'node_modules/@venizia/vulcan/package.json': '{}',
      'node_modules/.bin/vulcan': `await Bun.sleep(${opts.delay ?? 0});\nBun.spawnSync([${JSON.stringify(process.execPath)}, ${JSON.stringify(CLI)}, ...Bun.argv.slice(2)], { cwd: process.cwd(), stdout: 'ignore', stderr: 'ignore' });\n`,
    },
  });

  initRepo({ cwd: root });

  const [created] = plan({ root });

  created?.apply();

  return root;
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

/** Runs the installed hook by hand, as git would. */
const spawnHook = (opts: { root: string }): void => {
  Bun.spawnSync([hookFile({ root: opts.root })], { cwd: opts.root, env: hermeticEnv() });
};

/** A git command that may fail, as a conflict does: its exit code, with git's own editor and identity left as the test repository has them. */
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
    code: result.exitCode,
    stderr: result.stderr.toString(),
    stdout: result.stdout.toString(),
  };
};

/** A commit that changes `file`, so two branches can conflict. */
const save = (opts: { root: string; file: string; text: string }): void => {
  writeFileSync(join(opts.root, opts.file), opts.text);
  git({ cwd: opts.root, args: ['add', '-A'] });
  commit(opts.root);
};

const waitForCommits = async (opts: { root: string; count: number }) => {
  for (let tries = 0; tries < 150 && commitsOf(opts.root).length < opts.count; tries++) {
    await Bun.sleep(100);
  }

  return commitsOf(opts.root);
};

const settle = async (): Promise<void> => {
  await Bun.sleep(1500);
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
    expect(plan({ root }).map((action) => action.status)).toEqual([SyncStatuses.UNCHANGED]);
    expect(plan({ root, config: OFF }).map((action) => action.status)).toEqual([
      SyncStatuses.REMOVED,
    ]);
    plan({ root, config: OFF })[0]?.apply();
    expect(existsSync(hookFile({ root }))).toBe(false);
    expect(plan({ root, config: OFF })).toEqual([]);
  });

  test('a hook of yours, or a core.hooksPath, is not touched and is told the line to add', () => {
    const own = createProject({ files: {} });

    git({ cwd: own, args: ['init', '--quiet'] });
    mkdirSync(dirname(hookFile({ root: own })), { recursive: true });
    writeFileSync(hookFile({ root: own }), '#!/bin/sh\necho mine\n');
    chmodSync(hookFile({ root: own }), 0o755);

    const [skipped] = plan({ root: own });

    expect(skipped?.status).toBe(SyncStatuses.SKIPPED);
    expect(skipped?.note).toContain('event commit-hook');
    expect(readFileSync(hookFile({ root: own }), 'utf8')).toBe('#!/bin/sh\necho mine\n');

    const owned = createProject({ files: {} });

    git({ cwd: owned, args: ['init', '--quiet'] });
    git({ cwd: owned, args: ['config', 'core.hooksPath', '.githooks'] });

    const status = CommitHook.stateOf({ root: owned, config: ON, hook: GitHooks.POST_COMMIT });

    expect(status.state).toBe(CommitHookStates.UNWIRED);
    expect(status.note).toContain('core.hooksPath is .githooks');
    expect(plan({ root: owned })[0]?.status).toBe(SyncStatuses.SKIPPED);
    expect(existsSync(join(owned, '.git/hooks/post-commit'))).toBe(false);
  });

  test('the commit-msg hook and this one do not see each other', () => {
    const root = createProject({ files: {} });

    git({ cwd: root, args: ['init', '--quiet'] });
    plan({ root })[0]?.apply();

    expect(CommitHook.stateOf({ root, config: ON }).state).toBe(CommitHookStates.OFF);
  });
});

describe('what the post-commit hook logs', () => {
  test('a commit on a branch that names a flow is logged on it, with the sha, and an amend is not', async () => {
    const root = project();
    const id = flow({ root, state: 'doing' });

    git({ cwd: root, args: ['switch', '-q', '-c', `fix/${id}-work`] });
    commit(root);

    const [line, ...rest] = await waitForCommits({ root, count: 1 });

    expect(rest).toEqual([]);
    expect(line?.flowId).toBe(id);
    expect(line?.ref).toBe(git({ cwd: root, args: ['rev-parse', 'HEAD'] }));
    expect(line?.source).toBe('git-hook');

    commit(root, '--amend');
    await settle();

    expect(commitsOf(root)).toHaveLength(1);
  });

  test('a branch with no flow in its name takes the one flow that is doing; none or two log nothing', async () => {
    const root = project();

    commit(root);
    await settle();
    expect(commitsOf(root)).toEqual([]);

    const first = flow({ root, state: 'doing' });

    commit(root);
    const [logged] = await waitForCommits({ root, count: 1 });

    expect(logged?.flowId).toBe(first);

    flow({ root, state: 'doing' });
    commit(root);
    await settle();
    expect(commitsOf(root)).toHaveLength(1);
  });

  test('a flow that is done takes no commit, and the same sha is logged once', async () => {
    const root = project();
    const id = flow({ root, state: 'doing' });

    commit(root);
    await waitForCommits({ root, count: 1 });
    spawnHook({ root });
    await settle();
    expect(commitsOf(root)).toHaveLength(1);

    run({ root, args: ['flow', 'set', id, 'done'] });
    commit(root);
    await settle();
    expect(commitsOf(root)).toHaveLength(1);
  });

  test('the commit that concludes a conflicted merge is logged once', async () => {
    const root = project();

    flow({ root, state: 'doing' });
    git({ cwd: root, args: ['branch', '-M', 'main'] });
    save({ root, file: 'x.txt', text: 'base' });
    git({ cwd: root, args: ['switch', '-q', '-c', 'topic'] });
    save({ root, file: 'x.txt', text: 'topic' });
    git({ cwd: root, args: ['switch', '-q', 'main'] });
    save({ root, file: 'x.txt', text: 'main' });
    await waitForCommits({ root, count: 3 });

    expect(tryGit({ root, args: ['merge', 'topic'] }).code).not.toBe(0);
    writeFileSync(join(root, 'x.txt'), 'both');
    git({ cwd: root, args: ['add', '-A'] });
    git({ cwd: root, args: ['commit', '--quiet', '--no-edit'] });
    await waitForCommits({ root, count: 4 });
    await settle();

    expect(commitsOf(root)).toHaveLength(4);
  });

  test('a rebase, with and without a conflict, and a cherry-pick log nothing', async () => {
    const root = project();

    flow({ root, state: 'doing' });
    git({ cwd: root, args: ['branch', '-M', 'main'] });
    save({ root, file: 'x.txt', text: 'base' });
    git({ cwd: root, args: ['switch', '-q', '-c', 'topic'] });
    save({ root, file: 'y.txt', text: 'topic' });
    save({ root, file: 'z.txt', text: 'topic' });
    git({ cwd: root, args: ['switch', '-q', 'main'] });
    save({ root, file: 'y.txt', text: 'main' });
    await waitForCommits({ root, count: 5 });

    git({ cwd: root, args: ['switch', '-q', 'topic'] });
    const started = tryGit({ root, args: ['rebase', 'main'] });

    expect(started.stdout + started.stderr).toContain('CONFLICT');
    writeFileSync(join(root, 'y.txt'), 'both');
    git({ cwd: root, args: ['add', '-A'] });
    const finished = tryGit({ root, args: ['rebase', '--continue'] });

    expect(finished.stderr).toBe('');
    expect(finished.code).toBe(0);
    git({ cwd: root, args: ['switch', '-q', 'main'] });
    expect(tryGit({ root, args: ['cherry-pick', 'topic'] }).code).toBe(0);
    await settle();

    expect(commitsOf(root)).toHaveLength(5);
  });

  test('a commit in another repository than the project is not logged', async () => {
    const root = project();

    flow({ root, state: 'doing' });
    commit(root);
    await waitForCommits({ root, count: 1 });

    const other = createProject({ files: {} });

    git({ cwd: other, args: ['init', '--quiet'] });
    run({ root, args: ['event', 'commit-hook', '--repo', other] });
    await settle();
    expect(commitsOf(root)).toHaveLength(1);
  });

  test('the command is silent and exits 0 with no --repo, and for a folder that is not a repository', () => {
    const root = createProject({ files: {} });

    for (const args of [
      ['event', 'commit-hook'],
      ['event', 'commit-hook', '--repo', root],
    ]) {
      const result = run({ root, args });

      expect(result.code).toBe(0);
      expect(result.stdout + result.stderr).toBe('');
    }
  });
});

describe('the hook never makes a commit wait', () => {
  test('git commit returns long before a slow vulcan finishes, and the line comes afterwards', async () => {
    const root = project({ delay: 4000 });

    flow({ root, state: 'doing' });

    const started = performance.now();

    commit(root);

    const took = performance.now() - started;

    expect(took).toBeLessThan(3000);
    expect(commitsOf(root)).toEqual([]);
    const result2 = await waitForCommits({ root, count: 1 });
    expect(result2).toHaveLength(1);
  });

  test('with no bun on the path, or no installed vulcan, the commit goes through and prints nothing', () => {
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
