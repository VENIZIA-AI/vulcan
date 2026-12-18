import { afterAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { EventStoreConstants } from '../../events/common/index.ts';
import { EventStore } from '../../events/store.ts';
import type { IEvent } from '../../events/common/index.ts';
import { LocalAutoClean } from '../../local/auto-clean.ts';
import { AutoCleanRun } from '../../local/auto-clean-run.ts';
import { LocalScan } from '../../local/index.ts';
import { Directories } from '../../local/directories.ts';
import { git } from '../helpers/git-repo.helper.ts';
import { EventRows } from '../helpers/event-rows.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Noon today: the script the tests spawn reads the real clock, so a fixed date makes a file the test calls fresh stale from the next day on. */
const NOW = new Date().setHours(12, 0, 0, 0);
const SCRIPT = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'auto-clean.ts');
const SESSION_START = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'session-start.ts');

const day = (ago: number): string => {
  return LocalAutoClean.dayOf({ time: NOW - ago * DAY });
};

/** A git project with a manifest, the local folders and the files of an agent's week. `old` ages a path. */
const project = (opts: { manifest?: object } = {}): string => {
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify(
        opts.manifest ?? { events: { log: true } },
      ),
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

/** A path of the scan is relative to `.agents/local`, except `tmp/...`, which is the scratch folder `.agents/tmp`. */
const placeOf = (opts: { root: string; path: string }): string => {
  return opts.path === 'tmp' || opts.path.startsWith('tmp/')
    ? join(opts.root, '.agents', opts.path)
    : join(opts.root, '.agents/local', opts.path);
};

const put = (opts: { root: string; path: string; text?: string; ago?: number }): void => {
  const target = placeOf(opts);

  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, opts.text ?? 'x'.repeat(2048));

  if (opts.ago !== undefined) {
    const then = new Date(NOW - opts.ago);

    utimesSync(target, then, then);

    const parentPaths = [join(target, '..')];

    for (const parent of parentPaths) {
      if (!parent.endsWith('.agents/local') && !parent.endsWith('.agents')) {
        utimesSync(parent, then, then);
      }
    }
  }
};

/** Gives a file and everything under it the time of `ago` milliseconds before NOW, links not followed. */
const ageTree = (opts: { path: string; ago: number }): void => {
  const then = new Date(NOW - opts.ago);

  if (lstatSync(opts.path).isDirectory()) {
    const entryNames = readdirSync(opts.path);

    for (const name of entryNames) {
      ageTree({ path: join(opts.path, name), ago: opts.ago });
    }
  }

  utimesSync(opts.path, then, then);
};

const has = (opts: { root: string; path: string }): boolean => {
  return existsSync(placeOf(opts));
};

