import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { ProjectLayout } from '../../common/index.ts';
import { GitQueries } from '../../hooks/git-queries.ts';
import { GitReader } from '../../local/git-reader.ts';
import { LocalAutoClean } from '../../local/auto-clean.ts';
import { DoctorRunner } from '../../doctor/index.ts';
import { SocketWarning } from '../doctor/socket-warning.helper.ts';
import { CleanScopes, LocalClean, LocalConstants, LocalScan } from '../../local/index.ts';
import { WorktreeReader } from '../../local/worktree-reader.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { EventRows } from '../helpers/event-rows.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const CONFIG =
  "export default { project: { name: 'acme' }, agent: { rules: { 'V-W02-001': 'on-user-word' } } };\n";

const DAY = 24 * 60 * 60 * 1000;

const git = (opts: { cwd: string; args: string[] }): string => {
  const result = Bun.spawnSync(['git', ...opts.args], {
    cwd: opts.cwd,
    env: GitQueries.environment(),
  });

  expect(result.exitCode, `git ${opts.args.join(' ')}: ${result.stderr.toString()}`).toBe(0);

  return result.stdout.toString();
};

/** A git project with the local workspace, on develop with one commit. */
const repository = (): string => {
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts': CONFIG,
      '.gitignore': '.agents/local/\n',
      'package.json': '{}',
    },
  });

  for (const name of ['worktrees', 'clones', 'cache', 'reports', 'prototypes']) {
    mkdirSync(join(root, '.agents/local', name), { recursive: true });
  }

  mkdirSync(join(root, '.agents/tmp'), { recursive: true });

  git({ cwd: root, args: ['init', '-q', '-b', 'develop'] });
  git({ cwd: root, args: ['config', 'user.email', 'a@example.com'] });
  git({ cwd: root, args: ['config', 'user.name', 'a'] });
  git({ cwd: root, args: ['add', '.'] });
  git({ cwd: root, args: ['commit', '-q', '-m', 'init'] });

  return root;
};

/** The folder a path of the scan is relative to: the scratch folder `.agents/tmp` for `tmp/...`, else `.agents/local`. */
const anchorOf = (opts: { root: string; path: string }): string => {
  return opts.path === 'tmp' || opts.path.startsWith('tmp/')
    ? join(opts.root, '.agents')
    : join(opts.root, '.agents/local');
};

const file = (opts: { root: string; path: string; text?: string; ageDays?: number }): void => {
  const target = join(anchorOf(opts), opts.path);

  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, opts.text ?? 'x');

  if (opts.ageDays !== undefined) {
    const then = new Date(Date.now() - opts.ageDays * DAY);
    const local = anchorOf(opts);

    utimesSync(target, then, then);

    // The age of an item is its newest change anywhere inside it: its folders get the date too.
    for (let folder = join(target, '..'); dirname(folder) !== local; folder = dirname(folder)) {
      utimesSync(folder, then, then);
    }
  }
};

/**
 * A worktree on a new branch. `commit` adds a commit of its own; `merged` also merges the branch into the root's
 * branch with a merge commit, the way a pull request lands. A branch with no commit of its own is never merged.
 */
const worktree = (opts: {
  root: string;
  name: string;
  commit?: boolean;
  merged?: boolean;
}): void => {
  git({
    cwd: opts.root,
    args: ['worktree', 'add', '-q', join('.agents/local/worktrees', opts.name), '-b', opts.name],
  });

  if (opts.commit === true || opts.merged === true) {
    const inside = join(opts.root, '.agents/local/worktrees', opts.name);

    writeFileSync(join(inside, `${opts.name}.txt`), 'new');
    git({ cwd: inside, args: ['add', '.'] });
    git({ cwd: inside, args: ['commit', '-q', '-m', 'work'] });
  }

  if (opts.merged === true) {
    git({
      cwd: opts.root,
      args: ['merge', '-q', '--no-ff', '-m', `merge ${opts.name}`, opts.name],
    });
  }
};

const names = (opts: { entries: { scope: string; name: string }[] }): string[] => {
  return opts.entries
    .map((entry) => {
      return `${entry.scope}/${entry.name}`;
    })
    .sort();
};

describe('LocalScan.scan', () => {
  test('lists children with size and age, marks tmp older than a day stale, skips .gitkeep', () => {
    const root = repository();

    file({ root, path: 'tmp/fresh/a.txt', text: 'hello' });
    file({ root, path: 'tmp/old/a.txt', text: 'hello', ageDays: 3 });
    utimesSync(
      join(root, '.agents/tmp/old'),
      new Date(Date.now() - 3 * DAY),
      new Date(Date.now() - 3 * DAY),
    );
    file({ root, path: 'tmp/.gitkeep', text: '' });
    file({ root, path: 'clones/r/x.txt', ageDays: 20 });
    utimesSync(
      join(root, '.agents/local/clones/r'),
      new Date(Date.now() - 20 * DAY),
      new Date(Date.now() - 20 * DAY),
    );

    const entries = LocalScan.scan({ root });
    const state = Object.fromEntries(
      entries.map((entry) => {
        return [`${entry.scope}/${entry.name}`, entry.state];
      }),
    );

    expect(state).toEqual({ 'tmp/fresh': 'ok', 'tmp/old': 'stale', 'clones/r': 'stale' });
    expect(
      entries.find((entry) => {
        return entry.name === 'fresh';
      })?.bytes,
    ).toBe(5);
  });

  test('classifies worktrees: merged, unmerged, gone, orphan', () => {
    const root = repository();

    worktree({ root, name: 'merged-one', merged: true });
    worktree({ root, name: 'unmerged-one', commit: true });
    worktree({ root, name: 'gone-one' });
    git({ cwd: root, args: ['update-ref', '-d', 'refs/heads/gone-one'] });
    mkdirSync(join(root, '.agents/local/worktrees/orphan-one'));

    const state = Object.fromEntries(
      LocalScan.scan({ root })
        .filter((entry) => {
          return entry.scope === 'worktrees';
        })
        .map((entry) => {
          return [entry.name, [entry.state, entry.removable]];
        }),
    );

    expect(state).toEqual({
      'merged-one': ['merged', true],
      'unmerged-one': ['unmerged', false],
      'gone-one': ['gone', false],
      'orphan-one': ['orphan', true],
    });
  });

  test('a merged worktree with uncommitted or untracked files is dirty and never removable', () => {
    const root = repository();

    worktree({ root, name: 'merged-clean', merged: true });
    worktree({ root, name: 'merged-dirty', merged: true });
    worktree({ root, name: 'merged-untracked', merged: true });
    writeFileSync(join(root, '.agents/local/worktrees/merged-dirty/a.txt'), 'edited');
    writeFileSync(join(root, '.agents/local/worktrees/merged-untracked/new.txt'), 'new');

    const state = Object.fromEntries(
      LocalScan.scan({ root }).map((entry) => {
        return [entry.name, [entry.state, entry.removable]];
      }),
    );

    expect(state).toEqual({
      'merged-clean': ['merged', true],
      'merged-dirty': ['dirty', false],
      'merged-untracked': ['dirty', false],
    });

    const result = LocalClean.run({ root, plan: LocalClean.plan({ root, scopes: ['worktrees'] }) });

    expect(names({ entries: result.removed })).toEqual(['worktrees/merged-clean']);
    expect(readFileSync(join(root, '.agents/local/worktrees/merged-dirty/a.txt'), 'utf8')).toBe(
      'edited',
    );
  });

  test('age is the newest change anywhere inside an item, not the folder own time', () => {
    const root = repository();

    file({ root, path: 'tmp/long-task/deep/out.log', text: 'still writing' });
    utimesSync(
      join(root, '.agents/tmp/long-task'),
      new Date(Date.now() - 5 * DAY),
      new Date(Date.now() - 5 * DAY),
    );

    const [entry] = LocalScan.scan({ root }).filter((item) => {
      return item.name === 'long-task';
    });

    expect(entry?.state).toBe('ok');
  });

  test('a symlinked .agents/local is not scanned', () => {
    const root = createProject({ files: {} });
    const outside = createProject({ files: { 'tmp/a.txt': 'x' } });

    mkdirSync(join(root, '.agents'), { recursive: true });
    symlinkSync(outside, join(root, '.agents/local'));

    expect(LocalScan.scan({ root })).toEqual([]);
  });
});

describe('a link can never move clean out of the project', () => {
  test('a symlinked .agents is not trusted: nothing is scanned, nothing outside is removed', () => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const outside = createProject({ files: { 'local/tmp/x/keep.txt': 'precious' } });

    symlinkSync(outside, join(root, '.agents'));

    expect(LocalScan.localRootOf({ root })).toBeUndefined();
    expect(LocalScan.scan({ root })).toEqual([]);
    expect(LocalScan.isInside({ root, path: join(root, '.agents/tmp/x') })).toBe(false);

    const entry = {
      scope: 'tmp',
      name: 'x',
      where: 'tmp/x',
      path: join(root, '.agents/tmp/x'),
      bytes: 1,
      ageMs: 0,
      newestAt: 0,
      state: 'ok',
      removable: true,
      isSymlink: false,
      registered: false,
      note: '',
    };
    const result = LocalClean.run({ root, plan: { remove: [entry], keep: [] } });

    expect(result.removed).toEqual([]);
    expect(readFileSync(join(outside, 'local/tmp/x/keep.txt'), 'utf8')).toBe('precious');
  });

  test('.agents/local resolves inside the project to be trusted, and only then', () => {
    const root = repository();

    expect(LocalScan.localRootOf({ root })?.endsWith('/.agents/local')).toBe(true);
    expect(LocalScan.localRootOf({ root: createProject({ files: {} }) })).toBeUndefined();
  });

  test('a scope folder that is a file, or a link, is skipped without throwing, in clean and in doctor', async () => {
    const root = repository();
    const outside = createProject({ files: { 'a.txt': 'x' } });

    rmSync(join(root, '.agents/tmp'), { recursive: true });
    writeFileSync(join(root, '.agents/tmp'), 'not a folder');
    rmSync(join(root, '.agents/local/clones'), { recursive: true });
    symlinkSync(outside, join(root, '.agents/local/clones'));

    expect(() => {
      return LocalScan.scan({ root });
    }).not.toThrow();
    expect(
      LocalScan.scan({ root }).filter((entry) => {
        return ['tmp', 'clones'].includes(entry.scope);
      }),
    ).toEqual([]);
    expect(() => {
      return DoctorRunner.runWarnings({ root });
    }).not.toThrow();
    const result = await DoctorRunner.runNotes({ root });
    expect(
      result.filter((entry) => {
        return entry.file === '.agents/local';
      }),
    ).toEqual([]);
  });
});

