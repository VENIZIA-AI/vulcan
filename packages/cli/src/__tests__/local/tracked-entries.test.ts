import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { GitQueries } from '../../hooks/git-queries.ts';
import { AutoCleanRun } from '../../local/auto-clean-run.ts';
import { TrackedEntries as Check } from '../../local/tracked-entries.ts';
import { GitTestEnv } from '../helpers/git-repo.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

/** Made-up home and templates: neither git of this test nor of the code under test reads the user's own configuration. */
const HOME = createProject({ files: { 'templates/.keep': '' } });
const OWN_ENV: Record<string, string> = {
  HOME,
  XDG_CONFIG_HOME: HOME,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
};
const before = new Map(
  Object.keys(OWN_ENV).map((name) => {
    return [name, process.env[name]];
  }),
);

beforeAll(() => {
  Object.assign(process.env, OWN_ENV);
});

afterAll(async () => {
  for (const [name, value] of before) {
    if (value === undefined) {
      delete process.env[name];
      continue;
    }

    process.env[name] = value;
  }

  await removeProjects();
});

const git = (opts: { cwd: string; args: string[] }): string => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: ['git', '-c', 'core.hooksPath=/dev/null', ...opts.args],
    cwd: opts.cwd,
    env: GitTestEnv.of({ home: HOME }),
  });

  if (result.exitCode !== 0) {
    throw new Error(`git ${opts.args.join(' ')} failed: ${result.stderr.toString()}`);
  }

  return result.stdout.toString().trim();
};

const put = (opts: { root: string; path: string; text?: string }): void => {
  mkdirSync(dirname(join(opts.root, opts.path)), { recursive: true });
  writeFileSync(join(opts.root, opts.path), opts.text ?? 'x\n');
};

/** A made-up repository with no hooks and no remote; `tracked` is committed, `loose` is not. */
const repository = (opts: { tracked?: string[]; loose?: string[] } = {}): string => {
  const root = createProject({ files: {} });

  git({ cwd: root, args: ['init', '-q', `--template=${join(HOME, 'templates')}`] });
  git({ cwd: root, args: ['config', 'user.name', 'Test'] });
  git({ cwd: root, args: ['config', 'user.email', 'test@example.dev'] });
  git({ cwd: root, args: ['config', 'commit.gpgsign', 'false'] });

  for (const path of opts.tracked ?? []) {
    put({ root, path });
    git({ cwd: root, args: ['add', '-f', '--', path] });
  }

  git({ cwd: root, args: ['commit', '-q', '--allow-empty', '-m', 'commit'] });

  for (const path of opts.loose ?? []) {
    put({ root, path });
  }

  return root;
};

const keeps = (opts: { root: string; path: string; lookUp?: (path: string) => void }): boolean => {
  return Check.mightBeTracked({
    path: join(opts.root, opts.path),
    known: new Map(),
    lookUp: opts.lookUp,
  });
};

/** A look-up that finds no `.git` anywhere: the made-up folders of a test all sit under the repository of this checkout. */
const noGitAnywhere = (path: string): void => {
  throw Object.assign(new Error(`no ${path}`), { code: 'ENOENT' });
};

