import { ProjectConfig } from '#src/common/project-config';
import { ReleaseCompute, ReleaseStore } from '#src/releases/index';
import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const scratch = (): {
  root: string;
  git: (args: string[]) => void;
  write: (path: string, text: string) => void;
} => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-compute-'));

  roots.push(root);
  mkdirSync(join(root, 'changes'));

  const git = (args: string[]): void => {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  };

  const write = (path: string, text: string): void => {
    return writeFileSync(join(root, path), text);
  };

  git(['init', '-q', '-b', 'develop']);

  return { root, git, write };
};

const PACKAGES = [
  { name: '@a/kernel', dir: 'kernel', aliases: [], retired: false },
  { name: '@a/web', dir: 'web', aliases: [], retired: false },
];

const projectAt = (opts: { root: string; release?: object }) => {
  return ProjectConfig.toAtlasProject({
    root: opts.root,
    manifest: {
      schemaVersion: 1,
      packages: PACKAGES,
      knowledge: { changelogs: 'changes' },
      release: opts.release ?? { tagPattern: '<dir>-v<version>', ignoreTags: ['old/*'] },
    },
  });
};

const changelog = (opts: { title: string; extra?: string }): string => {
  return `---\ntitle: ${opts.title}\npackages: ['@a/kernel']\n${opts.extra ?? ''}---\n\nA change.\n`;
};