describe('WorktreeReader.parseWorktreeList', () => {
  test('reads NUL separated records, a path with a line break whole', () => {
    const output =
      [
        [
          'worktree /repo',
          'HEAD 1111111111111111111111111111111111111111',
          'branch refs/heads/develop',
        ].join('\0'),
        [
          'worktree /repo/.agents/local/worktrees/odd\nname',
          'HEAD 2222222222222222222222222222222222222222',
          'branch refs/heads/odd',
        ].join('\0'),
        [
          'worktree /repo/.agents/local/worktrees/loose',
          'HEAD 3333333333333333333333333333333333333333',
          'detached',
        ].join('\0'),
      ].join('\0\0') + '\0\0';
    const map = WorktreeReader.parseWorktreeList({ output });

    expect(map.get('/repo/.agents/local/worktrees/odd\nname')?.branch).toBe('odd');
    expect(map.get('/repo/.agents/local/worktrees/loose')).toEqual({
      branch: undefined,
      head: '3333333333333333333333333333333333333333',
    });
    expect(map.get('/repo')?.branch).toBe('develop');
  });
});

describe('LocalClean.plan and runClean', () => {
  test('--all takes tmp, worktrees, clones and cache, never reports, prototypes or the profile; they must be named', () => {
    const root = repository();

    for (const path of [
      'tmp/a/x',
      'clones/c/x',
      'cache/k/x',
      'reports/r.md',
      'prototypes/p.html',
      'profile.json',
    ]) {
      file({ root, path });
    }

    const all = LocalClean.plan({
      root,
      scopes: ['tmp', 'worktrees', 'clones', 'cache'],
      includeFresh: true,
    });

    expect(names({ entries: all.remove })).toEqual(['cache/k', 'clones/c', 'tmp/a']);

    const named = LocalClean.plan({ root, scopes: ['reports', 'prototypes', 'profile'] });

    expect(names({ entries: named.remove })).toEqual([
      'profile/profile.json',
      'prototypes/p.html',
      'reports/r.md',
    ]);
  });

  test('removes a merged and an empty orphan worktree, keeps an unmerged and a gone one', () => {
    const root = repository();

    worktree({ root, name: 'merged-one', merged: true });
    worktree({ root, name: 'unmerged-one', commit: true });
    worktree({ root, name: 'gone-one' });
    git({ cwd: root, args: ['update-ref', '-d', 'refs/heads/gone-one'] });
    mkdirSync(join(root, '.agents/local/worktrees/orphan-one'));

    const plan = LocalClean.plan({ root, scopes: ['worktrees'] });

    expect(names({ entries: plan.keep })).toEqual(['worktrees/gone-one', 'worktrees/unmerged-one']);

    const result = LocalClean.run({ root, plan });

    expect(result.failed).toEqual([]);
    expect(names({ entries: result.removed })).toEqual([
      'worktrees/merged-one',
      'worktrees/orphan-one',
    ]);
    expect(existsSync(join(root, '.agents/local/worktrees/merged-one'))).toBe(false);
    expect(existsSync(join(root, '.agents/local/worktrees/unmerged-one'))).toBe(true);

    const listed = git({ cwd: root, args: ['worktree', 'list', '--porcelain'] });

    expect(listed).toContain('/worktrees/unmerged-one');
    expect(listed).not.toContain('/worktrees/merged-one');
    expect(listed).toContain('/worktrees/gone-one');
  });

  test('a symlink in a scope is unlinked, its target is never followed or touched', () => {
    const root = repository();
    const outside = createProject({ files: { 'keep.txt': 'precious' } });

    symlinkSync(outside, join(root, '.agents/tmp/link'));

    const plan = LocalClean.plan({ root, scopes: ['tmp'], includeFresh: true });
    const result = LocalClean.run({ root, plan });

    expect(result.removed).toHaveLength(1);
    expect(existsSync(join(root, '.agents/tmp/link'))).toBe(false);
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('precious');
  });

  test('a path outside .agents/local/ is refused even if a plan names it', () => {
    const root = repository();
    const outside = createProject({ files: { 'keep.txt': 'precious' } });

    expect(LocalScan.isInside({ root, path: join(outside, 'keep.txt') })).toBe(false);
    expect(LocalScan.isInside({ root, path: join(root, 'package.json') })).toBe(false);
    expect(LocalScan.isInside({ root, path: join(root, '.agents/tmp/a') })).toBe(true);

    const entry = {
      scope: 'tmp',
      name: 'x',
      where: 'tmp/x',
      path: join(outside, 'keep.txt'),
      bytes: 1,
      ageMs: 0,
      newestAt: 0,
      state: 'ok',
      removable: true,
      isSymlink: false,
      registered: false,
      note: '',
    };
    const result = LocalClean.run({ root, plan: { remove: [entry], keep: [] } });

    expect(result.removed).toEqual([]);
    expect(result.failed[0]?.error).toContain('not inside .agents/local');
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('precious');
  });
});