describe('TrackedEntries: what git lists is kept', () => {
  test('a tracked file, and a folder that holds one; an untracked neighbour is not kept', () => {
    const root = repository({
      tracked: ['tmp/notes.md', 'tmp/folder/deep/kept.txt'],
      loose: ['tmp/old.txt', 'tmp/folder-b/a.txt', 'tmp/note'],
    });

    expect(keeps({ root, path: 'tmp/notes.md' })).toBe(true);
    expect(keeps({ root, path: 'tmp/folder' })).toBe(true);
    expect(keeps({ root, path: 'tmp/old.txt' })).toBe(false);
    expect(keeps({ root, path: 'tmp/folder-b' })).toBe(false);
    expect(keeps({ root, path: 'tmp/note' })).toBe(false);
  });

  test('a changed file, a file staged and never committed, and one deleted on disk in a folder that stays', () => {
    const root = repository({ tracked: ['tmp/changed.txt', 'tmp/gone/file.txt'] });

    put({ root, path: 'tmp/changed.txt', text: 'other\n' });
    put({ root, path: 'tmp/staged/new.txt' });
    git({ cwd: root, args: ['add', '--', 'tmp/staged/new.txt'] });
    rmSync(join(root, 'tmp/gone/file.txt'));

    expect(keeps({ root, path: 'tmp/changed.txt' })).toBe(true);
    expect(keeps({ root, path: 'tmp/staged' })).toBe(true);
    expect(keeps({ root, path: 'tmp/gone' })).toBe(true);
  });

  test('a tracked file inside a folder git ignores', () => {
    const root = repository();

    put({ root, path: '.gitignore', text: 'tmp/\n' });
    put({ root, path: 'tmp/forced/kept.txt' });
    put({ root, path: 'tmp/ignored.txt' });
    git({ cwd: root, args: ['add', '-f', '--', 'tmp/forced/kept.txt'] });

    expect(keeps({ root, path: 'tmp/forced' })).toBe(true);
    expect(keeps({ root, path: 'tmp/ignored.txt' })).toBe(false);
  });

  test('names with spaces, quotes, a line break, non-ASCII letters, a dash and pattern characters', () => {
    const names = [
      'a b.txt',
      'q"uo\'te.txt',
      'line\nbreak.txt',
      'ghi chú.txt',
      '-dash',
      '[a]*.txt',
    ];
    const root = repository({
      tracked: names.map((name) => {
        return `tmp/${name}`;
      }),
      loose: ['tmp/a.txt'],
    });

    for (const name of names) {
      expect(keeps({ root, path: `tmp/${name}` }), JSON.stringify(name)).toBe(true);
    }

    expect(keeps({ root, path: 'tmp/a.txt' })).toBe(false);
  });

  test('a name that differs only by letter case or by Unicode form is kept', () => {
    const root = repository({ tracked: ['tmp/Notes.md', `tmp/${'é'.normalize('NFD')}.txt`] });

    expect(keeps({ root, path: 'tmp/notes.md' })).toBe(true);
    expect(keeps({ root, path: `tmp/${'é'.normalize('NFC')}.txt` })).toBe(true);
  });

  test('a submodule entry', () => {
    const root = repository();
    const commit = git({ cwd: root, args: ['rev-parse', 'HEAD'] });

    mkdirSync(join(root, 'tmp/sub'), { recursive: true });
    git({ cwd: root, args: ['update-index', '--add', '--cacheinfo', `160000,${commit},tmp/sub`] });

    expect(keeps({ root, path: 'tmp/sub' })).toBe(true);
  });

  test('a work tree whose .git is a file: its tracked files are kept, its untracked ones are not', () => {
    const root = repository({ tracked: ['tmp/kept.txt'] });
    const tree = join(createProject({ files: {} }), 'tree');

    git({ cwd: root, args: ['worktree', 'add', '-q', '--detach', tree] });
    put({ root: tree, path: 'tmp/loose.txt' });

    expect(keeps({ root: tree, path: 'tmp/kept.txt' })).toBe(true);
    expect(keeps({ root: tree, path: 'tmp/loose.txt' })).toBe(false);
  });

  test('git is asked once for a folder', () => {
    const root = repository({ tracked: ['tmp/kept.txt'], loose: ['tmp/loose.txt'] });
    const known = new Map<string, ReadonlySet<string> | null>();

    const ask = (name: string): boolean => {
      return Check.mightBeTracked({ path: join(root, 'tmp', name), known });
    };

    expect(ask('kept.txt')).toBe(true);
    writeFileSync(join(root, '.git', 'index'), 'broken');
    expect(ask('loose.txt')).toBe(false);
    expect(known.size).toBe(1);
  });
});

