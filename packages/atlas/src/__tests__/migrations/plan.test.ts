import { MigratePlan, MigrateReport } from '#src/migrations/index';
import type { TMigrationItem } from '#src/migrations/index';
import { ReleaseStore } from '#src/releases/index';
import type { IChangelogRecord, IReleaseTable } from '#src/releases/index';
import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const item = (opts: {
  id: string;
  symbols: string[];
  data?: string;
  codemod?: string;
}): TMigrationItem => {
  return {
    id: opts.id,
    symbols: opts.symbols,
    upgrade: { steps: [`up ${opts.id}`] },
    downgrade: { steps: [`down ${opts.id}`] },
    data: opts.data,
    codemod: opts.codemod,
  };
};

const entry = (opts: {
  slug: string;
  date: string;
  order: number;
  badge?: string | null;
  packages?: string[];
  migration?: TMigrationItem[];
}): IChangelogRecord => {
  return {
    id: `changelog:${opts.date}-${opts.slug}`,
    file: `${opts.date}-${opts.slug}.md`,
    date: opts.date,
    title: opts.slug,
    packages: opts.packages ?? ['@venizia/kernel'],
    badge: opts.badge ?? null,
    order: opts.order,
    migration: opts.migration,
  };
};

const TABLE: IReleaseTable = {
  livePackages: ['kernel', 'web'],
  packageMap: [
    { dir: 'kernel', name: '@venizia/kernel', aliases: [] },
    { dir: 'web', name: '@venizia/web', aliases: [] },
  ],
  releases: {
    kernel: [
      { version: '1.3.0-0', date: '2026-04-01', sha: 'e', order: 7 },
      { version: '1.2.1', date: '2026-03-10', sha: 'd', order: 6 },
      { version: '1.2.0', date: '2026-03-10', sha: 'c', order: 4 },
      { version: '1.1.0', date: '2026-02-10', sha: 'b', order: 2 },
      { version: '1.0.0', date: '2026-01-10', sha: 'a', order: 0 },
    ],
    web: [{ version: '2.0.0', date: '2026-02-20', sha: 'f', order: 3 }],
  },
  changelogs: [
    entry({
      slug: 'rename',
      date: '2026-02-01',
      order: 1,
      badge: 'Breaking Change',
      migration: [item({ id: 'rename-thing', symbols: ['Thing.make'] })],
    }),
    entry({
      slug: 'two-items',
      date: '2026-03-01',
      order: 3,
      badge: 'Breaking Change',
      migration: [
        item({ id: 'drop-a', symbols: ['Gone'], data: 'Stored ids change.' }),
        item({ id: 'move-b', symbols: ['@venizia/kernel/old'], codemod: 'connector-imports' }),
      ],
    }),
    entry({ slug: 'old-breaking', date: '2026-03-05', order: 3, badge: 'Breaking' }),
    entry({ slug: 'a-feature', date: '2026-03-06', order: 3, badge: 'New Feature' }),
    entry({
      slug: 'same-day',
      date: '2026-03-10',
      order: 5,
      badge: 'Breaking Change',
      migration: [item({ id: 'between-two', symbols: ['Between'] })],
    }),
    entry({
      slug: 'web-only',
      date: '2026-03-02',
      order: 3,
      badge: 'Breaking Change',
      packages: ['@venizia/web'],
      migration: [item({ id: 'web-thing', symbols: ['Thing.make'] })],
    }),
  ],
};

const releases = new ReleaseStore({ table: TABLE });

const appWith = (opts: {
  dependencies?: Record<string, string>;
  files?: Record<string, string>;
}) => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-plan-'));

  roots.push(root);
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'app', dependencies: opts.dependencies ?? {} }),
  );

  const projectFiles = Object.entries(opts.files ?? {});

  for (const [path, text] of projectFiles) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return root;
};

const USES = {
  'src/a.ts': "import { Thing } from '@venizia/kernel';\n\nThing.make();\n",
};

const treeHash = (opts: { root: string }): string => {
  const hash = createHash('sha256');

  const walk = (directory: string): void => {
    const names = readdirSync(directory).sort();

    for (const name of names) {
      const path = join(directory, name);

      if (
        readdirSync(directory, { withFileTypes: true })
          .find((e) => {
            return e.name === name;
          })
          ?.isDirectory()
      ) {
        walk(path);
      } else {
        hash.update(`${path}\n${readFileSync(path, 'utf8')}`);
      }
    }
  };

  walk(opts.root);

  return hash.digest('hex');
};

const plan = (opts: { app: string; from?: string; to: string; package?: string }) => {
  return MigratePlan.plans({
    releases,
    app: opts.app,
    package: opts.package ?? '@venizia/kernel',
    from: opts.from,
    to: opts.to,
  });
};