describe('vulcan project clean', () => {
  test('a stale item written after the plan is kept, and an unchanged one still goes', () => {
    const root = repository();

    file({ root, path: 'tmp/late/a.txt', ageDays: 3 });
    file({ root, path: 'tmp/still/a.txt', ageDays: 3 });
    const plan = LocalClean.plan({ root, scopes: ['tmp'] });

    writeFileSync(join(root, '.agents/tmp/late/new.txt'), 'written after the plan');
    const result = LocalClean.run({ root, plan });

    expect(names({ entries: result.removed })).toEqual(['tmp/still']);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]?.error).toBe('changed since it was listed: kept');
    expect(readFileSync(join(root, '.agents/tmp/late/new.txt'), 'utf8')).toBe(
      'written after the plan',
    );
    expect(existsSync(join(root, '.agents/tmp/still'))).toBe(false);
    expect(
      readdirSync(join(root, '.agents/tmp')).some((name) => {
        return name.includes('.vulcan-removing');
      }),
    ).toBe(false);
  });

  test('a leftover aside directory keeps the item and the other items still go', () => {
    const root = repository();

    file({ root, path: 'tmp/job/a.txt', ageDays: 3 });
    file({ root, path: 'tmp/other/a.txt', ageDays: 3 });
    const plan = LocalClean.plan({ root, scopes: ['tmp'] });
    const aside = join(root, '.agents/tmp/.job.vulcan-removing');

    mkdirSync(join(aside, 'nested'), { recursive: true });
    writeFileSync(join(aside, 'nested', 'keep.txt'), 'keep');
    const result = LocalClean.run({ root, plan });

    expect(names({ entries: result.removed })).toEqual(['tmp/other']);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]?.error).toContain('.vulcan-removing leftover is in the way');
    expect(readFileSync(join(aside, 'nested', 'keep.txt'), 'utf8')).toBe('keep');
    expect(readFileSync(join(root, '.agents/tmp/job/a.txt'), 'utf8')).toBe('x');
    expect(existsSync(join(root, '.agents/tmp/other'))).toBe(false);
  });

  test('is a dry run by default: it lists, and removes nothing', () => {
    const root = repository();

    file({ root, path: 'tmp/job/a.txt', text: 'hello', ageDays: 3 });

    const result = runCli({ args: ['project', 'clean'], cwd: root });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('dry run');
    expect(result.stderr).toContain('tmp/job');
    expect(result.stderr).toContain('would remove 1 item(s)');
    expect(existsSync(join(root, '.agents/tmp/job'))).toBe(true);
  });

  test('--yes removes the default scope (tmp) and leaves the other scopes', () => {
    const root = repository();

    file({ root, path: 'tmp/job/a.txt', ageDays: 3 });
    file({ root, path: 'cache/k/a.txt' });
    file({ root, path: 'reports/r.md' });

    const result = runCli({ args: ['project', 'clean', '--yes'], cwd: root });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('removed 1 item(s)');
    expect(existsSync(join(root, '.agents/tmp/job'))).toBe(false);
    expect(existsSync(join(root, '.agents/local/cache/k'))).toBe(true);
    expect(existsSync(join(root, '.agents/local/reports/r.md'))).toBe(true);
  });

  test('by default only stale items go: a fresh one is kept with the reason, and --include-fresh takes it', () => {
    const root = repository();

    file({ root, path: 'tmp/old/a.txt', ageDays: 3 });
    file({ root, path: 'tmp/live/a.txt' });
    file({ root, path: 'clones/recent/a.txt', ageDays: 3 });
    file({ root, path: 'clones/old/a.txt', ageDays: 20 });

    const plan = LocalClean.plan({ root, scopes: ['tmp', 'clones'] });

    expect(names({ entries: plan.remove })).toEqual(['clones/old', 'tmp/old']);
    expect(names({ entries: plan.keep })).toEqual(['clones/recent', 'tmp/live']);
    expect(
      plan.keep.map((entry) => {
        return entry.note;
      }),
    ).toEqual([
      'fresh (0m): may be in use; --include-fresh removes it',
      'fresh (3d): may be in use; --include-fresh removes it',
    ]);

    const everything = LocalClean.plan({ root, scopes: ['tmp', 'clones'], includeFresh: true });

    expect(names({ entries: everything.remove })).toEqual([
      'clones/old',
      'clones/recent',
      'tmp/live',
      'tmp/old',
    ]);
  });

  test('a git clone with local work is kept by --clones --yes and --all --yes --include-fresh', () => {
    const root = repository();
    const clone = join(root, '.agents/local/clones/work');

    git({ cwd: root, args: ['clone', '-q', root, clone] });
    writeFileSync(join(clone, 'local.txt'), 'local work');

    // Age every file: the entry's age is its newest change anywhere inside it, not its folder's own time.
    const then = new Date(Date.now() - 20 * DAY);

    const age = (path: string): void => {
      utimesSync(path, then, then);

      if (statSync(path).isDirectory()) {
        const entryNames = readdirSync(path);

        for (const name of entryNames) {
          age(join(path, name));
        }
      }
    };

    age(clone);

    const cases: { scopes: string[]; includeFresh: boolean }[] = [
      { scopes: ['clones'], includeFresh: false },
      { scopes: ['tmp', 'worktrees', 'clones', 'cache'], includeFresh: true },
    ];

    for (const { scopes, includeFresh } of cases) {
      const plan = LocalClean.plan({ root, scopes, includeFresh });

      expect(names({ entries: plan.remove })).not.toContain('clones/work');
      expect(names({ entries: plan.keep })).toContain('clones/work');
      expect(
        plan.keep.find((entry) => {
          return entry.where === 'clones/work';
        })?.note,
      ).toContain('check it, then remove it by hand');
    }

    for (const args of [
      ['project', 'clean', '--clones', '--yes'],
      ['project', 'clean', '--all', '--yes', '--include-fresh'],
    ]) {
      const cli = runCli({ args, cwd: root });

      expect(cli.code, args.join(' ')).toBe(0);
      expect(readFileSync(join(clone, 'local.txt'), 'utf8')).toBe('local work');
    }
  });

  test("Claude Code's task folder is never removed, stale or not, with or without the flag", () => {
    const root = repository();

    file({ root, path: 'tmp/claude-1000/tasks/out.txt', ageDays: 9 });
    file({ root, path: 'tmp/b945/x' });
    file({ root, path: 'cache/atlas/x' });

    for (const includeFresh of [false, true]) {
      const plan = LocalClean.plan({ root, scopes: ['tmp', 'cache'], includeFresh });

      expect(
        names({ entries: plan.keep }).filter((name) => {
          return name.includes('claude-');
        }),
      ).toEqual(['tmp/claude-1000']);
      expect(
        names({ entries: plan.remove }).filter((name) => {
          return name.includes('claude-');
        }),
      ).toEqual([]);
    }

    const result = runCli({
      args: ['project', 'clean', '--all', '--include-fresh', '--yes'],
      cwd: root,
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('in use');
    expect(existsSync(join(root, '.agents/tmp/claude-1000/tasks/out.txt'))).toBe(true);
    expect(existsSync(join(root, '.agents/tmp/b945'))).toBe(false);
    expect(existsSync(join(root, '.agents/local/cache/atlas'))).toBe(false);
  });

  test('vulcan project clean --yes leaves a fresh item and says why; --include-fresh --yes takes it', () => {
    const root = repository();

    file({ root, path: 'tmp/live/a.txt' });

    const kept = runCli({ args: ['project', 'clean', '--yes'], cwd: root });

    expect(kept.code).toBe(0);
    expect(kept.stderr).toContain('kept tmp/live');
    expect(kept.stderr).toContain('--include-fresh');
    expect(existsSync(join(root, '.agents/tmp/live'))).toBe(true);

    const taken = runCli({ args: ['project', 'clean', '--include-fresh', '--yes'], cwd: root });

    expect(taken.code).toBe(0);
    expect(taken.stderr).toContain('removed 1 item(s)');
    expect(existsSync(join(root, '.agents/tmp/live'))).toBe(false);
  });

  test('--all --yes sweeps what can be recreated and keeps reports; --reports names them', () => {
    const root = repository();

    file({ root, path: 'tmp/a/x', ageDays: 3 });
    file({ root, path: 'cache/k/x' });
    file({ root, path: 'reports/r.md' });

    expect(runCli({ args: ['project', 'clean', '--all', '--yes'], cwd: root }).code).toBe(0);
    expect(existsSync(join(root, '.agents/local/cache/k'))).toBe(false);
    expect(existsSync(join(root, '.agents/local/reports/r.md'))).toBe(true);
    expect(runCli({ args: ['project', 'clean', '--reports', '--yes'], cwd: root }).code).toBe(0);
    expect(existsSync(join(root, '.agents/local/reports/r.md'))).toBe(false);
  });

  test('says what is kept and why, and refuses an unknown flag', () => {
    const root = repository();

    worktree({ root, name: 'busy', commit: true });

    const kept = runCli({ args: ['project', 'clean', '--worktrees', '--yes'], cwd: root });

    expect(kept.stderr).toContain('kept worktrees/busy');
    expect(kept.stderr).toContain('not merged');
    expect(existsSync(join(root, '.agents/local/worktrees/busy'))).toBe(true);
    expect(runCli({ args: ['project', 'clean', '--everything'], cwd: root }).code).not.toBe(0);
  });

  test('with nothing there it says so', () => {
    const root = repository();
    const result = runCli({ args: ['project', 'clean'], cwd: root });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('nothing to remove');
  });
});