describe('TrackedEntries: when git cannot answer', () => {
  const broken = (): string => {
    const root = repository({ loose: ['tmp/loose.txt'] });

    writeFileSync(join(root, '.git', 'index'), 'broken');

    return root;
  };

  test('a repository git fails in keeps everything', () => {
    expect(keeps({ root: broken(), path: 'tmp/loose.txt' })).toBe(true);
  });

  test('no git program keeps everything in a repository', () => {
    const root = repository({ loose: ['tmp/loose.txt'] });
    const path = process.env.PATH;

    process.env.PATH = join(HOME, 'templates');

    try {
      expect(keeps({ root, path: 'tmp/loose.txt' })).toBe(true);
    } finally {
      process.env.PATH = path;
    }
  });

  test('a .git file that leads nowhere keeps everything', () => {
    const root = createProject({
      files: { '.git': 'gitdir: /nowhere/at/all\n', 'tmp/a.txt': 'x' },
    });

    expect(keeps({ root, path: 'tmp/a.txt' })).toBe(true);
  });

  test('a .git that is a link, even to nothing, keeps everything', () => {
    const root = createProject({ files: { 'tmp/a.txt': 'x' } });

    symlinkSync(join(root, 'nothing'), join(root, '.git'));

    expect(keeps({ root, path: 'tmp/a.txt' })).toBe(true);
  });

  test('a folder reached through a link is looked up from where it really is', () => {
    const real = createProject({
      files: { '.git': 'gitdir: /nowhere/at/all\n', 'deep/tmp/a.txt': 'x' },
    });
    const other = createProject({ files: {} });
    const asked: string[] = [];

    symlinkSync(join(real, 'deep'), join(other, 'link'));
    keeps({
      root: other,
      path: 'link/tmp/a.txt',
      lookUp: (path) => {
        asked.push(path);
        noGitAnywhere(path);
      },
    });

    expect(asked).toContain(join(real, '.git'));
  });

  test('an error while looking for .git counts as might belong to git', () => {
    const root = createProject({ files: { 'tmp/a.txt': 'x' } });

    const lookUp = (path: string): void => {
      throw Object.assign(new Error(`refused ${path}`), { code: 'EACCES' });
    };

    expect(keeps({ root, path: 'tmp/a.txt', lookUp })).toBe(true);
  });

  test('with no .git in the folder or above it, nothing is kept: cleaned as before', () => {
    const root = createProject({ files: { 'tmp/a.txt': 'x' } });
    const asked: string[] = [];

    const lookUp = (path: string): void => {
      asked.push(path);
      noGitAnywhere(path);
    };

    expect(keeps({ root, path: 'tmp/a.txt', lookUp })).toBe(false);
    expect(asked[0]).toBe(join(root, 'tmp', '.git'));
    expect(asked.at(-1)).toBe(`${sep}.git`);
  });
});

describe('the environment of a test git', () => {
  test('drops every variable that points at a repository, an index or objects, and keeps the private home', () => {
    const names = [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_INDEX_FILE',
      'GIT_COMMON_DIR',
      'GIT_OBJECT_DIRECTORY',
      'GIT_ALTERNATE_OBJECT_DIRECTORIES',
      'GIT_TEMPLATE_DIR',
      'GIT_CONFIG',
      'GIT_TRACE',
      'GIT_TRACE2_EVENT',
    ];
    const earlier = new Map(
      names.map((name) => {
        return [name, process.env[name]];
      }),
    );

    // Made-up values, and no git runs while they are set.
    for (const name of names) {
      process.env[name] = join(HOME, 'made-up');
    }

    try {
      const env = GitTestEnv.of({ home: HOME });

      for (const name of names) {
        expect(env[name], name).toBeUndefined();
      }

      expect(env.HOME).toBe(HOME);
      expect(env.GIT_CONFIG_GLOBAL).toBe('/dev/null');
    } finally {
      for (const [name, value] of earlier) {
        if (value === undefined) {
          delete process.env[name];
          continue;
        }

        process.env[name] = value;
      }
    }
  });
});

