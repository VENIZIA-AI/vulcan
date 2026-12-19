import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, realpathSync, utimesSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { EventRetention } from '../../events/retention.ts';
import { EventSettings } from '../../events/settings.ts';
import { ProjectTmp } from '../../hooks/project-tmp.ts';
import { AutoCleanRun } from '../../local/auto-clean-run.ts';
import { CleanScopes } from '../../local/constants.ts';
import { LocalScan } from '../../local/index.ts';
import { git, initRepo } from '../helpers/git-repo.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

const DAY = 24 * 60 * 60 * 1000;

const roots = new Set<string>();

afterAll(removeProjects);

/** A made-up repository in a test folder, with every file committed. */
const project = (files: Record<string, string>): string => {
  const root = realpathSync(createProject({ files }));

  roots.add(root);
  initRepo({ cwd: root });

  return root;
};

/** Throws, before anything is removed, unless every folder the run reads and every path it could remove is inside `root`. */
const assertContained = (opts: { root: string; now: number }): void => {
  const { root, now } = opts;

  const inside = (path: string | undefined): boolean => {
    return (
      path !== undefined &&
      join(realpathSync(dirname(path)), basename(path)).startsWith(`${root}${sep}`)
    );
  };

  const folders = [
    ProjectTmp.projectOf({ root }),
    LocalScan.localRootOf({ root }),
    LocalScan.tmpRootOf({ root }),
  ];
  const entries = LocalScan.scan({
    root,
    now,
    only: [CleanScopes.TMP, CleanScopes.RELEASE_CANDIDATES],
  });
  const isEventsActive = EventRetention.isActive({ settings: EventSettings.read({ root }) });

  if (!roots.has(root) || realpathSync(root) !== root) {
    throw new Error(`the root is not a folder of this test: ${root}`);
  }

  const keptPaths = [
    ...folders,
    ...entries.map((entry) => {
      return entry.path;
    }),
  ];

  for (const path of keptPaths) {
    if (!inside(path)) {
      throw new Error(`outside the folder of this test: ${String(path)}`);
    }
  }

  if (isEventsActive) {
    throw new Error('the run would prune the event log: not part of this test');
  }
};

const runOn = (opts: { root: string; file: string }): void => {
  const { root, file } = opts;
  const now = Date.now();
  const then = new Date(now - 3 * DAY);

  expect(git({ cwd: root, args: ['ls-files', '--', file] })).toBe(file);
  utimesSync(join(root, file), then, then);
  assertContained({ root, now });
  AutoCleanRun.run({ root, now });
};

describe('AutoCleanRun.run keeps what git tracks', () => {
  test('an old tracked file in .agents/tmp', () => {
    const file = '.agents/tmp/notes.md';
    const root = project({
      '.gitignore': '.agents/local/\n',
      '.agents/local/vulcan.manifest.json': '{}',
      [file]: 'kept\n',
    });

    runOn({ root, file });

    expect(existsSync(join(root, file))).toBe(true);
  });

  test('an old tracked file in the folder common.local.tmp names', () => {
    const file = 'tools/tmp/keep.txt';
    const root = project({
      '.gitignore': '.agents/local/\n',
      '.agents/local/vulcan.manifest.json': JSON.stringify({ local: { tmp: 'tools/tmp' } }),
      [file]: 'kept\n',
    });

    runOn({ root, file });

    expect(existsSync(join(root, file))).toBe(true);
  });
});