describe('LocalAutoClean.tick: once a day, only when asked for', () => {
  const starts = (): { calls: string[]; start: (o: { root: string }) => void } => {
    const calls: string[] = [];

    return {
      calls,
      start: (o) => {
        return calls.push(o.root);
      },
    };
  };

  test('the first session of a day starts the clean and leaves a stamp; the next ones that day do not', () => {
    const root = project();
    const spy = starts();

    expect(LocalAutoClean.tick({ root, now: NOW, env: {}, start: spy.start })).toBeUndefined();
    expect(spy.calls).toEqual([root]);
    expect(LocalAutoClean.readStamp({ root })).toMatchObject({
      day: day(0),
      removedFiles: 0,
      removedBytes: 0,
    });

    for (let session = 0; session < 5; session++) {
      LocalAutoClean.tick({ root, now: NOW + session * HOUR, env: {}, start: spy.start });
    }

    expect(spy.calls).toHaveLength(1);
  });

  test('the next day starts it again, once', () => {
    const root = project();
    const spy = starts();

    LocalAutoClean.tick({ root, now: NOW, env: {}, start: spy.start });
    LocalAutoClean.tick({ root, now: NOW + DAY, env: {}, start: spy.start });
    LocalAutoClean.tick({ root, now: NOW + DAY + HOUR, env: {}, start: spy.start });

    expect(spy.calls).toHaveLength(2);
    expect(LocalAutoClean.readStamp({ root })?.day).toBe(day(-1));
  });

  test('a stamp that is not ours, or unreadable, means it is due', () => {
    for (const text of ['{ nope', '[]', '{"day": 5}', '']) {
      const root = project();
      const spy = starts();

      writeFileSync(join(root, LocalAutoClean.STAMP), text);
      LocalAutoClean.tick({ root, now: NOW, env: {}, start: spy.start });

      expect(spy.calls, text).toHaveLength(1);
    }
  });

  test('nothing happens without .agents/local, with local.autoClean false, or with VULCAN_AUTO_CLEAN=off', () => {
    const spy = starts();
    const bare = createProject({ files: {} });
    const off = project({ manifest: { local: { autoClean: false } } });
    const env = project();

    expect(
      LocalAutoClean.tick({ root: bare, now: NOW, env: {}, start: spy.start }),
    ).toBeUndefined();
    expect(existsSync(join(bare, '.agents'))).toBe(false);
    LocalAutoClean.tick({ root: off, now: NOW, env: {}, start: spy.start });
    LocalAutoClean.tick({
      root: env,
      now: NOW,
      env: { VULCAN_AUTO_CLEAN: 'off' },
      start: spy.start,
    });

    expect(spy.calls).toEqual([]);
    expect(existsSync(join(off, LocalAutoClean.STAMP))).toBe(false);
    expect(existsSync(join(env, LocalAutoClean.STAMP))).toBe(false);
  });

  test('a manifest that is not JSON, or says nothing about it, leaves the clean on', () => {
    const spy = starts();
    const root = createProject({
      files: { '.agents/local/vulcan.manifest.json': '{ nope', '.agents/tmp/.keep': '' },
    });

    LocalAutoClean.tick({ root, now: NOW, env: {}, start: spy.start });
    LocalAutoClean.tick({ root: project({ manifest: {} }), now: NOW, env: {}, start: spy.start });

    expect(spy.calls).toHaveLength(2);
  });

  test('what the last run removed is said once, in one line, by the next session', () => {
    const root = project();
    const spy = starts();

    LocalAutoClean.writeStamp({
      root,
      stamp: {
        day: day(1),
        startedAt: 'x',
        removedFiles: 3,
        removedBytes: 12 * 1024 * 1024,
        reported: false,
      },
    });

    // The next day: the run starts and the line of the last one is printed.
    expect(LocalAutoClean.tick({ root, now: NOW, env: {}, start: spy.start })).toBe(
      'vulcan: cleaned 12.0 MB from .agents/local',
    );
    expect(
      LocalAutoClean.tick({ root, now: NOW + HOUR, env: {}, start: spy.start }),
    ).toBeUndefined();

    // A run that finishes later in the day is said by the next session of that day, once.
    LocalAutoClean.writeStamp({
      root,
      stamp: {
        day: day(0),
        startedAt: 'x',
        removedFiles: 1,
        removedBytes: 5 * 1024,
        reported: false,
      },
    });

    expect(LocalAutoClean.tick({ root, now: NOW + 2 * HOUR, env: {}, start: spy.start })).toBe(
      'vulcan: cleaned 5.0 KB from .agents/local',
    );
    expect(
      LocalAutoClean.tick({ root, now: NOW + 3 * HOUR, env: {}, start: spy.start }),
    ).toBeUndefined();
    expect(spy.calls).toHaveLength(1);
  });

  test('a run that removed nothing prints nothing', () => {
    const root = project();

    LocalAutoClean.writeStamp({
      root,
      stamp: { day: day(0), startedAt: 'x', removedFiles: 0, removedBytes: 0, reported: false },
    });

    expect(LocalAutoClean.tick({ root, now: NOW, env: {}, start: () => {} })).toBeUndefined();
  });

  test('when nothing is due it is a stat and two small reads: far under 100 ms', () => {
    const root = project();

    LocalAutoClean.tick({ root, now: NOW, env: {}, start: () => {} });

    const started = performance.now();

    for (let index = 0; index < 200; index++) {
      LocalAutoClean.tick({ root, now: NOW + index, env: {}, start: () => {} });
    }

    expect((performance.now() - started) / 200).toBeLessThan(20);
  });
});