describe('TrackedEntries: an answer about another repository keeps everything', () => {
  /** A project inside a valid repository, with a file in its tmp folder; `damage` makes the project's own `.git`. */
  const inside = (damage: (git: string) => void): string => {
    const outer = repository();
    const root = join(outer, 'project');

    put({ root, path: 'tmp/keep.txt' });
    damage(join(root, '.git'));

    return root;
  };

  for (const [name, damage] of [
    [
      'a link to nothing',
      (path: string) => {
        return symlinkSync(`${path}-nowhere`, path);
      },
    ],
    [
      'an empty folder',
      (path: string) => {
        return mkdirSync(path);
      },
    ],
    [
      'a damaged folder',
      (path: string) => {
        mkdirSync(path);
        writeFileSync(join(path, 'HEAD'), 'damaged');
      },
    ],
  ] satisfies [string, (path: string) => void][]) {
    test(`the project's own .git is ${name}`, () => {
      expect(keeps({ root: inside(damage), path: 'tmp/keep.txt' })).toBe(true);
    });
  }

  test("the project's own .git folder cannot be read", () => {
    const root = inside((path) => {
      return mkdirSync(path, { mode: 0o000 });
    });

    try {
      expect(keeps({ root, path: 'tmp/keep.txt' })).toBe(true);
    } finally {
      chmodSync(join(root, '.git'), 0o700);
    }
  });
});

describe('TrackedEntries: an answer that starts from another folder keeps everything', () => {
  test('core.bare in a normal checkout', () => {
    const root = repository({ tracked: ['tmp/keep.txt'] });

    git({ cwd: root, args: ['config', 'core.bare', 'true'] });

    expect(keeps({ root, path: 'tmp/keep.txt' })).toBe(true);
  });

  test('core.worktree set to a folder inside a tmp entry', () => {
    const root = repository({ tracked: ['tmp/entry/keep.txt'] });

    git({ cwd: root, args: ['config', 'core.worktree', join(root, 'tmp', 'entry')] });

    expect(keeps({ root, path: 'tmp/entry' })).toBe(true);
  });
});

describe('TrackedEntries: whole paths are compared', () => {
  const staged = (root: string, path: string): void => {
    const blob = git({ cwd: root, args: ['hash-object', '-w', '--stdin'] });

    git({ cwd: root, args: ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`] });
  };

  test('a parent folder the index spells in another letter case', () => {
    const root = repository({ loose: ['tools/tmp/keep.txt', 'tools/tmp/loose.txt'] });

    staged(root, 'tools/Tmp/keep.txt');

    expect(keeps({ root, path: 'tools/tmp/keep.txt' })).toBe(true);
    expect(keeps({ root, path: 'tools/tmp/loose.txt' })).toBe(false);
  });

  test('letter forms that fold to more than one letter', () => {
    const root = repository({ tracked: ['tmp/straße.txt', 'tmp/ſun.txt'] });

    expect(keeps({ root, path: 'tmp/STRASSE.TXT' })).toBe(true);
    expect(keeps({ root, path: 'tmp/sun.txt' })).toBe(true);
  });

  test('a project in a folder below the top of the repository', () => {
    const root = repository({ tracked: ['a/b/tmp/kept.txt'], loose: ['a/b/tmp/loose.txt'] });

    expect(keeps({ root, path: 'a/b/tmp/kept.txt' })).toBe(true);
    expect(keeps({ root, path: 'a/b/tmp/loose.txt' })).toBe(false);
  });
});

describe('TrackedEntries: an answer that was cut off keeps everything', () => {
  /** Runs `check` with a made-up `git` first on the path: it names the folder it is in as the top, then prints `listed`. */
  const withGit = (listed: string, check: () => void): void => {
    const bin = createProject({
      files: {
        git: `#!/bin/sh\ncase "$*" in *rev-parse*) pwd -P ;; *) printf '${listed}' ;; esac\n`,
      },
    });
    const path = process.env.PATH;

    chmodSync(join(bin, 'git'), 0o700);
    process.env.PATH = `${bin}:${path}`;

    try {
      check();
    } finally {
      process.env.PATH = path;
    }
  };

  test('a listing that does not end in a NUL byte', () => {
    const root = repository({ loose: ['tmp/loose.txt'] });

    withGit('tmp/a', () => {
      expect(keeps({ root, path: 'tmp/loose.txt' })).toBe(true);
    });
  });

  test('a query gives no answer for output over its limit, even output that ends in a NUL byte at the limit', () => {
    const answer = GitQueries.run({
      program: process.execPath,
      args: ['-e', "process.stdout.write('abcdefg\\0'.repeat(500000))"],
      cwd: HOME,
      raw: true,
      maxBuffer: 800,
    });

    expect(answer).toBeUndefined();
  });
});