describe('ReleaseCompute.compute (D1)', () => {
  // develop: init, kernel 1.0.0, changelog a, merge of a branch tagged web 0.1.0, kernel 1.1.0,
  // a's rename, a backfill pointing at kernel 1.0.0; tags no package matches, or ignored.
  const { root, git, write } = scratch();

  git(['commit', '-q', '--allow-empty', '-m', 'init']);
  git(['commit', '-q', '--allow-empty', '-m', 'chore(kernel): release v1.0.0 [patch]']);
  git(['tag', 'kernel-v1.0.0']);
  write('changes/2026-01-02-a.md', changelog({ title: 'A' }));
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'docs: a']);
  git(['switch', '-q', '-c', 'feature']);
  git(['commit', '-q', '--allow-empty', '-m', 'chore(web): release v0.1.0 [patch]']);
  git(['tag', '-a', 'web-v0.1.0', '-m', 'web 0.1.0']);
  git(['switch', '-q', 'develop']);
  git(['merge', '-q', '--no-ff', '-m', 'merge feature', 'feature']);
  git(['commit', '-q', '--allow-empty', '-m', 'chore(kernel): release v1.1.0 [patch]']);
  git(['tag', '-a', 'kernel-v1.1.0', '-m', 'kernel 1.1.0']);
  git(['mv', 'changes/2026-01-02-a.md', 'changes/2026-01-02-a-renamed.md']);
  git(['commit', '-q', '-m', 'docs: rename a']);
  write(
    'changes/2026-01-01-backfill.md',
    changelog({ title: 'Backfill', extra: "release: '@a/kernel@1.0.0'\n" }),
  );
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'docs: backfill']);
  git(['tag', 'old/0.0.1-0']);
  git(['tag', 'ghost-v1.0.0']);

  const table = ReleaseCompute.compute({ project: projectAt({ root }) });

  const orderOf = (opts: { dir: string; version: string }): number => {
    return (
      table.releases[opts.dir]?.find((record) => {
        return record.version === opts.version;
      })?.order ?? -1
    );
  };

  const entryOrder = (opts: { file: string }): number => {
    return (
      table.changelogs.find((entry) => {
        return entry.file === opts.file;
      })?.order ?? -1
    );
  };

  test('every tag matching the pattern is a release; ignored tags and unknown packages are not', () => {
    expect(Object.keys(table.releases).sort()).toEqual(['kernel', 'web']);
    expect(
      table.releases.kernel.map((record) => {
        return record.version;
      }),
    ).toEqual(['1.1.0', '1.0.0']);
    expect(
      table.releases.web.map((record) => {
        return record.version;
      }),
    ).toEqual(['0.1.0']);
  });

  test('a tag on a merged branch takes the position of the merge that brought it in', () => {
    const web = orderOf({ dir: 'web', version: '0.1.0' });

    expect(web).toBeGreaterThan(orderOf({ dir: 'kernel', version: '1.0.0' }));
    expect(web).toBeLessThan(orderOf({ dir: 'kernel', version: '1.1.0' }));
  });

  test('a renamed changelog keeps the window of the commit that first added it', () => {
    const renamed = entryOrder({ file: '2026-01-02-a-renamed.md' });

    expect(renamed).toBeGreaterThan(orderOf({ dir: 'kernel', version: '1.0.0' }));
    expect(renamed).toBeLessThanOrEqual(orderOf({ dir: 'kernel', version: '1.1.0' }));
  });

  test("a release override places a backfill in its release's window", () => {
    expect(entryOrder({ file: '2026-01-01-backfill.md' })).toBe(
      orderOf({ dir: 'kernel', version: '1.0.0' }),
    );
  });

  test("a renamed package's old tags are its own history: the tag's directory resolves through aliases", () => {
    const renamed = scratch();

    renamed.git(['commit', '-q', '--allow-empty', '-m', 'old']);
    renamed.git(['tag', 'core-v0.1.0']);
    renamed.git(['commit', '-q', '--allow-empty', '-m', 'new']);
    renamed.git(['tag', 'core-server-v0.2.0']);

    const renamedTable = ReleaseCompute.compute({
      project: ProjectConfig.toAtlasProject({
        root: renamed.root,
        manifest: {
          schemaVersion: 1,
          packages: [{ name: '@a/server', dir: 'core-server', aliases: ['core'], retired: false }],
        },
      }),
    });

    expect(
      renamedTable.releases['core-server']?.map((record) => {
        return record.version;
      }),
    ).toEqual(['0.2.0', '0.1.0']);
  });

  test('tags shaped <group>/<name>/<version> release the package that lists the group/name as an alias', () => {
    const grouped = scratch();

    grouped.git(['commit', '-q', '--allow-empty', '-m', 'one']);
    grouped.git(['tag', 'apps/core/0.0.1-0']);
    grouped.git(['commit', '-q', '--allow-empty', '-m', 'two']);
    grouped.git(['tag', 'packages/core/0.0.1-0']);

    const groupedTable = ReleaseCompute.compute({
      project: ProjectConfig.toAtlasProject({
        root: grouped.root,
        manifest: {
          schemaVersion: 1,
          packages: [
            {
              name: '@a/backends-core',
              dir: 'backends-core',
              aliases: ['apps/core'],
              retired: false,
            },
            { name: '@a/kits-core', dir: 'kits-core', aliases: ['packages/core'], retired: false },
          ],
          release: { tagPattern: '<dir>/<version>' },
        },
      }),
    });

    expect(
      groupedTable.releases['backends-core']?.map((record) => {
        return record.version;
      }),
    ).toEqual(['0.0.1-0']);
    expect(
      groupedTable.releases['kits-core']?.map((record) => {
        return record.version;
      }),
    ).toEqual(['0.0.1-0']);
  });

  test('a merge that repeats a release subject is no second release - the tag names one commit', () => {
    const merged = scratch();

    merged.git(['commit', '-q', '--allow-empty', '-m', 'init']);
    merged.git(['switch', '-q', '-c', 'release']);
    merged.git(['commit', '-q', '--allow-empty', '-m', 'chore(kernel): release v1.0.0 [patch]']);
    merged.git(['tag', '-a', 'kernel-v1.0.0', '-m', 'kernel 1.0.0']);
    merged.git(['switch', '-q', 'develop']);
    merged.git([
      'merge',
      '-q',
      '--no-ff',
      '-m',
      'chore(kernel): release v1.0.0 [patch]',
      'release',
    ]);

    const mergedTable = ReleaseCompute.compute({ project: projectAt({ root: merged.root }) });

    expect(
      mergedTable.releases.kernel?.map((record) => {
        return record.version;
      }),
    ).toEqual(['1.0.0']);
  });

  test('a repo-level pattern (no <dir>) releases every live package at once', () => {
    const repo = scratch();

    repo.git(['commit', '-q', '--allow-empty', '-m', 'release']);
    repo.git(['tag', '2026-01-05_v1.0.0']);

    const repoTable = ReleaseCompute.compute({
      project: projectAt({ root: repo.root, release: { tagPattern: '<date>_v<version>' } }),
    });

    expect(
      repoTable.releases.kernel?.map((record) => {
        return record.version;
      }),
    ).toEqual(['1.0.0']);
    expect(
      repoTable.releases.web?.map((record) => {
        return record.version;
      }),
    ).toEqual(['1.0.0']);
  });
});