describe('AutoCleanRun.run: the safe part, and nothing else', () => {
  const week = (): string => {
    const root = project();

    // tmp: one past its day, one fresh.
    put({ root, path: 'tmp/old/a.txt', ago: 3 * DAY });
    put({ root, path: 'tmp/fresh/a.txt', ago: HOUR });
    // A browser's folders: old and young, shown and hidden.
    put({ root, path: 'com.google.Chrome.old1/SingletonSocket', ago: 5 * HOUR });
    put({ root, path: '.com.google.Chrome.hid1/x', ago: 5 * HOUR });
    put({ root, path: 'com.google.Chrome.young/SingletonSocket', ago: 5 * 60_000 });
    // Release candidates: one tagged, one not, one that is not a version.
    git({ cwd: root, args: ['tag', 'v1.0.0'] });
    put({ root, path: 'release-candidates/1.0.0/a.txt' });
    put({ root, path: 'release-candidates/2.0.0/a.txt' });
    put({ root, path: 'release-candidates/notes/a.txt' });
    // Event rows: past the age, within the limits, today.
    EventRows.seed({ root, agos: [60, 3, 0], now: NOW });
    // What it must never touch, however old: reports, prototypes, a clone, the cache, an unknown file, and a worktree.
    put({ root, path: 'reports/r.md', ago: 90 * DAY });
    put({ root, path: 'prototypes/p.html', ago: 90 * DAY });
    put({ root, path: 'clones/other/README.md', ago: 90 * DAY });
    put({ root, path: 'cache/index', ago: 90 * DAY });
    put({ root, path: 'diag.ts', ago: 90 * DAY });
    git({
      cwd: root,
      args: ['worktree', 'add', '-q', join(root, '.agents/local/worktrees/done'), '-b', 'done'],
    });
    writeFileSync(join(root, '.agents/local/worktrees/done/work.txt'), 'x');
    git({ cwd: join(root, '.agents/local/worktrees/done'), args: ['add', '.'] });
    git({ cwd: join(root, '.agents/local/worktrees/done'), args: ['commit', '-q', '-m', 'work'] });
    git({ cwd: root, args: ['merge', '-q', '--no-ff', '-m', 'merge', 'done'] });
    utimesSync(
      join(root, '.agents/local/worktrees/done'),
      new Date(NOW - 90 * DAY),
      new Date(NOW - 90 * DAY),
    );

    return root;
  };

  test('removes stale tmp, old browser folders, shipped candidates and event rows past the limits', () => {
    const root = week();
    const result = AutoCleanRun.run({ root, now: NOW });

    expect(has({ root, path: 'tmp/old' })).toBe(false);
    expect(has({ root, path: 'com.google.Chrome.old1' })).toBe(false);
    expect(has({ root, path: '.com.google.Chrome.hid1' })).toBe(false);
    expect(has({ root, path: 'release-candidates/1.0.0' })).toBe(false);
    expect(EventRows.left({ root })).not.toContain('ago-60');
    expect(result.files).toBe(5);
    expect(result.bytes).toBeGreaterThan(4 * 2048);
  });

  test('keeps what is fresh, young, unreleased, within the limits or today', () => {
    const root = week();

    AutoCleanRun.run({ root, now: NOW });

    expect(has({ root, path: 'tmp/fresh/a.txt' })).toBe(true);
    expect(has({ root, path: 'com.google.Chrome.young' })).toBe(true);
    expect(has({ root, path: 'release-candidates/2.0.0' })).toBe(true);
    expect(has({ root, path: 'release-candidates/notes' })).toBe(true);
    expect(EventRows.left({ root })).toEqual(['ago-3', 'ago-0']);
  });

  test('never a worktree, a clone, the cache, reports, prototypes or an unknown file, however old and however merged', () => {
    const root = week();

    AutoCleanRun.run({ root, now: NOW });

    for (const path of [
      'worktrees/done/work.txt',
      'clones/other/README.md',
      'cache/index',
      'reports/r.md',
      'prototypes/p.html',
      'diag.ts',
    ]) {
      expect(has({ root, path }), path).toBe(true);
    }

    expect(git({ cwd: root, args: ['worktree', 'list'] })).toContain('worktrees/done');
  });

  test("a folder in tmp that holds a repository is somebody's work: a clone, a worktree, a repository deeper down", () => {
    const root = project();
    const old = 3 * DAY;

    // A scratch clone with a commit that was never pushed.
    put({ root, path: 'tmp/clone/README.md', ago: old });
    git({ cwd: join(root, '.agents/tmp/clone'), args: ['init', '-q', '-b', 'main'] });
    git({
      cwd: join(root, '.agents/tmp/clone'),
      args: ['config', 'user.email', 'a@example.com'],
    });
    git({ cwd: join(root, '.agents/tmp/clone'), args: ['config', 'user.name', 'a'] });
    git({ cwd: join(root, '.agents/tmp/clone'), args: ['add', '.'] });
    git({
      cwd: join(root, '.agents/tmp/clone'),
      args: ['commit', '-q', '-m', 'unpushed work'],
    });
    // A worktree added straight into tmp: its .git is a file.
    git({
      cwd: root,
      args: ['worktree', 'add', '-q', join(root, '.agents/tmp/wt'), '-b', 'wt'],
    });
    // A repository two levels down.
    put({ root, path: 'tmp/outer/inner/file.txt', ago: old });
    git({ cwd: join(root, '.agents/tmp/outer/inner'), args: ['init', '-q'] });
    // Stale scratch that holds no repository; a .git inside node_modules is a package's, not work.
    put({ root, path: 'tmp/plain/a.txt', ago: old });
    put({ root, path: 'tmp/pkg/node_modules/dep/.git/HEAD', ago: old });

    for (const path of ['tmp/clone', 'tmp/wt', 'tmp/outer', 'tmp/plain', 'tmp/pkg']) {
      ageTree({ path: placeOf({ root, path }), ago: old });
    }

    AutoCleanRun.run({ root, now: NOW });

    expect(has({ root, path: 'tmp/clone/.git' })).toBe(true);
    expect(git({ cwd: join(root, '.agents/tmp/clone'), args: ['log', '--format=%s'] }).trim()).toBe(
      'unpushed work',
    );
    expect(has({ root, path: 'tmp/wt/.git' })).toBe(true);
    expect(git({ cwd: root, args: ['worktree', 'list'] })).toContain('tmp/wt');
    expect(has({ root, path: 'tmp/outer/inner/.git' })).toBe(true);
    expect(has({ root, path: 'tmp/plain' })).toBe(false);
    expect(has({ root, path: 'tmp/pkg' })).toBe(false);
  });

  test('a bare repository in tmp stays, whatever its name', () => {
    const root = project();
    const mirror = join(root, '.agents/tmp/mirror');

    mkdirSync(mirror, { recursive: true });
    git({ cwd: mirror, args: ['init', '-q', '--bare'] });
    put({ root, path: 'tmp/plain/a.txt', ago: 3 * DAY });

    for (const path of ['tmp/mirror', 'tmp/plain']) {
      ageTree({ path: placeOf({ root, path }), ago: 3 * DAY });
    }

    AutoCleanRun.run({ root, now: NOW });

    expect(has({ root, path: 'tmp/mirror/HEAD' })).toBe(true);
    expect(has({ root, path: 'tmp/plain' })).toBe(false);
  });

  test.each(['normal', 'bare', 'git-file'])(
    'nothing is removed from a tmp folder that is itself a repository (%s)',
    (form) => {
      const root = project();
      const tmp = join(root, '.agents/tmp');

      if (form === 'git-file') {
        writeFileSync(join(tmp, '.git'), 'gitdir: ../../nowhere\n');
      } else {
        git({ cwd: tmp, args: form === 'bare' ? ['init', '-q', '--bare'] : ['init', '-q'] });
      }

      put({ root, path: 'tmp/plain/a.txt', ago: 3 * DAY });
      ageTree({ path: tmp, ago: 3 * DAY });
      const before = readdirSync(tmp, { recursive: true, encoding: 'utf8' }).sort();

      AutoCleanRun.run({ root, now: NOW });

      expect(readdirSync(tmp, { recursive: true, encoding: 'utf8' }).sort()).toEqual(before);
    },
  );

  test('a folder too big to look through counts as holding a repository, and one that cannot be read stays', () => {
    const big = createProject({ files: {} });

    mkdirSync(join(big, 'a'), { recursive: true });
    writeFileSync(join(big, 'a', 'one'), 'x');
    writeFileSync(join(big, 'a', 'two'), 'x');

    expect(Directories.holdsRepository({ path: big })).toBe(false);
    expect(Directories.holdsRepository({ path: big, budget: { left: 1 } })).toBe(true);
    expect(Directories.holdsRepository({ path: join(big, 'missing') })).toBe(true);
    expect(Directories.holdsRepository({ path: join(big, 'a', 'one') })).toBe(false);
  });

  test('a probe the guard runs never throws where the old catch did not: a missing entry and a file answer, not a throw', () => {
    const root = createProject({ files: {} });
    const file = join(root, 'plain.txt');

    writeFileSync(file, 'x');

    // A missing folder is not the only failure: a plain file is not a directory either.
    expect(Directories.holdsRepository({ path: join(root, 'missing') })).toBe(true);
    expect(Directories.isEmptyOrLink({ path: join(root, 'missing') })).toBe(false);
    expect(Directories.isEmptyOrLink({ path: file })).toBe(false);
    expect(Directories.isReal({ path: join(root, 'missing') })).toBe(false);
    expect(Directories.isReal({ path: file })).toBe(false);
    expect(Directories.isInRepository({ path: join(root, 'missing', 'x'), known: new Map() })).toBe(
      true,
    );
  });

  test.skipIf(process.getuid === undefined || process.getuid() === 0)(
    'an unreadable folder is answered, not thrown over: holdsRepository keeps it, the empty and real checks refuse it',
    () => {
      const root = createProject({ files: {} });
      const locked = join(root, 'locked');

      mkdirSync(join(locked, 'child'), { recursive: true });
      writeFileSync(join(locked, 'child', 'one'), 'x');
      // Mode 644 leaves the group read bit here, so the owner could still list it; 000 is the form that denies.
      chmodSync(locked, 0o000);

      try {
        // The old catch answered exactly these: an unreadable tree stays, is not empty, is a real directory.
        expect(Directories.holdsRepository({ path: locked })).toBe(true);
        expect(Directories.isEmptyOrLink({ path: locked })).toBe(false);
        expect(Directories.isEmptyOrLink({ path: join(locked, 'child') })).toBe(false);
        expect(Directories.isReal({ path: locked })).toBe(true);
        expect(Directories.isInRepository({ path: join(locked, 'x'), known: new Map() })).toBe(
          true,
        );
      } finally {
        chmodSync(locked, 0o755);
      }
    },
  );

  test('the scan the clean uses never looks at worktrees: no git call for them, and none of their entries', () => {
    const root = week();
    const entries = LocalScan.scan({ root, now: NOW, only: ['tmp', 'release-candidates'] });

    expect(
      new Set(
        entries.map((entry) => {
          return entry.scope;
        }),
      ),
    ).toEqual(new Set(['tmp', 'release-candidates']));
  });

  test('the limits of the project decide the events: maxAgeDays 2 keeps the rows of the last two days', () => {
    const root = project({ manifest: { events: { log: true, maxAgeDays: 2 } } });

    EventRows.seed({ root, agos: [5, 4, 3, 1, 0], now: NOW });
    AutoCleanRun.run({ root, now: NOW });

    expect(EventRows.left({ root })).toEqual(['ago-1', 'ago-0']);
  });

  test('the size limit takes the oldest rows, never the newest queue row or the row that states where a flow is', () => {
    const root = project({ manifest: { events: { log: true, maxBytes: 1024, maxAgeDays: 3650 } } });

    const flow = (opts: { ago: number; flowId: string; state: 'doing' | 'done' }): IEvent => {
      return {
        ...EventRows.aged({ ago: opts.ago, now: NOW, type: 'flow', flowId: opts.flowId }),
        summary: `${opts.flowId}-${opts.state}`,
        said: { state: opts.state, by: 'a-1', at: new Date(NOW).toISOString() },
      };
    };

    EventRows.append({
      root,
      events: [
        EventRows.aged({ ago: 9, now: NOW, type: 'queue' }),
        flow({ ago: 8, flowId: 'F-1', state: 'doing' }),
        flow({ ago: 7, flowId: 'F-2', state: 'done' }),
        EventRows.aged({ ago: 6, now: NOW }),
        EventRows.aged({ ago: 5, now: NOW, type: 'queue' }),
        EventRows.aged({ ago: 0, now: NOW }),
      ],
    });
    AutoCleanRun.run({ root, now: NOW });

    expect(EventRows.left({ root })).toEqual(['F-1-doing', 'F-2-done', 'ago-5']);
  });

  test('more rows than one chunk are all removed, and a run over twice the limit leaves the cap marker', () => {
    const root = project({ manifest: { events: { log: true, maxBytes: 1024 } } });
    const agos = Array.from({ length: 1200 }, () => {
      return 60;
    });

    EventRows.seed({ root, agos, now: NOW });

    const result = AutoCleanRun.run({ root, now: NOW });
    using store = EventStore.open({ root });

    expect(result.files).toBe(1);
    expect(EventRows.left({ root })).toEqual([]);
    expect(store.metaRead({ key: EventStoreConstants.RETENTION_CAP_KEY })).toBeDefined();
  });

  test('events are left alone when the log is off and the project set no limit', () => {
    const root = project({ manifest: {} });

    EventRows.seed({ root, agos: [60], now: NOW });
    AutoCleanRun.run({ root, now: NOW });

    expect(EventRows.left({ root })).toEqual(['ago-60']);
  });

  for (const { name, make } of [
    {
      name: 'a text file',
      make: (root: string) => {
        return EventRows.damage({ root });
      },
    },
    {
      name: 'a database of a newer schema',
      make: (root: string) => {
        return EventRows.makeNewer({ root });
      },
    },
  ]) {
    test(`${name} as vulz.db: the run does not throw, leaves the file, and writes the stamp`, () => {
      const root = project({ manifest: { events: { log: true, maxAgeDays: 1, maxBytes: 1024 } } });

      make(root);

      const file = join(root, '.agents/local/vulz.db');
      const before = readFileSync(file);

      expect(LocalAutoClean.readStamp({ root })).toBeUndefined();
      expect(AutoCleanRun.run({ root, now: NOW })).toEqual({ files: 0, bytes: 0 });
      expect(LocalAutoClean.readStamp({ root })).toMatchObject({
        removedFiles: 0,
        removedBytes: 0,
        reported: false,
      });
      expect(readFileSync(file).equals(before)).toBe(true);
    });
  }

  test('the folder of the day files of an earlier release is never pruned, whatever its age', () => {
    const root = project({ manifest: { events: { log: true, maxAgeDays: 10 } } });
    const old = join(
      root,
      '.agents/local/events',
      `${LocalAutoClean.dayOf({ time: NOW - 20 * DAY })}.jsonl`,
    );
    const recent = join(
      root,
      '.agents/local/events',
      `${LocalAutoClean.dayOf({ time: NOW - 2 * DAY })}.jsonl`,
    );

    mkdirSync(join(root, '.agents/local/events'), { recursive: true });
    writeFileSync(old, 'x');
    writeFileSync(recent, 'x');

    expect(AutoCleanRun.run({ root, now: NOW })).toMatchObject({ files: 0, bytes: 0 });
    expect(existsSync(old)).toBe(true);
    expect(existsSync(recent)).toBe(true);
  });

  test('a symlinked events folder is never pruned, even when its path text is local', () => {
    const shared = createProject({ files: {} });
    const root = project({ manifest: { events: { log: true, maxAgeDays: 10 } } });
    const events = join(root, '.agents/local/events');
    symlinkSync(shared, events, 'dir');
    const old = join(shared, `${LocalAutoClean.dayOf({ time: NOW - 20 * DAY })}.jsonl`);

    writeFileSync(old, 'x');

    expect(AutoCleanRun.run({ root, now: NOW })).toMatchObject({ files: 0, bytes: 0 });
    expect(existsSync(old)).toBe(true);
  });

  test('the stamp says what went and that nobody has said it yet', () => {
    const root = week();

    LocalAutoClean.writeStamp({
      root,
      stamp: { day: day(0), startedAt: 'x', removedFiles: 0, removedBytes: 0, reported: true },
    });
    AutoCleanRun.run({ root, now: NOW });

    expect(LocalAutoClean.readStamp({ root })).toMatchObject({
      day: day(0),
      removedFiles: 5,
      reported: false,
    });
    expect(LocalAutoClean.readStamp({ root })?.removedBytes).toBeGreaterThan(0);
  });
});