describe('the automatic clean and a tracked file in a release candidate', () => {
  test('a shipped candidate with a tracked file stays; one with none still goes', () => {
    const tracked = '.agents/local/release-candidates/1.0.0/notes.md';
    const loose = '.agents/local/release-candidates/2.0.0/notes.md';
    const root = repository({ tracked: [tracked], loose: [loose] });

    put({ root, path: '.agents/local/vulcan.manifest.json', text: '{}' });
    git({ cwd: root, args: ['tag', 'v1.0.0'] });
    git({ cwd: root, args: ['tag', 'v2.0.0'] });

    AutoCleanRun.run({ root });

    expect(existsSync(join(root, loose))).toBe(false);
    expect(existsSync(join(root, tracked))).toBe(true);
  });
});

describe('TrackedEntries: a repository with no .git entry', () => {
  /** A folder that holds a repository's files directly, with `core.worktree` set to `tree` inside it, and one tracked file. */
  const direct = (opts: { folder: string; tree: string }): void => {
    const { folder } = opts;
    const tree = join(folder, opts.tree);

    mkdirSync(folder, { recursive: true });
    git({
      cwd: folder,
      args: ['init', '-q', '--bare', `--template=${join(HOME, 'templates')}`],
    });
    git({ cwd: folder, args: ['config', 'core.bare', 'false'] });
    git({ cwd: folder, args: ['config', 'core.worktree', tree] });
    put({ root: tree, path: 'keep.txt' });
    git({ cwd: folder, args: [`--git-dir=${folder}`, 'add', '-f', '--', join(tree, 'keep.txt')] });
  };

  for (const [name, tree, asked] of [
    ['itself', '.', 'keep.txt'],
    ['a folder inside it', 'tmp', 'tmp/keep.txt'],
  ]) {
    test(`core.worktree set to ${name}, with no .git above: kept`, () => {
      const folder = createProject({ files: {} });

      direct({ folder, tree });

      expect(keeps({ root: folder, path: asked, lookUp: noGitAnywhere })).toBe(true);
    });

    test(`core.worktree set to ${name}, inside another repository: kept`, () => {
      const outer = repository({ tracked: ['own.txt'] });
      const folder = join(outer, 'inner');

      direct({ folder, tree });

      expect(keeps({ root: folder, path: asked })).toBe(true);
    });
  }
});

describe('TrackedEntries: an empty list keeps everything', () => {
  test('a repository whose index is gone', () => {
    const root = repository({ tracked: ['tmp/keep.txt'] });

    rmSync(join(root, '.git', 'index'));

    expect(keeps({ root, path: 'tmp/keep.txt' })).toBe(true);
  });

  test('a repository whose index is a link to nothing', () => {
    const root = repository({ tracked: ['tmp/keep.txt'] });
    const index = join(root, '.git', 'index');

    rmSync(index);
    symlinkSync(`${index}-nowhere`, index);

    expect(keeps({ root, path: 'tmp/keep.txt' })).toBe(true);
  });

  test('a repository that tracks nothing', () => {
    const root = repository({ loose: ['tmp/loose.txt'] });

    expect(keeps({ root, path: 'tmp/loose.txt' })).toBe(true);
  });
});