describe('MigratePlan.plans', () => {
  test('C7: an upgrade lists the window oldest first, each item with its upgrade steps', async () => {
    const app = appWith({ files: USES });
    const actual1 = await plan({ app, from: '1.0.0', to: '1.2.0' });
    const [result] = actual1.plans;

    expect(result.direction).toBe('upgrade');
    expect(
      result.steps.map((step) => {
        return step.id;
      }),
    ).toEqual(['rename-thing', 'drop-a', 'move-b']);
    expect(
      result.steps.map((step) => {
        return step.change;
      }),
    ).toEqual([{ steps: ['up rename-thing'] }, { steps: ['up drop-a'] }, { steps: ['up move-b'] }]);
    expect(result.steps[0].entry).toBe('changelog:2026-02-01-rename');
  });

  test('C8: a downgrade lists the same items newest first, each with its downgrade steps', async () => {
    const app = appWith({ files: USES });
    const actual2 = await plan({ app, from: '1.2.0', to: '1.0.0' });
    const [result] = actual2.plans;

    expect(result.direction).toBe('downgrade');
    expect(
      result.steps.map((step) => {
        return step.id;
      }),
    ).toEqual(['move-b', 'drop-a', 'rename-thing']);
    expect(
      result.steps.map((step) => {
        return step.change;
      }),
    ).toEqual([
      { steps: ['down move-b'] },
      { steps: ['down drop-a'] },
      { steps: ['down rename-thing'] },
    ]);
  });

  test('C9.1: every entry between the releases appears once, none outside, two releases of one day included', async () => {
    const app = appWith({});

    const steps110120 = await plan({ app, from: '1.1.0', to: '1.2.0' });

    expect(
      steps110120.plans[0].steps.map((step) => {
        return step.id;
      }),
    ).toEqual(['drop-a', 'move-b']);
    const steps120121 = await plan({ app, from: '1.2.0', to: '1.2.1' });

    expect(
      steps120121.plans[0].steps.map((step) => {
        return step.id;
      }),
    ).toEqual(['between-two']);
    const steps100121 = await plan({ app, from: '1.0.0', to: '1.2.1' });

    expect(
      steps100121.plans[0].steps.map((step) => {
        return step.id;
      }),
    ).toEqual(['rename-thing', 'drop-a', 'move-b', 'between-two']);
  });

  test('C9.2: an entry placed at a release (a backfill) belongs to the window that ends there', async () => {
    const app = appWith({});

    // `two-items` has order 3, `1.1.0` has order 2: it is after 1.1.0. An entry at order 2 is inside (1.0.0, 1.1.0].
    const at = new ReleaseStore({
      table: {
        ...TABLE,
        changelogs: [
          entry({
            slug: 'backfill',
            date: '2026-01-01',
            order: 2,
            migration: [item({ id: 'backfilled', symbols: ['X'] })],
          }),
        ],
      },
    });
    const result = await MigratePlan.plans({
      releases: at,
      app,
      package: '@venizia/kernel',
      from: '1.0.0',
      to: '1.1.0',
    });

    expect(
      result.plans[0].steps.map((step) => {
        return step.id;
      }),
    ).toEqual(['backfilled']);
  });

  test('C10/C11: an item with touches lists them; one the app does not use has none and keeps its data', async () => {
    const app = appWith({ files: USES });
    const actual3 = await plan({ app, from: '1.0.0', to: '1.2.0' });
    const [result] = actual3.plans;
    const [renamed, dropped] = result.steps;

    expect(renamed.touches).toEqual([
      { file: 'src/a.ts', line: 3, symbol: 'Thing.make', reach: 'name' },
    ]);
    expect(dropped.touches).toEqual([]);
    expect(dropped.data).toBe('Stored ids change.');
  });

  test('a step carries the codemod name the entry links', async () => {
    const app = appWith({});
    const actual4 = await plan({ app, from: '1.1.0', to: '1.2.0' });
    const [result] = actual4.plans;

    expect(
      result.steps.find((step) => {
        return step.id === 'move-b';
      })?.codemod,
    ).toBe('connector-imports');
  });

  test('a breaking entry with no migration block is listed apart; other entries are not', async () => {
    const app = appWith({});
    const actual5 = await plan({ app, from: '1.1.0', to: '1.2.0' });
    const [result] = actual5.plans;

    expect(
      result.unstructured.map((entryOf) => {
        return entryOf.id;
      }),
    ).toEqual(['changelog:2026-03-05-old-breaking']);
  });

  test('C20: a breaking entry whose first badge is another one is listed as unstructured, as is an old table with only kind', async () => {
    const second = new ReleaseStore({
      table: {
        ...TABLE,
        changelogs: [
          {
            ...entry({ slug: 'badge-second', date: '2026-02-05', order: 3, badge: 'New Feature' }),
            breaking: true,
          },
          entry({ slug: 'plain', date: '2026-02-06', order: 3, badge: 'New Feature' }),
        ],
      },
    });
    const planned = await MigratePlan.plans({
      releases: second,
      app: appWith({}),
      package: '@venizia/kernel',
      from: '1.1.0',
      to: '1.2.0',
    });
    const [result] = planned.plans;

    expect(
      result.unstructured.map((entryOf) => {
        return entryOf.id;
      }),
    ).toEqual(['changelog:2026-02-05-badge-second']);
  });

  test('the plan counts every entry of the window, structured or not, and an empty window counts 0', async () => {
    const app = appWith({});

    const actual6 = await plan({ app, from: '1.1.0', to: '1.2.0' });
    expect(actual6.plans[0].entries).toBe(3);
    const actual7 = await plan({ app, from: '1.2.1', to: '1.3.0-0' });
    expect(actual7.plans[0].entries).toBe(0);
    const actual8 = await plan({ app, from: '1.1.0', to: '1.1.0' });
    expect(actual8.plans[0].entries).toBe(0);
  });

  test('C12.1: `from` is the version the app installs', async () => {
    const app = appWith({ dependencies: { '@venizia/kernel': '1.1.0' } });
    const actual9 = await plan({ app, to: '1.2.0' });
    const [result] = actual9.plans;

    expect(result.from).toBe('1.1.0');
    expect(
      result.steps.map((step) => {
        return step.id;
      }),
    ).toEqual(['drop-a', 'move-b']);
  });

  test('C12.2: a package the app does not install is an error naming the app and the package', async () => {
    const app = appWith({});

    await expect(plan({ app, to: '1.2.0' })).rejects.toThrow(
      /@venizia\/kernel.*not installed|not installed.*@venizia\/kernel/,
    );
    await expect(plan({ app, to: '1.2.0' })).rejects.toThrow(app);
  });

  test('C13: latest is the newest stable of the table, next the newest release, and the plan says where it came from', async () => {
    const app = appWith({});
    const actual10 = await plan({ app, from: '1.0.0', to: 'latest' });
    const latest = actual10.plans[0];
    const actual11 = await plan({ app, from: '1.0.0', to: 'next' });
    const next = actual11.plans[0];
    const actual12 = await plan({ app, from: '1.0.0', to: '1.2.0' });
    const named = actual12.plans[0];

    expect(latest.to).toBe('1.2.1');
    expect(next.to).toBe('1.3.0-0');
    expect(latest.target).toBe('release table');
    expect(next.target).toBe('release table');
    expect(named.target).toBe('version');
  });

  test('equal versions give an empty plan with direction none', async () => {
    const actual13 = await plan({ app: appWith({}), from: '1.1.0', to: '1.1.0' });
    const [result] = actual13.plans;

    expect(result.direction).toBe('none');
    expect(result.steps).toEqual([]);
  });

  test('an unknown version is an error that lists the known ones', async () => {
    await expect(plan({ app: appWith({}), from: '9.9.9', to: '1.2.0' })).rejects.toThrow(
      /unknown version '9.9.9'/,
    );
    await expect(plan({ app: appWith({}), from: '1.0.0', to: '9.9.9' })).rejects.toThrow(
      /known versions/,
    );
  });

  test('with no package, one plan per installed package the sources know; a version needs a package', async () => {
    const app = appWith({ dependencies: { '@venizia/kernel': '1.0.0', '@venizia/web': '2.0.0' } });
    const result = await MigratePlan.plans({ releases, app, to: 'latest' });

    expect(
      result.plans.map((entryOf) => {
        return entryOf.package;
      }),
    ).toEqual(['@venizia/kernel', '@venizia/web']);
    await expect(MigratePlan.plans({ releases, app, to: '1.2.0' })).rejects.toThrow(/pass package/);
    await expect(MigratePlan.plans({ releases, app, from: '1.0.0', to: 'latest' })).rejects.toThrow(
      /pass package/,
    );
  });

  test('an entry naming several packages appears in the plan of each', async () => {
    const both = new ReleaseStore({
      table: {
        ...TABLE,
        changelogs: [
          entry({
            slug: 'shared',
            date: '2026-02-15',
            order: 3,
            packages: ['@venizia/kernel', '@venizia/web'],
            migration: [item({ id: 'shared-item', symbols: ['S'] })],
          }),
        ],
      },
    });
    const app = appWith({ dependencies: { '@venizia/kernel': '1.1.0', '@venizia/web': '1.0.0' } });

    const planned = await MigratePlan.plans({
      releases: both,
      app,
      package: '@venizia/kernel',
      from: '1.1.0',
      to: '1.2.0',
    });

    expect(
      planned.plans[0].steps.map((step) => {
        return step.id;
      }),
    ).toEqual(['shared-item']);
  });

  test('an entry with no commit order (no git history) falls back to its date', async () => {
    const dated = new ReleaseStore({
      table: {
        ...TABLE,
        changelogs: TABLE.changelogs.map(({ order: _order, ...rest }) => {
          return rest;
        }),
      },
    });
    const result = await MigratePlan.plans({
      releases: dated,
      app: appWith({}),
      package: '@venizia/kernel',
      from: '1.0.0',
      to: '1.1.0',
    });

    expect(
      result.plans[0].steps.map((step) => {
        return step.id;
      }),
    ).toEqual(['rename-thing']);
  });

  test('a served package whose installed version is not in the table is skipped with the reason; the others are planned', async () => {
    const app = appWith({
      dependencies: { '@venizia/kernel': '1.1.0+local', '@venizia/web': '2.0.0' },
    });
    const result = await MigratePlan.plans({ releases, app, to: 'latest' });

    expect(
      result.plans.map((entryOf) => {
        return entryOf.package;
      }),
    ).toEqual(['@venizia/web']);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].package).toBe('@venizia/kernel');
    expect(result.skipped[0].reason).toContain("unknown version '1.1.0+local'");
  });

  test('a package no source serves is named as not served, with the way out, and listed as unserved in a run over every package', async () => {
    const app = appWith({
      dependencies: { '@venizia/kernel': '1.0.0', '@venizia/ghost': '3.0.0' },
    });
    const result = await MigratePlan.plans({ releases, app, to: 'latest' });

    expect(
      result.plans.map((entryOf) => {
        return entryOf.package;
      }),
    ).toEqual(['@venizia/kernel']);
    // An installed package no source serves is one short line, not an error-like skip: every project installs VULCAN itself.
    expect(result.unserved).toEqual(['@venizia/ghost']);
    expect(result.skipped).toEqual([]);
    await expect(plan({ app, package: '@venizia/ghost', to: 'latest' })).rejects.toThrow(
      /@venizia\/ghost is not served by any atlas source.*atlas\.sources.*vulcan atlas pull/s,
    );
  });

  test('a package named by the caller keeps the hard error', async () => {
    const app = appWith({ dependencies: { '@venizia/kernel': '1.1.0+local' } });

    await expect(plan({ app, to: 'latest' })).rejects.toThrow(/unknown version '1.1.0\+local'/);
  });

  test('latest from a prerelease newer than the newest stable is a downgrade with a note; the semantics stay', async () => {
    const app = appWith({});
    const actual14 = await plan({ app, from: '1.3.0-0', to: 'latest' });
    const [toLatest] = actual14.plans;
    const actual15 = await plan({ app, from: '1.3.0-0', to: '1.2.1' });
    const [toVersion] = actual15.plans;
    const actual16 = await plan({ app, from: '1.0.0', to: 'latest' });
    const [upgrade] = actual16.plans;

    expect(toLatest.direction).toBe('downgrade');
    expect(toLatest.note).toContain('latest');
    expect(toLatest.note).toContain('next');
    expect(toVersion.note).toBeUndefined();
    expect(upgrade.note).toBeUndefined();
  });

  test('a missing app directory is invalid params naming it, never a raw ENOENT', async () => {
    const missing = join(tmpdir(), 'atlas-plan-does-not-exist');

    await expect(plan({ app: missing, from: '1.0.0', to: '1.2.0' })).rejects.toThrow(
      `app directory not found: ${missing}`,
    );
  });

  test('an unreadable file is counted on the plan, not an abort', async () => {
    const app = appWith({
      files: { ...USES, 'src/locked.ts': "import { Thing } from '@venizia/kernel';\n" },
    });

    chmodSync(join(app, 'src', 'locked.ts'), 0o000);

    const actual17 = await plan({ app, from: '1.0.0', to: '1.2.0' });
    const [result] = actual17.plans;

    chmodSync(join(app, 'src', 'locked.ts'), 0o644);

    expect(result.unreadable).toEqual(['src/locked.ts']);
    expect(result.steps[0].touches).toHaveLength(1);
  });

  test('a scan that had to walk puts its note on the plan and in the printed report', async () => {
    const app = appWith({ files: USES });
    const result = await plan({ app, from: '1.0.0', to: '1.2.0' });
    const [first] = result.plans;

    const note = first.scanNote ?? '';

    expect(note).toContain('every source file under');
    expect(MigrateReport.markdown({ result })).toContain(note);
  });

  test('C14: planning writes nothing in the app', async () => {
    const app = appWith({ files: USES });
    const before = treeHash({ root: app });

    await plan({ app, from: '1.0.0', to: '1.2.0' });

    expect(treeHash({ root: app })).toBe(before);
  });
});