describe('ReleaseCompute.compute on the edges of a repository', () => {
  test('a repository with no commit yet has no history: the empty table', () => {
    const empty = scratch();

    expect(ReleaseCompute.compute({ project: projectAt({ root: empty.root }) })).toEqual({
      livePackages: ['kernel', 'web'],
      releases: {},
      changelogs: [],
      versionFolders: [],
      packageMap: PACKAGES.map((entry) => {
        return {
          dir: entry.dir,
          name: entry.name,
          aliases: entry.aliases,
        };
      }),
    });
  });

  test('a checkout without git keeps its dated entries, placed by date alone', () => {
    const root = mkdtempSync(join(tmpdir(), 'atlas-compute-tarball-'));

    roots.push(root);
    mkdirSync(join(root, 'changes'));
    writeFileSync(join(root, 'changes/2026-01-02-faster.md'), changelog({ title: 'Faster' }));
    writeFileSync(join(root, 'changes/notes.md'), changelog({ title: 'Undated' }));

    const table = ReleaseCompute.compute({ project: projectAt({ root }) });

    expect(table.releases).toEqual({});
    expect(table.changelogs).toEqual([
      {
        id: 'changelog:2026-01-02-faster',
        file: '2026-01-02-faster.md',
        date: '2026-01-02',
        title: 'Faster',
        packages: ['kernel'],
        badge: null,
      },
    ]);
  });

  test('prose is never read: a changelog with a package table but no packages list declares none (C3)', () => {
    const prose = scratch();

    prose.write(
      'changes/2026-01-01-prose.md',
      '---\ntitle: Prose\n---\n\n| Package | Change |\n|---|---|\n| @a/web | a change |\n',
    );
    prose.git(['add', '-A']);
    prose.git(['commit', '-q', '-m', 'docs: prose']);

    const table = ReleaseCompute.compute({ project: projectAt({ root: prose.root }) });

    expect(
      table.changelogs.map((entry) => {
        return { title: entry.title, packages: entry.packages };
      }),
    ).toEqual([{ title: 'Prose', packages: [] }]);
  });

  test('a CRLF changelog still declares its packages', () => {
    const crlf = scratch();

    crlf.write(
      'changes/2026-01-01-crlf.md',
      "---\r\ntitle: Crlf\r\npackages: ['@a/web']\r\n---\r\n\r\nA change.\r\n",
    );
    crlf.git(['add', '-A']);
    crlf.git(['commit', '-q', '-m', 'docs: crlf']);

    const crlfTable = ReleaseCompute.compute({ project: projectAt({ root: crlf.root }) });

    expect(
      crlfTable.changelogs.map((entry) => {
        return { title: entry.title, packages: entry.packages };
      }),
    ).toEqual([{ title: 'Crlf', packages: ['web'] }]);
  });
});

describe('ReleaseCompute.compute with a legacy tag template', () => {
  const RELEASE = { tagPattern: 'vulcan-v<version>', legacyTagPatterns: ['v<version>'] };

  /** v0.4.7 is the old layout; vulcan-v0.4.8 the new one; atlas-index is a tag no template reads. */
  const renamedRepository = () => {
    const repo = scratch();

    repo.git(['commit', '-q', '--allow-empty', '-m', 'init']);
    repo.git(['tag', 'v0.4.7']);
    repo.git(['commit', '-q', '--allow-empty', '-m', 'next']);
    repo.git(['tag', 'vulcan-v0.4.8']);
    repo.git(['tag', 'atlas-index']);

    return repo;
  };

  test('both layouts are releases, in release order, and only the legacy one carries its tag', () => {
    const repo = renamedRepository();
    const table = ReleaseCompute.compute({
      project: projectAt({ root: repo.root, release: RELEASE }),
    });
    const kernel = table.releases.kernel ?? [];

    expect(
      kernel
        .map((record) => {
          return record.version;
        })
        .sort(),
    ).toEqual(['0.4.7', '0.4.8']);
    expect(
      kernel.find((record) => {
        return record.version === '0.4.7';
      })?.tag,
    ).toBe('v0.4.7');
    expect(
      kernel.find((record) => {
        return record.version === '0.4.8';
      })?.tag,
    ).toBeUndefined();
    expect(
      table.releases.web
        ?.map((record) => {
          return record.version;
        })
        .sort(),
    ).toEqual(['0.4.7', '0.4.8']);
  });

  test('a tag the current template reads is never read by the legacy one: vulcan-v0.4.8 is 0.4.8, not ulcan-v0.4.8', () => {
    const repo = renamedRepository();
    const table = ReleaseCompute.compute({
      project: projectAt({ root: repo.root, release: RELEASE }),
    });
    const versions = (table.releases.kernel ?? []).map((record) => {
      return record.version;
    });

    expect(versions).not.toContain('ulcan-v0.4.8');
    expect(versions).toHaveLength(2);
  });

  test('a legacy tag whose version does not start with a digit is not a release', () => {
    const repo = renamedRepository();

    repo.git(['tag', 'vision']);

    const table = ReleaseCompute.compute({
      project: projectAt({ root: repo.root, release: RELEASE }),
    });

    expect(
      (table.releases.kernel ?? []).map((record) => {
        return record.version;
      }),
    ).not.toContain('ision');
  });

  test('without the legacy template the old tag is not a release: that is what the key keeps', () => {
    const repo = renamedRepository();
    const table = ReleaseCompute.compute({
      project: projectAt({ root: repo.root, release: { tagPattern: 'vulcan-v<version>' } }),
    });

    expect(
      (table.releases.kernel ?? []).map((record) => {
        return record.version;
      }),
    ).toEqual(['0.4.8']);
  });
});