describe('doctor and what an agent left behind', () => {
  test('warns about stale tmp, a merged worktree and an old clone, each with the command', async () => {
    const root = repository();

    file({ root, path: 'tmp/old/a.txt', ageDays: 3 });
    utimesSync(
      join(root, '.agents/tmp/old'),
      new Date(Date.now() - 3 * DAY),
      new Date(Date.now() - 3 * DAY),
    );
    worktree({ root, name: 'done', merged: true });

    const result2 = await DoctorRunner.runWarnings({ root });
    const result = SocketWarning.without({ warnings: result2 });
    const warnings = result.filter((entry) => {
      return entry.file.startsWith('.agents/local');
    });

    expect(
      warnings.map((entry) => {
        return entry.file;
      }),
    ).toEqual(['.agents/local']);
    expect(warnings[0].message).toContain('2 entries have outlived their use');
    expect(warnings[0].message).toContain('1 stale in tmp, 1 merged in worktrees');
    expect(warnings[0].message).toContain('run: vulcan project clean --tmp --worktrees --yes');
  });

  test('forty stale entries are one warning with the count and the command, not forty lines', async () => {
    const root = repository();

    for (let index = 0; index < 40; index++) {
      file({ root, path: `tmp/old-${index}/a.txt`, ageDays: 3 });
      utimesSync(
        join(root, `.agents/tmp/old-${index}`),
        new Date(Date.now() - 3 * DAY),
        new Date(Date.now() - 3 * DAY),
      );
    }

    const result = await DoctorRunner.runWarnings({ root });
    const warnings = SocketWarning.without({ warnings: result }).filter((entry) => {
      return entry.file.startsWith('.agents/local');
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('40 entries have outlived their use');
    expect(warnings[0].message).toContain('40 stale in tmp');
    expect(warnings[0].message).toContain('vulcan project clean --tmp --yes');
  });

  test('forty entries it does not know are one warning that names the first ten', async () => {
    const root = repository();

    for (let index = 0; index < 40; index++) {
      file({ root, path: `scratch-${String(index).padStart(2, '0')}.txt`, text: 'x' });
    }

    const result = await DoctorRunner.runWarnings({ root });
    const warnings = result.filter((entry) => {
      return entry.message.includes('VULCAN knows');
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('40 entries are not ones VULCAN knows');
    expect(warnings[0].message).toContain('scratch-09.txt');
    expect(warnings[0].message).not.toContain('scratch-10.txt');
    expect(warnings[0].message).toContain('and 30 more');
  });

  test('is quiet about fresh tmp and an unmerged worktree', async () => {
    const root = repository();

    file({ root, path: 'tmp/fresh/a.txt' });
    worktree({ root, name: 'busy', commit: true });

    const result2 = await DoctorRunner.runWarnings({ root });
    const result = SocketWarning.without({ warnings: result2 });
    expect(
      result.filter((entry) => {
        return entry.file.startsWith('.agents/local');
      }),
    ).toEqual([]);
  });
});

describe("the layout: on-demand folders, release candidates, events and a browser's scratch folders", () => {
  const HOUR = 60 * 60 * 1000;

  const tagged = (opts: { root: string; version: string }): void => {
    git({ cwd: opts.root, args: ['tag', `v${opts.version}`] });
  };

  const old = (opts: { root: string; path: string; hours: number }): void => {
    const target = join(opts.root, '.agents/local', opts.path);
    const then = new Date(Date.now() - opts.hours * HOUR);

    utimesSync(join(target, 'SingletonSocket'), then, then);
    utimesSync(target, then, then);
  };

  const chrome = (opts: { root: string; name: string; hours: number }): void => {
    file({ root: opts.root, path: `${opts.name}/SingletonSocket`, text: 's' });
    old({ root: opts.root, path: opts.name, hours: opts.hours });
  };

  test('agents, events, release-candidates and secrets are layout folders that sync does not create', () => {
    const layoutNames = ProjectLayout.LOCAL_LAYOUT.map((entry) => {
      return entry.name;
    });

    expect(layoutNames).toEqual(
      expect.arrayContaining(['agents', 'events', 'release-candidates', 'secrets']),
    );
    expect(
      ProjectLayout.LOCAL_LAYOUT.filter((entry) => {
        return 'onDemand' in entry;
      }).map((entry) => {
        return entry.name;
      }),
    ).toEqual(['agents', 'events', 'release-candidates', 'secrets']);
  });

  test('a release candidate is removable once its version is tagged, kept until then, and never in --all', () => {
    const root = repository();

    file({ root, path: 'release-candidates/0.4.6/a.txt' });
    file({ root, path: 'release-candidates/0.4.7/a.txt' });
    tagged({ root, version: '0.4.6' });

    const entries = LocalScan.scan({ root }).filter((entry) => {
      return entry.scope === 'release-candidates';
    });
    const byName = Object.fromEntries(
      entries.map((entry) => {
        return [entry.name, entry];
      }),
    );

    expect(byName['0.4.6']).toMatchObject({ state: 'shipped', removable: true });
    expect(byName['0.4.7']).toMatchObject({ state: 'ok', removable: false });
    expect(byName['0.4.7'].note).toContain('not tagged yet');
    expect(
      LocalClean.plan({ root, scopes: ['tmp', 'worktrees', 'clones', 'cache'] }).remove,
    ).toEqual([]);

    const dry = runCli({ args: ['project', 'clean', '--release-candidates'], cwd: root });

    expect(dry.stderr).toContain('release-candidates/0.4.6');
    expect(dry.stderr).toContain('kept release-candidates/0.4.7');
    expect(existsSync(join(root, '.agents/local/release-candidates/0.4.6'))).toBe(true);

    expect(
      runCli({ args: ['project', 'clean', '--release-candidates', '--yes'], cwd: root }).code,
    ).toBe(0);
    expect(existsSync(join(root, '.agents/local/release-candidates/0.4.6'))).toBe(false);
    expect(existsSync(join(root, '.agents/local/release-candidates/0.4.7'))).toBe(true);
  });

  test('a tag without the v counts, and doctor says a shipped candidate can go', async () => {
    const root = repository();

    file({ root, path: 'release-candidates/1.0.0/a.txt' });
    git({ cwd: root, args: ['tag', '1.0.0'] });

    const result = await DoctorRunner.runWarnings({ root });
    const warnings = result.filter((entry) => {
      return entry.file.includes('release-candidates');
    });

    expect(warnings).toHaveLength(0);

    const folded = result.filter((entry) => {
      return entry.message.includes('shipped in release-candidates');
    });

    expect(folded).toHaveLength(1);
    expect(folded[0].file).toBe('.agents/local');
    expect(folded[0].message).toContain('vulcan project clean --release-candidates --yes');
  });

  test('only a version can be a release candidate, and only a tag of that exact name ships it', () => {
    const root = repository();

    git({ cwd: root, args: ['tag', '1.0.0'] });
    git({ cwd: root, args: ['tag', 'v2.0.0-rc.1'] });

    for (const name of [
      '1.0.0',
      '1.0.0~0',
      '1.0.0^',
      'v2.0.0-rc.1',
      'latest',
      '1.0',
      'HEAD',
      'v1.0.0',
    ]) {
      file({ root, path: `release-candidates/${name}/a.txt` });
    }

    const byName = Object.fromEntries(
      LocalScan.scan({ root })
        .filter((entry) => {
          return entry.scope === 'release-candidates';
        })
        .map((entry) => {
          return [entry.name, entry];
        }),
    );

    // v1.0.0 has no tag of its own, but 1.0.0 does: either spelling of the version names the same release.
    expect(
      Object.entries(byName)
        .filter(([, entry]) => {
          return entry.removable;
        })
        .map(([name]) => {
          return name;
        })
        .sort(),
    ).toEqual(['1.0.0', 'v1.0.0', 'v2.0.0-rc.1']);

    for (const name of ['1.0.0~0', '1.0.0^', 'latest', '1.0', 'HEAD']) {
      expect(byName[name], name).toMatchObject({ state: 'ok', removable: false });
      expect(byName[name].note, name).toContain('is not a version');
    }

    runCli({ args: ['project', 'clean', '--release-candidates', '--yes'], cwd: root });

    expect(existsSync(join(root, '.agents/local/release-candidates/1.0.0~0/a.txt'))).toBe(true);
    expect(existsSync(join(root, '.agents/local/release-candidates/HEAD/a.txt'))).toBe(true);
    expect(existsSync(join(root, '.agents/local/release-candidates/1.0.0'))).toBe(false);
  });

  test('a new branch with no commit of its own is never merged, and clean keeps its worktree and its .env', () => {
    const root = repository();

    worktree({ root, name: 'fresh' });
    writeFileSync(join(root, '.agents/local/worktrees/fresh/.env'), 'SECRET=1');

    const entry = LocalScan.scan({ root }).find((candidate) => {
      return candidate.name === 'fresh';
    });

    expect(entry).toMatchObject({ state: 'unmerged', removable: false });
    expect(entry?.note).toContain('has no commits of its own yet');
    expect(runCli({ args: ['project', 'clean', '--worktrees'], cwd: root }).stderr).toContain(
      'kept worktrees/fresh',
    );
    expect(runCli({ args: ['project', 'clean', '--worktrees', '--yes'], cwd: root }).code).toBe(0);
    expect(readFileSync(join(root, '.agents/local/worktrees/fresh/.env'), 'utf8')).toBe('SECRET=1');
  });

  test('a merged worktree is kept when it holds any ignored file, and the note names it', () => {
    const root = repository();

    writeFileSync(
      join(root, '.gitignore'),
      '.agents/local/\n.env\n*.db\nnode_modules/\ndist/\n.turbo/\ncoverage/\n.cache/\n*.tsbuildinfo\n',
    );
    git({ cwd: root, args: ['commit', '-q', '-am', 'ignore'] });
    worktree({ root, name: 'buildfiles', merged: true });
    worktree({ root, name: 'secret', merged: true });
    worktree({ root, name: 'many', merged: true });
    worktree({ root, name: 'gone-secret' });

    const inside = (name: string, path: string, text = 'x'): void => {
      const target = join(root, '.agents/local/worktrees', name, path);

      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, text);
    };

    for (const name of ['buildfiles', 'secret', 'many']) {
      inside(name, 'node_modules/dep/index.js');
      inside(name, 'packages/a/node_modules/x.js');
      inside(name, 'dist/out.js');
      inside(name, '.turbo/cache');
      inside(name, 'coverage/lcov.info');
      inside(name, '.cache/z');
      inside(name, 'packages/a/tsconfig.tsbuildinfo');
    }

    inside('secret', '.env', 'SECRET=1');
    inside('many', '.env');
    inside('many', 'a.db');
    inside('many', 'b.db');
    inside('many', 'c.db');
    inside('many', 'd.db');
    inside('many', 'e.db');
    inside('gone-secret', '.env', 'SECRET=2');
    git({ cwd: root, args: ['update-ref', '-d', 'refs/heads/gone-secret'] });

    const byName = Object.fromEntries(
      LocalScan.scan({ root })
        .filter((entry) => {
          return entry.scope === 'worktrees';
        })
        .map((entry) => {
          return [entry.name, entry];
        }),
    );

    expect(byName.buildfiles).toMatchObject({ state: 'dirty', removable: false });
    expect(byName.buildfiles.note).toContain('ignored files:');
    expect(byName.buildfiles.note).toContain('node_modules/');
    expect(byName.buildfiles.note).toContain('remove it by hand once checked');
    expect(byName.secret).toMatchObject({ state: 'dirty', removable: false });
    expect(byName.secret.note).toContain('.env');
    // Seven build entries plus two more, .env and five databases: fifteen, of which five are named.
    expect(byName.many.note).toContain(`and ${15 - 5} more`);
    expect(byName['gone-secret']).toMatchObject({ state: 'gone', removable: false });
    expect(byName['gone-secret'].note).toContain('check it, then remove it by hand');

    const dry = runCli({ args: ['project', 'clean', '--worktrees'], cwd: root }).stderr;

    expect(dry).toContain('kept worktrees/secret');
    expect(dry).toContain('.env');

    runCli({ args: ['project', 'clean', '--worktrees', '--yes'], cwd: root });

    expect(readFileSync(join(root, '.agents/local/worktrees/buildfiles/dist/out.js'), 'utf8')).toBe(
      'x',
    );
    expect(readFileSync(join(root, '.agents/local/worktrees/secret/.env'), 'utf8')).toBe(
      'SECRET=1',
    );
    expect(readFileSync(join(root, '.agents/local/worktrees/gone-secret/.env'), 'utf8')).toBe(
      'SECRET=2',
    );
  });

  test('a path in the note of a kept worktree is named once, however git lists it', () => {
    const root = repository();

    writeFileSync(join(root, '.gitignore'), '.agents/local/\n.env\nnode_modules/\n');
    git({ cwd: root, args: ['commit', '-q', '-am', 'ignore'] });
    worktree({ root, name: 'deep', merged: true });

    for (const path of ['apps/web/.env', 'apps/web/node_modules/dep/index.js', '.env']) {
      const target = join(root, '.agents/local/worktrees/deep', path);

      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, 'x');
    }

    const note =
      LocalScan.scan({ root }).find((entry) => {
        return entry.name === 'deep';
      })?.note ?? '';
    const listed = note.split('ignored files: ')[1]?.split(';')[0]?.split(', ') ?? [];

    expect(listed.sort()).toEqual([
      '.env',
      'apps/',
      'apps/web/',
      'apps/web/.env',
      'apps/web/node_modules/',
    ]);
  });

  test('either spelling of the tag ships the folder: 3.0.0 goes when only v3.0.0 exists', () => {
    const root = repository();

    git({ cwd: root, args: ['tag', 'v3.0.0'] });
    file({ root, path: 'release-candidates/3.0.0/a.txt' });

    expect(
      LocalScan.scan({ root }).find((entry) => {
        return entry.name === '3.0.0';
      }),
    ).toMatchObject({
      state: 'shipped',
      removable: true,
    });
  });

  test('events are removed only when named, never by --all, and then only what the limits say: rows older than the age, never the old events folder', () => {
    const root = repository();
    const now = Date.now();
    const archived = 'events/2026-01-01.jsonl';

    EventRows.seed({ root, agos: [60, 5, 0], now });
    file({ root, path: archived, text: '{}\n' });

    const exists = (path: string): boolean => {
      return existsSync(join(root, '.agents/local', path));
    };

    expect(
      LocalClean.plan({ root, scopes: ['tmp', 'worktrees', 'clones', 'cache'] }).remove,
    ).toEqual([]);
    expect(runCli({ args: ['project', 'clean', '--all', '--yes'], cwd: root }).code).toBe(0);
    expect(EventRows.left({ root })).toEqual(['ago-60', 'ago-5', 'ago-0']);
    expect(exists(archived)).toBe(true);

    const dry = runCli({ args: ['project', 'clean', '--events'], cwd: root }).stderr;

    expect(dry).toContain('vulz.db');
    expect(dry).toContain('1 event(s) older than 30 days');
    expect(dry).toContain(`kept ${archived}`);
    expect(runCli({ args: ['project', 'clean', '--events', '--yes'], cwd: root }).code).toBe(0);
    expect(EventRows.left({ root })).toEqual(['ago-5', 'ago-0']);
    expect(exists(archived)).toBe(true);
    expect(exists('vulz.db')).toBe(true);
  });

  test("a browser's scratch folder under .agents/local: tmp scope, by its own name, old ones only", () => {
    const root = repository();

    chrome({ root, name: 'com.google.Chrome.old111', hours: 5 });
    chrome({ root, name: 'org.chromium.Chromium.old222', hours: 5 });
    chrome({ root, name: '.com.google.Chrome.hidden4', hours: 5 });
    chrome({ root, name: 'com.google.Chrome.new333', hours: 0 });
    file({ root, path: 'not-a-browser/x.txt', text: 'x' });

    const entries = LocalScan.scan({ root }).filter((entry) => {
      return entry.scope === 'tmp';
    });
    const byName = Object.fromEntries(
      entries.map((entry) => {
        return [entry.name, entry];
      }),
    );

    expect(Object.keys(byName).sort()).toEqual([
      '.com.google.Chrome.hidden4',
      'com.google.Chrome.new333',
      'com.google.Chrome.old111',
      'org.chromium.Chromium.old222',
    ]);
    expect(byName['com.google.Chrome.old111']).toMatchObject({
      removable: true,
      state: 'stale',
      where: 'com.google.Chrome.old111',
    });
    expect(byName['com.google.Chrome.new333']).toMatchObject({ removable: false, state: 'ok' });
    expect(byName['com.google.Chrome.new333'].note).toContain('may be using it');

    const dry = runCli({ args: ['project', 'clean'], cwd: root });

    expect(dry.stderr).toContain('  com.google.Chrome.old111  ');
    expect(dry.stderr).toContain('kept com.google.Chrome.new333');
    expect(existsSync(join(root, '.agents/local/com.google.Chrome.old111'))).toBe(true);

    expect(runCli({ args: ['project', 'clean', '--yes'], cwd: root }).code).toBe(0);
    expect(existsSync(join(root, '.agents/local/com.google.Chrome.old111'))).toBe(false);
    expect(existsSync(join(root, '.agents/local/org.chromium.Chromium.old222'))).toBe(false);
    expect(existsSync(join(root, '.agents/local/.com.google.Chrome.hidden4'))).toBe(false);
    expect(existsSync(join(root, '.agents/local/com.google.Chrome.new333'))).toBe(true);
    expect(existsSync(join(root, '.agents/local/not-a-browser/x.txt'))).toBe(true);
  });

  test('the local manifest is a known file: never listed as unknown, and no clean mode removes it', async () => {
    const root = repository();

    file({ root, path: 'vulcan.manifest.json', text: '{}' });
    expect(
      LocalScan.unknown({ root }).map((entry) => {
        return entry.name;
      }),
    ).not.toContain('vulcan.manifest.json');

    for (const args of [
      ['clean', '--yes'],
      ['clean', '--all', '--yes'],
      ['clean', '--tmp', '--yes'],
    ]) {
      runCli({ args, cwd: root });
      expect(existsSync(join(root, '.agents/local/vulcan.manifest.json')), args.join(' ')).toBe(
        true,
      );
    }
  });

  test('the database files and the secrets folder are known: never unknown, and no clean mode removes them', () => {
    const root = repository();
    const databaseFiles = ['vulz.db', 'vulz.db-wal', 'vulz.db-shm'];

    for (const name of databaseFiles) {
      file({ root, path: name, text: 'x' });
    }

    file({ root, path: 'secrets/token', text: 'x' });
    expect(
      LocalScan.unknown({ root }).map((entry) => {
        return entry.name;
      }),
    ).toEqual([]);

    for (const args of [
      ['clean', '--yes'],
      ['clean', '--all', '--yes'],
    ]) {
      runCli({ args, cwd: root });

      for (const path of [...databaseFiles, 'secrets/token']) {
        expect(existsSync(join(root, '.agents/local', path)), `${args.join(' ')} ${path}`).toBe(
          true,
        );
      }
    }
  });

  test('doctor warns about entries it does not know, by name and size, and never removes them', async () => {
    const root = repository();

    file({ root, path: 'diag.ts', text: 'x'.repeat(2048) });
    file({ root, path: 'scope.txt', text: 'x' });
    file({ root, path: 'audit/report.md', text: 'x' });
    file({ root, path: 'profile.json', text: '{}' });
    chrome({ root, name: 'com.google.Chrome.xyz', hours: 5 });

    expect(
      LocalScan.unknown({ root }).map((entry) => {
        return entry.name;
      }),
    ).toEqual(['audit', 'diag.ts', 'scope.txt']);

    const result = await DoctorRunner.runWarnings({ root });
    const warnings = result.filter((entry) => {
      return entry.file.startsWith('.agents/local');
    });
    const unknown = warnings.filter((entry) => {
      return entry.message.includes('VULCAN knows');
    });

    expect(
      unknown.map((entry) => {
        return entry.file;
      }),
    ).toEqual(['.agents/local']);
    expect(unknown[0].message).toContain('3 entries are not ones VULCAN knows');
    expect(unknown[0].message).toContain('audit (');
    expect(unknown[0].message).toContain('diag.ts (2.0 KB)');
    expect(unknown[0].message).toContain('scope.txt (');
    expect(unknown[0].message).toContain(
      'put scratch in tmp/ and what you want to keep in reports/',
    );
    expect(unknown[0].message).toContain('what one agent keeps for itself in agents/<name>/');
    expect(unknown[0].message).toContain(
      'a script the team relies on belongs in the tracked tree (scripts/)',
    );

    // The browser folder is expired tmp, not unknown, and the command that takes it is named.
    const stale = warnings.find((entry) => {
      return entry.message.includes('outlived');
    });

    expect(stale?.message).toContain('1 stale in tmp');
    expect(stale?.message).toContain('vulcan project clean --tmp --yes');
    expect(existsSync(join(root, '.agents/local/diag.ts'))).toBe(true);
    expect(runCli({ args: ['project', 'clean', '--all', '--yes'], cwd: root }).code).toBe(0);
    expect(existsSync(join(root, '.agents/local/diag.ts'))).toBe(true);
    expect(existsSync(join(root, '.agents/local/audit/report.md'))).toBe(true);
  });

  test('the folder of one agent is known, kept by every clean, and never a warning', async () => {
    const root = repository();

    file({ root, path: 'agents/scout/notes.md', text: 'x'.repeat(2048), ageDays: 90 });

    const warnings = await DoctorRunner.runWarnings({ root });

    expect(LocalScan.unknown({ root })).toEqual([]);
    expect(
      warnings.filter((entry) => {
        return entry.file.includes('agents/scout');
      }),
    ).toEqual([]);
    expect(runCli({ args: ['project', 'clean', '--all', '--yes'], cwd: root }).code).toBe(0);
    expect(existsSync(join(root, '.agents/local/agents/scout/notes.md'))).toBe(true);
  });

  test('a repository with only the layout folders has nothing unknown', async () => {
    const root = repository();

    mkdirSync(join(root, '.agents/local/events'), { recursive: true });
    mkdirSync(join(root, '.agents/local/release-candidates'), { recursive: true });

    expect(LocalScan.unknown({ root })).toEqual([]);
  });

  test('a worktree whose branch is merged into origin/develop is removable though the root is on another branch', () => {
    const root = repository();
    const remote = createProject({ files: {} });

    git({ cwd: remote, args: ['init', '-q', '--bare', '-b', 'develop'] });
    git({ cwd: root, args: ['remote', 'add', 'origin', remote] });
    git({ cwd: root, args: ['push', '-q', 'origin', 'develop'] });
    git({ cwd: root, args: ['fetch', '-q', 'origin'] });
    worktree({ root, name: 'shipped', commit: true });
    git({ cwd: root, args: ['checkout', '-q', '-b', 'elsewhere'] });
    // The branch lands on origin/develop (as a merged pull request would), the root never merged it.
    git({ cwd: root, args: ['push', '-q', 'origin', 'shipped:develop'] });
    git({ cwd: root, args: ['fetch', '-q', 'origin'] });

    const entry = LocalScan.scan({ root }).find((candidate) => {
      return candidate.name === 'shipped';
    });

    expect(entry).toMatchObject({ state: 'merged', removable: true });
    expect(entry?.note).toContain('merged into origin/develop');
  });

  test('the layout, the clean flags and the docs agree', () => {
    const REPO = join(import.meta.dir, '..', '..', '..', '..', '..');
    const page = readFileSync(
      join(REPO, 'docs/wiki/content/guides/core-concepts/the-agents-folder.md'),
      'utf8',
    );
    const clean = readFileSync(
      join(REPO, 'docs/wiki/content/references/commands/clean.md'),
      'utf8',
    );
    const concept = readFileSync(
      join(REPO, '.agents/knowledge/architecture/agents-folder.md'),
      'utf8',
    );

    for (const entry of ProjectLayout.LOCAL_LAYOUT) {
      // The tree, the table of lifetimes and the knowledge concept each name the folder.
      expect(page, entry.name).toContain(
        `├── ${entry.name}/`.replace('├', page.includes(`└── ${entry.name}/`) ? '└' : '├'),
      );
      expect(page, entry.name).toContain(`| \`${entry.name}/\` |`);
      expect(concept, entry.name).toContain(entry.name);
    }

    // Every folder with a scope has a flag the clean page documents, and the router accepts it.
    const cleanScopesValues = CleanScopes.values();

    for (const scope of cleanScopesValues) {
      expect(clean, scope).toContain(`--${scope}`);
      expect(
        runCli({ args: ['project', 'clean', `--${scope}`], cwd: repository() }).stderr,
        scope,
      ).not.toContain('unknown argument');
    }

    for (const name of LocalConstants.KNOWN_FILES) {
      if (name !== '.gitkeep') {
        expect(page, name).toContain(name);
      }
    }
  });

  test('a worktree with uncommitted work or an unmerged branch is still kept', () => {
    const root = repository();

    worktree({ root, name: 'unmerged', commit: true });
    worktree({ root, name: 'dirty', merged: true });
    writeFileSync(join(root, '.agents/local/worktrees/dirty/scratch.txt'), 'x');

    const byName = Object.fromEntries(
      LocalScan.scan({ root })
        .filter((entry) => {
          return entry.scope === 'worktrees';
        })
        .map((entry) => {
          return [entry.name, entry];
        }),
    );

    expect(byName.unmerged).toMatchObject({ state: 'unmerged', removable: false });
    expect(byName.dirty).toMatchObject({ state: 'dirty', removable: false });
  });
});

describe('clean keeps gone, changed, locked and repository work', () => {
  const entryOf = (opts: { root: string; scope: string; name: string }) => {
    return LocalScan.scan({ root: opts.root }).find((entry) => {
      return entry.scope === opts.scope && entry.name === opts.name;
    });
  };

  test('a worktree whose branch is gone keeps staged work, and the note says how to remove it', () => {
    const root = repository();

    worktree({ root, name: 'staged' });
    const inside = join(root, '.agents/local/worktrees/staged');

    writeFileSync(join(inside, 'staged.txt'), 'not committed');
    git({ cwd: inside, args: ['add', 'staged.txt'] });
    git({ cwd: root, args: ['update-ref', '-d', 'refs/heads/staged'] });

    runCli({ args: ['project', 'clean', '--worktrees', '--yes'], cwd: root });

    expect(existsSync(join(inside, 'staged.txt'))).toBe(true);
    expect(entryOf({ root, scope: 'worktrees', name: 'staged' })).toMatchObject({
      state: 'gone',
      removable: false,
    });
    expect(entryOf({ root, scope: 'worktrees', name: 'staged' })?.note).toContain(
      'check it, then remove it by hand',
    );
    expect(entryOf({ root, scope: 'worktrees', name: 'staged' })?.note).not.toContain('--force');
  });

  test('in worktrees/, only an empty unlisted folder or a link goes; anything else stays', () => {
    const root = repository();
    const outside = createProject({ files: { 'keep.txt': 'precious' } });
    const folder = join(root, '.agents/local/worktrees');

    mkdirSync(join(folder, 'empty'));
    mkdirSync(join(folder, 'full'));
    writeFileSync(join(folder, 'full/work.txt'), 'work');
    mkdirSync(join(folder, 'nested/deeper'), { recursive: true });
    writeFileSync(join(folder, 'plain-file'), 'x');
    symlinkSync(outside, join(folder, 'link'));

    const result = LocalClean.run({ root, plan: LocalClean.plan({ root, scopes: ['worktrees'] }) });

    expect(result.failed).toEqual([]);
    expect(names({ entries: result.removed })).toEqual(['worktrees/empty', 'worktrees/link']);

    for (const name of ['full/work.txt', 'nested/deeper', 'plain-file']) {
      expect(existsSync(join(folder, name)), name).toBe(true);
    }

    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('precious');
  });

  test('a folder that filled up after the scan is not removed', () => {
    const root = repository();
    const folder = join(root, '.agents/local/worktrees/late');

    mkdirSync(folder);
    const plan = LocalClean.plan({ root, scopes: ['worktrees'] });

    writeFileSync(join(folder, 'work.txt'), 'work');
    const result = LocalClean.run({ root, plan });

    expect(result.removed).toEqual([]);
    expect(result.failed).toHaveLength(1);
    expect(existsSync(join(folder, 'work.txt'))).toBe(true);
  });

  test('a merged worktree with an ignored file added after the plan is kept', () => {
    const root = repository();

    writeFileSync(join(root, '.gitignore'), '.agents/local/\n.env\n');
    git({ cwd: root, args: ['commit', '-q', '-am', 'ignore'] });
    worktree({ root, name: 'late-env', merged: true });
    const inside = join(root, '.agents/local/worktrees/late-env');
    const plan = LocalClean.plan({ root, scopes: ['worktrees'] });

    writeFileSync(join(inside, '.env'), 'SECRET=1');
    const result = LocalClean.run({ root, plan });

    expect(result.removed).toEqual([]);
    expect(result.failed).toHaveLength(1);
    expect(readFileSync(join(inside, '.env'), 'utf8')).toBe('SECRET=1');
    expect(existsSync(inside)).toBe(true);
  });

  test('a merged worktree with a change staged and then restored in the files is kept', () => {
    const root = repository();

    worktree({ root, name: 'restaged', merged: true });
    const inside = join(root, '.agents/local/worktrees/restaged');

    writeFileSync(join(inside, 'restaged.txt'), 'only in the index');
    git({ cwd: inside, args: ['add', 'restaged.txt'] });
    writeFileSync(join(inside, 'restaged.txt'), 'new');

    runCli({ args: ['project', 'clean', '--worktrees', '--yes'], cwd: root });

    expect(existsSync(inside)).toBe(true);
    expect(git({ cwd: inside, args: ['show', ':restaged.txt'] })).toBe('only in the index');
    expect(entryOf({ root, scope: 'worktrees', name: 'restaged' })).toMatchObject({
      state: 'dirty',
      removable: false,
    });
  });

  test('removing one worktree does not make git forget another whose folder was moved', () => {
    const root = repository();

    worktree({ root, name: 'moved', commit: true });
    worktree({ root, name: 'finished', merged: true });
    const from = join(root, '.agents/local/worktrees/moved');

    writeFileSync(join(from, 'staged.txt'), 'not committed');
    git({ cwd: from, args: ['add', 'staged.txt'] });
    renameSync(from, join(root, 'moved-elsewhere'));

    const result = runCli({ args: ['project', 'clean', '--worktrees', '--yes'], cwd: root });

    expect(result.code, result.stderr).toBe(0);
    expect(existsSync(join(root, '.agents/local/worktrees/finished'))).toBe(false);
    const listed = git({ cwd: root, args: ['worktree', 'list', '--porcelain'] });

    expect(listed).not.toContain('/worktrees/finished');
    expect(listed).toContain('/worktrees/moved');
    expect(existsSync(join(root, '.git/worktrees/moved/index'))).toBe(true);
  });

  /** A merged worktree, clean until a test changes it. */
  const merged = (opts: { root: string; name: string }): string => {
    worktree({ ...opts, merged: true });

    return join(opts.root, '.agents/local/worktrees', opts.name);
  };

  const cleanWorktrees = (root: string, env: Record<string, string> = {}) => {
    return runCli({ args: ['project', 'clean', '--worktrees', '--yes'], cwd: root, env });
  };

  test('a merged worktree with a submodule is kept, with what only the submodule holds', () => {
    const root = repository();
    const lib = createProject({ files: { 'a.txt': 'a' } });

    for (const args of [
      ['init', '-q', '-b', 'main'],
      ['config', 'user.email', 'a@example.com'],
      ['config', 'user.name', 'a'],
      ['add', '.'],
      ['commit', '-q', '-m', 'lib'],
    ]) {
      git({ cwd: lib, args });
    }

    worktree({ root, name: 'sub' });
    const inside = join(root, '.agents/local/worktrees/sub');

    git({
      cwd: inside,
      args: ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'vendor'],
    });
    git({ cwd: inside, args: ['commit', '-q', '-m', 'vendor'] });
    git({ cwd: root, args: ['merge', '-q', '--no-ff', '-m', 'merge sub', 'sub'] });
    const vendor = join(inside, 'vendor');

    git({ cwd: vendor, args: ['config', 'user.email', 'a@example.com'] });
    git({ cwd: vendor, args: ['config', 'user.name', 'a'] });
    writeFileSync(join(vendor, 'a.txt'), 'stashed');
    git({ cwd: vendor, args: ['stash', '-q'] });

    cleanWorktrees(root);

    expect(existsSync(vendor)).toBe(true);
    expect(git({ cwd: vendor, args: ['stash', 'list'] })).toContain('stash@{0}');
    expect(entryOf({ root, scope: 'worktrees', name: 'sub' })?.removable).toBe(false);
  });

  test.each(['--assume-unchanged', '--skip-worktree'])(
    'a merged worktree with an edited file marked %s is kept',
    (flag) => {
      const root = repository();
      const inside = merged({ root, name: 'marked' });

      git({ cwd: inside, args: ['update-index', flag, 'marked.txt'] });
      writeFileSync(join(inside, 'marked.txt'), 'edited');

      cleanWorktrees(root);

      expect(existsSync(inside)).toBe(true);
      expect(readFileSync(join(inside, 'marked.txt'), 'utf8')).toBe('edited');
    },
  );

  test('a worktree with files added after the plan is kept by the re-check', () => {
    const root = repository();
    const inside = merged({ root, name: 'refused' });

    writeFileSync(join(inside, 'new.txt'), 'new');
    const entry = entryOf({ root, scope: 'worktrees', name: 'refused' });

    expect(entry?.registered).toBe(true);
    const result = LocalClean.run({
      root,
      plan: { remove: entry === undefined ? [] : [{ ...entry, removable: true }], keep: [] },
    });

    expect(result.removed).toEqual([]);
    expect(result.failed[0]?.error).toContain('uncommitted or untracked files');
    expect(existsSync(join(inside, 'new.txt'))).toBe(true);
  });

  test('a worktree removed after the plan fails only that item and does not throw', () => {
    const root = repository();
    const inside = merged({ root, name: 'vanished' });
    const plan = LocalClean.plan({ root, scopes: ['worktrees'] });

    git({ cwd: root, args: ['worktree', 'remove', inside] });
    const other = merged({ root, name: 'still-there' });
    const result = LocalClean.run({ root, plan: { ...plan, remove: [...plan.remove] } });

    expect(() => {
      return LocalClean.run({ root, plan });
    }).not.toThrow();
    expect(result.removed.length + result.failed.length).toBeGreaterThanOrEqual(1);
    expect(existsSync(other)).toBe(true);
  });

  test('GIT_INDEX_FILE does not change what clean sees', () => {
    const root = repository();
    const inside = merged({ root, name: 'indexed' });
    const index = git({ cwd: inside, args: ['rev-parse', '--git-path', 'index'] }).trim();
    const decoy = join(root, 'decoy.index');

    writeFileSync(decoy, readFileSync(index));
    writeFileSync(join(inside, 'indexed.txt'), 'only in the index');
    git({ cwd: inside, args: ['add', 'indexed.txt'] });
    writeFileSync(join(inside, 'indexed.txt'), 'new');

    // The dry run shows what the scan itself decides under the variable: git's own refusal cannot stand in for it.
    const dry = runCli({
      args: ['project', 'clean', '--worktrees'],
      cwd: root,
      env: { GIT_INDEX_FILE: decoy },
    });

    expect(dry.stderr).toContain('kept worktrees/indexed');

    cleanWorktrees(root, { GIT_INDEX_FILE: decoy });

    expect(existsSync(inside)).toBe(true);
  });

  test('an external diff tool of the repository does not hide an edit', () => {
    const root = repository();
    const inside = merged({ root, name: 'ext' });

    git({ cwd: root, args: ['config', 'diff.external', 'true'] });
    git({ cwd: root, args: ['config', 'diff.trustExitCode', 'true'] });
    writeFileSync(join(inside, 'ext.txt'), 'edited');

    expect(entryOf({ root, scope: 'worktrees', name: 'ext' })).toMatchObject({
      state: 'dirty',
      removable: false,
    });

    cleanWorktrees(root);

    expect(existsSync(inside)).toBe(true);
  });

  test('a locked worktree is kept, with or without a reason, and doctor does not name it', async () => {
    const root = repository();
    const bare = merged({ root, name: 'held' });
    const reasoned = merged({ root, name: 'kept' });

    git({ cwd: root, args: ['worktree', 'lock', bare] });
    git({ cwd: root, args: ['worktree', 'lock', '--reason', 'in use', reasoned] });

    for (const name of ['held', 'kept']) {
      const entry = entryOf({ root, scope: 'worktrees', name });

      expect(entry?.removable, name).toBe(false);
      expect(entry?.note, name).toContain('locked');
    }

    const warnings = await DoctorRunner.runWarnings({ root });

    expect(
      warnings.filter((entry) => {
        return entry.message.includes('outlived');
      }),
    ).toEqual([]);
  });

  test.each(['untracked', 'ignored'])(
    'an %s file whose name is only spaces keeps a merged worktree',
    (form) => {
      const root = repository();

      if (form === 'ignored') {
        writeFileSync(join(root, '.gitignore'), '.agents/local/\n[ ]*\n');
        git({ cwd: root, args: ['commit', '-q', '-am', 'ignore'] });
      }

      const inside = merged({ root, name: 'spaces' });

      writeFileSync(join(inside, '  '), 'work');

      expect(entryOf({ root, scope: 'worktrees', name: 'spaces' })).toMatchObject({
        state: 'dirty',
        removable: false,
      });

      cleanWorktrees(root);

      expect(existsSync(join(inside, '  '))).toBe(true);
    },
  );

  test.each(['normal', 'bare', 'git-file'])(
    'manual clean removes nothing from a tmp folder that is itself a repository (%s)',
    (form) => {
      const root = repository();
      const tmp = join(root, '.agents/tmp');
      const old = new Date(Date.now() - 3 * DAY);

      if (form === 'git-file') {
        writeFileSync(join(tmp, '.git'), 'gitdir: ../../nowhere\n');
      } else {
        git({ cwd: tmp, args: form === 'bare' ? ['init', '-q', '--bare'] : ['init', '-q'] });
      }

      file({ root, path: 'tmp/plain/a.txt', ageDays: 3 });
      const before = readdirSync(tmp, { recursive: true, encoding: 'utf8' }).sort();

      for (const name of before) {
        utimesSync(join(tmp, name), old, old);
      }

      for (const flags of [[], ['--include-fresh']]) {
        const result = runCli({
          args: ['project', 'clean', '--tmp', ...flags, '--yes'],
          cwd: root,
        });

        expect(result.code, result.stderr).toBe(0);
        expect(readdirSync(tmp, { recursive: true, encoding: 'utf8' }).sort()).toEqual(before);
        expect(result.stderr).toContain('is a repository');
      }
    },
  );

  test('a git listing over 1 MiB is read in full', () => {
    const root = repository();
    const blob = git({ cwd: root, args: ['hash-object', '-w', 'package.json'] }).trim();
    const tracked = git({ cwd: root, args: ['ls-files'] })
      .trim()
      .split('\n').length;
    // Index entries only: no file is written for them.
    const entries = Array.from({ length: 6000 }, (_, index) => {
      return `100644 ${blob}\t${'d'.repeat(180)}/${index}`;
    });
    const added = Bun.spawnSync(['git', 'update-index', '--index-info'], {
      cwd: root,
      env: GitQueries.environment(),
      stdin: Buffer.from(`${entries.join('\n')}\n`),
    });

    expect(added.exitCode, added.stderr.toString()).toBe(0);

    const listed = GitReader.run({ cwd: root, args: ['ls-files', '--stage', '-v', '-z'] }) ?? '';

    expect(listed.length).toBeGreaterThan(1024 * 1024);
    expect(
      listed.split('\0').filter((record) => {
        return record !== '';
      }),
    ).toHaveLength(entries.length + tracked);
  });

  test('doctor names no clean command for what clean would keep', async () => {
    const root = repository();
    const stale = new Date(Date.now() - 3 * DAY);

    worktree({ root, name: 'gone-one' });
    git({ cwd: root, args: ['update-ref', '-d', 'refs/heads/gone-one'] });
    mkdirSync(join(root, '.agents/local/worktrees/full'));
    writeFileSync(join(root, '.agents/local/worktrees/full/work.txt'), 'work');
    mkdirSync(join(root, '.agents/tmp/clone'), { recursive: true });
    git({ cwd: join(root, '.agents/tmp/clone'), args: ['init', '-q'] });

    for (const path of ['.agents/tmp/clone/.git', '.agents/tmp/clone']) {
      const entryNames = readdirSync(join(root, path), { recursive: true, encoding: 'utf8' });

      for (const name of entryNames) {
        utimesSync(join(root, path, name), stale, stale);
      }

      utimesSync(join(root, path), stale, stale);
    }

    expect(entryOf({ root, scope: 'tmp', name: 'clone' })?.state).toBe('stale');

    const stalesOf = async (): Promise<string[]> => {
      const warnings = await DoctorRunner.runWarnings({ root });

      return warnings
        .filter((entry) => {
          return entry.message.includes('outlived');
        })
        .map((entry) => {
          return entry.message;
        });
    };

    const none = await stalesOf();

    expect(none).toEqual([]);

    file({ root, path: 'tmp/plain/a.txt', ageDays: 3 });
    utimesSync(join(root, '.agents/tmp/plain'), stale, stale);

    const messages = await stalesOf();
    const [message] = messages;

    expect(message).toContain('1 entry has outlived its use');
    expect(message).toContain('1 stale in tmp');
    expect(message).toContain('run: vulcan project clean --tmp --yes');
  });

  test('clean --tmp --include-fresh keeps a scratch folder that holds a repository', () => {
    const root = repository();
    const tmp = join(root, '.agents/tmp');

    for (const name of ['clone', 'outer/inner']) {
      mkdirSync(join(tmp, name), { recursive: true });
      git({ cwd: join(tmp, name), args: ['init', '-q'] });
    }

    mkdirSync(join(tmp, 'mirror'));
    git({ cwd: join(tmp, 'mirror'), args: ['init', '-q', '--bare'] });
    git({ cwd: root, args: ['worktree', 'add', '-q', join(tmp, 'wt'), '-b', 'wt'] });
    file({ root, path: 'tmp/plain/a.txt', ageDays: 3 });

    const result = runCli({
      args: ['project', 'clean', '--tmp', '--include-fresh', '--yes'],
      cwd: root,
    });

    expect(result.code).toBe(0);

    for (const name of ['clone/.git', 'outer/inner/.git', 'mirror/HEAD', 'wt/.git']) {
      expect(existsSync(join(tmp, name)), name).toBe(true);
    }

    expect(existsSync(join(tmp, 'plain'))).toBe(false);
    expect(result.stderr).toContain('kept tmp/mirror');
    expect(result.stderr).toContain('holds a repository');
  });
});

describe('vulcan project clean --events and the configured log', () => {
  const day = (ago: number): string => {
    return LocalAutoClean.dayOf({ time: Date.now() - ago * DAY });
  };

  const shared = (opts: {
    manifest?: object;
    days: number[];
    inside?: boolean;
  }): { root: string; dir: string } => {
    const root = repository();
    const dir =
      opts.inside === true
        ? join(root, '.agents/local/custom-events')
        : createProject({ files: {} });

    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(root, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({ events: { log: true, dir, ...opts.manifest } }),
    );

    for (const ago of opts.days) {
      writeFileSync(join(dir, `${day(ago)}.jsonl`), '{}\n');
    }

    return { root, dir };
  };

  const rows = (opts: { manifest?: object; agos: number[] }): string => {
    const root = repository();

    writeFileSync(
      join(root, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({ events: { log: true, ...opts.manifest } }),
    );
    EventRows.seed({ root, agos: opts.agos, now: Date.now() });

    return root;
  };

  test('the rows of vulz.db are listed as vulz.db and removed by the limits of the project', () => {
    const root = rows({ manifest: { maxAgeDays: 3 }, agos: [60, 5, 0] });
    const dry = runCli({ args: ['project', 'clean', '--events'], cwd: root }).stderr;

    expect(dry).toContain('vulz.db');
    expect(dry).toContain('2 event(s) older than 3 days');
    expect(EventRows.left({ root })).toEqual(['ago-60', 'ago-5', 'ago-0']);
    expect(runCli({ args: ['project', 'clean', '--events', '--yes'], cwd: root }).code).toBe(0);
    expect(EventRows.left({ root })).toEqual(['ago-0']);
  });

  test('the old events folder is listed but never removed, whatever the limits', () => {
    const root = rows({ manifest: { maxAgeDays: 1 }, agos: [] });
    const folder = join(root, '.agents/local/events');
    const old = join(folder, `${day(60)}.jsonl`);

    mkdirSync(folder, { recursive: true });
    writeFileSync(old, '{}\n');

    const dry = runCli({ args: ['project', 'clean', '--events'], cwd: root }).stderr;

    expect(dry).toContain(LocalConstants.EVENTS_ARCHIVE_NOTE);
    expect(
      LocalScan.scan({ root, only: ['events'] }).map((entry) => {
        return [entry.name, entry.removable];
      }),
    ).toEqual([[`${day(60)}.jsonl`, false]]);
    expect(runCli({ args: ['project', 'clean', '--events', '--yes'], cwd: root }).code).toBe(0);
    expect(existsSync(old)).toBe(true);
  });

  test('in the old events folder the claims get the keep note and a day file the archive note; neither is removable and neither goes', () => {
    const root = rows({ manifest: { maxAgeDays: 1 }, agos: [] });
    const folder = join(root, '.agents/local/events');
    const claim = join(folder, '.flow-ids');
    const old = join(folder, `${day(60)}.jsonl`);

    mkdirSync(join(claim, 'ACME'), { recursive: true });
    writeFileSync(join(claim, 'ACME', '1'), '');
    writeFileSync(old, '{}\n');

    const found = LocalScan.scan({ root, only: ['events'] });
    const notes = Object.fromEntries(
      found.map((entry) => {
        return [entry.name, entry.note];
      }),
    );

    expect(
      found.map((entry) => {
        return entry.removable;
      }),
    ).toEqual([false, false]);
    expect(notes).toEqual({
      '.flow-ids': LocalConstants.EVENTS_CLAIMS_NOTE,
      [`${day(60)}.jsonl`]: LocalConstants.EVENTS_ARCHIVE_NOTE,
    });

    const dry = runCli({ args: ['project', 'clean', '--events'], cwd: root }).stderr;

    expect(dry).toContain(LocalConstants.EVENTS_CLAIMS_NOTE);
    expect(dry).toContain(LocalConstants.EVENTS_ARCHIVE_NOTE);
    expect(runCli({ args: ['project', 'clean', '--events', '--yes'], cwd: root }).code).toBe(0);
    expect(existsSync(join(claim, 'ACME', '1'))).toBe(true);
    expect(existsSync(old)).toBe(true);
  });

  const unusable: { name: string; make: (root: string) => void }[] = [
    {
      name: 'a text file',
      make: (root) => {
        return EventRows.damage({ root });
      },
    },
    {
      name: 'a database of a newer schema',
      make: (root) => {
        return EventRows.makeNewer({ root });
      },
    },
  ];

  for (const { name, make } of unusable) {
    test(`${name} as vulz.db: --events lists nothing for it, the dry run and --yes exit 0, and the file is left as it is`, () => {
      const root = repository();

      writeFileSync(
        join(root, '.agents/local/vulcan.manifest.json'),
        JSON.stringify({ events: { log: true, maxAgeDays: 1, maxBytes: 1024 } }),
      );
      make(root);

      const dbFile = join(root, '.agents/local/vulz.db');
      const before = readFileSync(dbFile);
      const dry = runCli({ args: ['project', 'clean', '--events'], cwd: root });
      const yes = runCli({ args: ['project', 'clean', '--events', '--yes'], cwd: root });

      expect(dry.code, dry.stderr).toBe(0);
      expect(dry.stderr).toContain('vulz.db cannot be opened: run vulcan project doctor');
      expect(yes.code, yes.stderr).toBe(0);
      expect(yes.stderr).toContain('vulz.db cannot be opened: run vulcan project doctor');
      expect(LocalScan.scan({ root, only: ['events'] })).toEqual([]);
      expect(readFileSync(dbFile).equals(before)).toBe(true);
    });
  }

  test('a symlinked events folder is kept by manual clean', () => {
    const linkedTarget = createProject({ files: {} });
    const root = repository();
    const events = join(root, '.agents/local/events');

    symlinkSync(linkedTarget, events, 'dir');
    writeFileSync(
      join(root, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({ events: { log: true, dir: events } }),
    );
    writeFileSync(join(linkedTarget, `${day(60)}.jsonl`), '{}\n');

    const dry = runCli({ args: ['project', 'clean', '--events'], cwd: root });

    expect(dry.code).toBe(0);
    expect(dry.stderr).toContain('nothing to remove in events');
    expect(runCli({ args: ['project', 'clean', '--events', '--yes'], cwd: root }).code).toBe(0);
    expect(existsSync(join(linkedTarget, `${day(60)}.jsonl`))).toBe(true);
  });

  test('the limits of the manifest apply: maxAgeDays 1 keeps only the rows of the last day', () => {
    const root = rows({ manifest: { maxAgeDays: 1 }, agos: [4, 3, 0] });

    runCli({ args: ['project', 'clean', '--events', '--yes'], cwd: root });

    expect(EventRows.left({ root })).toEqual(['ago-0']);
  });

  test('--all never reaches the rows, and --events removes rows but not the old events folder', () => {
    const root = rows({ agos: [60] });
    const own = join(root, '.agents/local/events', `${day(60)}.jsonl`);

    mkdirSync(join(root, '.agents/local/events'), { recursive: true });
    writeFileSync(own, '{}\n');

    runCli({ args: ['project', 'clean', '--all', '--yes'], cwd: root });

    expect(EventRows.left({ root })).toEqual(['ago-60']);
    expect(existsSync(own)).toBe(true);

    runCli({ args: ['project', 'clean', '--events', '--yes'], cwd: root });

    expect(EventRows.left({ root })).toEqual([]);
    expect(existsSync(own)).toBe(true);
  });

  test('a plan that names anything but a day file in that folder is refused', () => {
    const { root, dir } = shared({ days: [0] });

    writeFileSync(join(dir, 'notes.txt'), 'keep');
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'sub', `${day(60)}.jsonl`), 'keep');

    const entry = (path: string) => {
      return {
        scope: 'events',
        name: 'x',
        where: path,
        path,
        bytes: 1,
        ageMs: 0,
        newestAt: 0,
        state: 'ok',
        removable: true,
        isSymlink: false,
        registered: false,
        note: '',
        outside: true,
      };
    };

    const result = LocalClean.run({
      root,
      plan: {
        remove: [
          entry(join(dir, 'notes.txt')),
          entry(join(dir, 'sub', `${day(60)}.jsonl`)),
          entry(join(root, 'package.json')),
        ],
        keep: [],
      },
    });

    expect(result.removed).toEqual([]);
    expect(result.failed).toHaveLength(3);
    expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe('keep');
    expect(existsSync(join(root, 'package.json'))).toBe(true);
  });
});

describe('what a live session uses is not stale to doctor either', () => {
  test('a stale task folder of Claude Code is kept by clean and not reported by doctor; a look-alike name is a normal item', async () => {
    const root = repository();

    file({ root, path: 'tmp/claude-1000/tasks/out.txt', ageDays: 9 });
    file({ root, path: 'tmp/claude-notes/a.txt', ageDays: 9 });

    const plan = LocalClean.plan({ root, scopes: ['tmp'] });

    expect(names({ entries: plan.keep })).toEqual(['tmp/claude-1000']);
    expect(names({ entries: plan.remove })).toEqual(['tmp/claude-notes']);

    const result = await DoctorRunner.runWarnings({ root });
    const stale = SocketWarning.without({ warnings: result }).find((entry) => {
      return entry.message.includes('outlived');
    });

    // Only the look-alike is counted: the live session's task folder is not stale.
    expect(stale?.message).toContain('1 entry has outlived its use');
    expect(stale?.message).toContain('1 stale in tmp');
  });
});