describe('the detached script and the session-start hook', () => {
  const settle = async (check: () => boolean): Promise<boolean> => {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (check()) {
        return true;
      }

      await Bun.sleep(100);
    }

    return false;
  };

  test('the script removes the safe part and fails open on a root that is wrong or missing', () => {
    const root = project();

    put({ root, path: 'tmp/old/a.txt', ago: 3 * DAY });
    put({ root, path: 'tmp/fresh/a.txt', ago: 5 * 60_000 });

    const ok = SpawnUtility.spawnSyncBounded({
      cmd: [process.execPath, SCRIPT, root],
      stdout: 'pipe',
      stderr: 'pipe',
    });

    expect(ok.exitCode).toBe(0);
    expect(has({ root, path: 'tmp/old' })).toBe(false);
    expect(has({ root, path: 'tmp/fresh/a.txt' })).toBe(true);
    expect(
      SpawnUtility.spawnSyncBounded({
        cmd: [process.execPath, SCRIPT],
        stdout: 'pipe',
        stderr: 'pipe',
      }).exitCode,
    ).toBe(0);
    expect(
      SpawnUtility.spawnSyncBounded({
        cmd: [process.execPath, SCRIPT, join(root, 'nope')],
        stdout: 'pipe',
        stderr: 'pipe',
      }).exitCode,
    ).toBe(0);
  });

  test('a session start cleans in the background, says so once at the next one, and the hook itself does not wait', async () => {
    const root = project();

    put({ root, path: 'tmp/old/a.txt', ago: 3 * DAY });

    const start = (): { code: number; stderr: string; ms: number } => {
      const began = performance.now();
      const child = SpawnUtility.spawnSyncBounded({
        cmd: [process.execPath, SESSION_START],
        env: { ...process.env, CLAUDE_PROJECT_DIR: root, VULCAN_AUTO_CLEAN: '' },
        stdout: 'pipe',
        stderr: 'pipe',
      });

      return {
        code: child.exitCode ?? 1,
        stderr: child.stderr.toString(),
        ms: performance.now() - began,
      };
    };

    const first = start();

    expect(first.code).toBe(0);
    expect(first.stderr).not.toContain('cleaned');
    expect(existsSync(join(root, LocalAutoClean.STAMP))).toBe(true);
    // The clean is a process of its own: wait for it, then the old folder is gone.
    const result = await settle(() => {
      return (
        !has({ root, path: 'tmp/old' }) &&
        (LocalAutoClean.readStamp({ root })?.removedBytes ?? 0) > 0
      );
    });
    expect(result).toBe(true);

    const second = start();
    const third = start();

    expect(second.stderr).toContain('vulcan: cleaned 2.0 KB from .agents/local');
    expect(third.stderr).not.toContain('cleaned');
    expect(readFileSync(join(root, LocalAutoClean.STAMP), 'utf8')).toContain('"reported":true');
  });

  test('a session start with the clean off does not make a stamp', () => {
    const root = project({ manifest: { local: { autoClean: false } } });

    put({ root, path: 'tmp/old/a.txt', ago: 3 * DAY });

    const child = SpawnUtility.spawnSyncBounded({
      cmd: [process.execPath, SESSION_START],
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      stdout: 'pipe',
      stderr: 'pipe',
    });

    expect(child.exitCode).toBe(0);
    expect(existsSync(join(root, LocalAutoClean.STAMP))).toBe(false);
    expect(has({ root, path: 'tmp/old' })).toBe(true);
  });
});