describe('ReleaseCompute.compute carries the migration block', () => {
  const MIGRATION = `migration:
  - id: rename-thing
    symbols: [Thing.make]
    upgrade: { before: "Thing.make()", after: "ThingFactory.build()" }
    downgrade: { steps: ["Call Thing.make() again"] }
    data: "Stored tokens keep the old prefix."
    codemod: namespace-functions
`;
  const { root, git, write } = scratch();

  git(['commit', '-q', '--allow-empty', '-m', 'init']);
  write('changes/2026-02-01-with.md', changelog({ title: 'With', extra: MIGRATION }));
  write('changes/2026-02-02-without.md', changelog({ title: 'Without' }));
  write(
    'changes/2026-02-03-invalid.md',
    changelog({ title: 'Invalid', extra: 'migration:\n  - id: x\n' }),
  );
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'docs: entries']);

  const table = ReleaseCompute.compute({ project: projectAt({ root }) });

  const entry = (opts: { file: string }) => {
    return table.changelogs.find((record) => {
      return record.file === opts.file;
    });
  };

  test('C6.1: an entry with a valid block carries it, parsed', () => {
    expect(entry({ file: '2026-02-01-with.md' })?.migration).toEqual([
      {
        id: 'rename-thing',
        symbols: ['Thing.make'],
        upgrade: { before: 'Thing.make()', after: 'ThingFactory.build()' },
        downgrade: { steps: ['Call Thing.make() again'] },
        data: 'Stored tokens keep the old prefix.',
        codemod: 'namespace-functions',
      },
    ]);
  });

  test('C6.1: an entry without a block, or with an invalid one, carries none', () => {
    expect(entry({ file: '2026-02-02-without.md' })).not.toHaveProperty('migration');
    expect(entry({ file: '2026-02-03-invalid.md' })).not.toHaveProperty('migration');
  });

  test('C6.2: the block survives JSON into a store; a table written without the field still loads', () => {
    const window = { fromDate: '', toDate: '2026-12-31' };
    const stored = new ReleaseStore({ table: JSON.parse(JSON.stringify(table)) });
    const found = stored.entriesBetween(window).find((record) => {
      return record.file === '2026-02-01-with.md';
    });

    expect(found?.migration?.[0].id).toBe('rename-thing');

    const withoutField = JSON.parse(JSON.stringify(table));

    for (const record of withoutField.changelogs) {
      delete record.migration;
    }

    const loaded = new ReleaseStore({ table: withoutField }).entriesBetween(window);

    expect(loaded).toHaveLength(3);
    expect(
      loaded.every((record) => {
        return record.migration === undefined;
      }),
    ).toBe(true);
  });
});

describe('ReleaseCompute.compute marks an entry breaking by any of its badges', () => {
  const { root, git, write } = scratch();

  git(['commit', '-q', '--allow-empty', '-m', 'init']);
  write(
    'changes/2026-02-01-second.md',
    changelog({ title: 'Second' }).replace(
      '\nA change.',
      '<Badge text="New Feature" /> <Badge text="Breaking Change" />\n',
    ),
  );
  write(
    'changes/2026-02-02-short.md',
    changelog({ title: 'Short', extra: 'badges: [Enhancement, Breaking]\n' }),
  );
  write(
    'changes/2026-02-03-plain.md',
    changelog({ title: 'Plain' }).replace('\nA change.', '<Badge text="Bug Fix" />\n'),
  );
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'docs']);

  const table = ReleaseCompute.compute({ project: projectAt({ root }) });

  const entry = (opts: { file: string }) => {
    return table.changelogs.find((record) => {
      return record.file === opts.file;
    });
  };

  test('a Breaking badge that is not the first sets breaking, whichever spelling', () => {
    expect(entry({ file: '2026-02-01-second.md' })?.badge).toBe('New Feature');
    expect(entry({ file: '2026-02-01-second.md' })?.breaking).toBe(true);
    expect(entry({ file: '2026-02-02-short.md' })?.breaking).toBe(true);
  });

  test('an entry with no Breaking badge carries no breaking field', () => {
    expect(entry({ file: '2026-02-03-plain.md' })).not.toHaveProperty('breaking');
  });
});

describe('ReleaseCompute.badgeOfChangelog', () => {
  test('reports the first badge, and the short Breaking as Breaking Change', () => {
    const badge = (opts: { text: string }): string | null => {
      return ReleaseCompute.badgeOfChangelog(opts);
    };

    expect(badge({ text: '<Badge type="tip" text="New Feature" />' })).toBe('New Feature');
    expect(badge({ text: '<Badge type="danger" text="Breaking Change" />' })).toBe(
      'Breaking Change',
    );
    expect(badge({ text: '<Badge type="danger" text="Breaking" />' })).toBe('Breaking Change');
    expect(badge({ text: 'no badge' })).toBeNull();
  });
});
