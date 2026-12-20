import { AppScan } from '#src/migrations/index';
import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const appWith = (opts: { files: Record<string, string> }): string => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-scan-'));

  roots.push(root);

  const projectFiles = Object.entries(opts.files);

  for (const [path, text] of projectFiles) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return root;
};

const lines = async (opts: {
  app: string;
  symbols: string[];
  packages?: string[];
}): Promise<string[]> => {
  const result = await AppScan.scan({
    app: opts.app,
    targets: [{ id: 't', packages: opts.packages ?? ['@a/kernel'], symbols: opts.symbols }],
  });

  return result.touches.t.map((touch) => {
    return `${touch.file}:${touch.line}:${touch.symbol}`;
  });
};

describe('AppScan.scan', () => {
  test('C10.1: an import and every use of a named symbol are reported with file and line', async () => {
    const app = appWith({
      files: {
        'src/a.ts': "import { Thing } from '@a/kernel';\n\nconst a = Thing;\nnew Thing();\n",
      },
    });

    const actual1 = await lines({ app, symbols: ['Thing'] });
    expect(actual1).toEqual(['src/a.ts:1:Thing', 'src/a.ts:3:Thing', 'src/a.ts:4:Thing']);
  });

  test('C10.1: an alias is followed to its uses', async () => {
    const app = appWith({
      files: { 'a.ts': "import { Thing as T } from '@a/kernel';\n\nT.make();\n" },
    });

    const actual2 = await lines({ app, symbols: ['Thing'] });
    expect(actual2).toEqual(['a.ts:1:Thing', 'a.ts:3:Thing']);
  });

  test('C10.2: Name.member is matched only through the import binding, at the member use', async () => {
    const app = appWith({
      files: {
        'a.ts':
          "import { Thing } from '@a/kernel';\n\nThing.make();\nThing.other();\nconst Local = { make() {} };\nLocal.make();\n",
      },
    });

    const actual3 = await lines({ app, symbols: ['Thing.make'] });
    expect(actual3).toEqual(['a.ts:3:Thing.make']);
  });

  test('C10.2: `import type` and a re-export are reported at their own line', async () => {
    const app = appWith({
      files: {
        'a.ts': "import type { Thing } from '@a/kernel';\n\nlet x: Thing;\n",
        'b.ts': "export { Thing } from '@a/kernel';\n",
        'c.ts': "export { Thing as Renamed } from '@a/kernel/sub';\n",
      },
    });

    const actual4 = await lines({ app, symbols: ['Thing'] });
    expect(actual4.sort()).toEqual([
      'a.ts:1:Thing',
      'a.ts:3:Thing',
      'b.ts:1:Thing',
      'c.ts:1:Thing',
    ]);
  });

  test('C10.2: a namespace import reaches the symbol and its member', async () => {
    const app = appWith({
      files: { 'a.ts': "import * as k from '@a/kernel';\n\nk.Thing.make();\nk.Other();\n" },
    });

    const actual5 = await lines({ app, symbols: ['Thing'] });
    expect(actual5).toEqual(['a.ts:3:Thing']);
    const actual6 = await lines({ app, symbols: ['Thing.make'] });
    expect(actual6).toEqual(['a.ts:3:Thing.make']);
  });

  test('a module specifier symbol matches imports, re-exports and string `import()` of it', async () => {
    const app = appWith({
      files: {
        'a.ts': "import { X } from '@a/kernel/helpers';\n",
        'b.ts': "export * from '@a/kernel/helpers';\n",
        'c.ts': "const m = await import('@a/kernel/helpers');\n",
        'd.ts': "import { Y } from '@a/kernel/other';\n",
      },
    });

    const actual7 = await lines({ app, symbols: ['@a/kernel/helpers'] });
    expect(actual7.sort()).toEqual([
      'a.ts:1:@a/kernel/helpers',
      'b.ts:1:@a/kernel/helpers',
      'c.ts:1:@a/kernel/helpers',
    ]);
  });

  test('a name that is not imported from the named package is not a touch', async () => {
    const app = appWith({
      files: {
        'a.ts': "import { Thing } from './local';\n\nThing.make();\n",
        'b.ts': "import { Thing } from '@z/other';\n\nThing.make();\n",
      },
    });

    const actual8 = await lines({ app, symbols: ['Thing', 'Thing.make'] });
    expect(actual8).toEqual([]);
  });

  test('node_modules, dist and dot folders are not scanned; tsx, mts and js are', async () => {
    const app = appWith({
      files: {
        'node_modules/x/a.ts': "import { Thing } from '@a/kernel';\n",
        'dist/a.js': "import { Thing } from '@a/kernel';\n",
        '.agents/a.ts': "import { Thing } from '@a/kernel';\n",
        'src/b.tsx': "import { Thing } from '@a/kernel';\n",
        'src/c.mts': "import { Thing } from '@a/kernel';\n",
        'src/d.js': "import { Thing } from '@a/kernel';\n",
        'src/e.md': "import { Thing } from '@a/kernel';\n",
      },
    });

    const actual9 = await lines({ app, symbols: ['Thing'] });
    expect(actual9.sort()).toEqual(['src/b.tsx:1:Thing', 'src/c.mts:1:Thing', 'src/d.js:1:Thing']);
  });

  test('a default import is followed like a namespace: Foo.Name reaches Name', async () => {
    const app = appWith({
      files: { 'a.ts': "import Foo from '@a/kernel';\n\nFoo.Thing.make();\nFoo.Other();\n" },
    });

    const actual10 = await lines({ app, symbols: ['Thing'] });
    expect(actual10).toEqual(['a.ts:3:Thing']);
    const actual11 = await lines({ app, symbols: ['Thing.make'] });
    expect(actual11).toEqual(['a.ts:3:Thing.make']);
  });

  test('`export * from` a package of the target reaches every bare name, at its line, never a member', async () => {
    const app = appWith({
      files: {
        'a.ts': "export * from '@a/kernel';\n",
        'b.ts': "export * from '@a/kernel/sub';\n",
        'c.ts': "export * from '@z/other';\n",
      },
    });

    const actual12 = await lines({ app, symbols: ['Thing'] });
    expect(actual12.sort()).toEqual(['a.ts:1:Thing', 'b.ts:1:Thing']);
    const actual13 = await lines({ app, symbols: ['Thing.make'] });
    expect(actual13).toEqual([]);
  });

  test('each touch says how it reaches: a name, an `export *`, or a module specifier', async () => {
    const app = appWith({
      files: {
        'a.ts': "import { Thing } from '@a/kernel';\n",
        'b.ts': "export * from '@a/kernel';\n",
        'c.ts': "import { X } from '@a/kernel/helpers';\n",
      },
    });
    const found = await AppScan.scan({
      app,
      targets: [
        { id: 'name', packages: ['@a/kernel'], symbols: ['Thing'] },
        { id: 'module', packages: ['@a/kernel'], symbols: ['@a/kernel/helpers'] },
      ],
    });

    expect(
      found.touches.name
        .map((touch) => {
          return `${touch.file}:${touch.reach}`;
        })
        .sort(),
    ).toEqual(['a.ts:name', 'b.ts:re-export']);
    expect(
      found.touches.module.map((touch) => {
        return touch.reach;
      }),
    ).toEqual(['module']);
  });

  test('`export * as ns from` passes the whole module on: a re-export, like `export *`', async () => {
    const app = appWith({ files: { 'a.ts': "export * as kernel from '@a/kernel';\n" } });
    const found = await AppScan.scan({
      app,
      targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
    });

    expect(found.touches.t).toEqual([
      { file: 'a.ts', line: 1, symbol: 'Thing', reach: 're-export' },
    ]);
  });

  test('a named `export { X } from` is a name touch, not a re-export of everything', async () => {
    const app = appWith({ files: { 'a.ts': "export { Thing } from '@a/kernel';\n" } });
    const found = await AppScan.scan({
      app,
      targets: [
        { id: 'named', packages: ['@a/kernel'], symbols: ['Thing'] },
        { id: 'other', packages: ['@a/kernel'], symbols: ['Else'] },
      ],
    });

    expect(found.touches.named).toEqual([
      { file: 'a.ts', line: 1, symbol: 'Thing', reach: 'name' },
    ]);
    expect(found.touches.other).toEqual([]);
  });

  test('one file with a real use and an `export *` reports both, each by how it reaches and line', async () => {
    const app = appWith({
      files: {
        'a.ts':
          "import { Thing } from '@a/kernel';\n\nexport * from '@a/kernel/sub';\n\nThing.make();\n",
      },
    });
    const found = await AppScan.scan({
      app,
      targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
    });

    expect(
      found.touches.t
        .map((touch) => {
          return `${touch.line}:${touch.reach}`;
        })
        .sort(),
    ).toEqual(['1:name', '3:re-export', '5:name']);
  });

  test('an unreadable file is skipped and reported, the rest is still scanned', async () => {
    const app = appWith({
      files: {
        'good.ts': "import { Thing } from '@a/kernel';\n",
        'locked.ts': "import { Thing } from '@a/kernel';\n",
      },
    });

    chmodSync(join(app, 'locked.ts'), 0o000);

    const found = await AppScan.scan({
      app,
      targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
    });

    chmodSync(join(app, 'locked.ts'), 0o644);

    expect(
      found.touches.t.map((touch) => {
        return touch.file;
      }),
    ).toEqual(['good.ts']);
    expect(found.unreadable).toEqual(['locked.ts']);
  });

  test('two targets are answered apart, and a target with no touch holds an empty list', async () => {
    const app = appWith({ files: { 'a.ts': "import { Thing } from '@a/kernel';\n" } });
    const found = await AppScan.scan({
      app,
      targets: [
        { id: 'one', packages: ['@a/kernel'], symbols: ['Thing'] },
        { id: 'two', packages: ['@a/kernel'], symbols: ['Gone'] },
      ],
    });

    expect(found.touches.one).toHaveLength(1);
    expect(found.touches.two).toEqual([]);
  });
});

const IMPORTS = "import { Thing } from '@a/kernel';\n\nThing.make();\n";

const gitIn = (opts: { cwd: string; args: string[] }): void => {
  const result = spawnSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...opts.args],
    {
      cwd: opts.cwd,
      encoding: 'utf8',
    },
  );

  if (result.status !== 0) {
    throw new Error(`git ${opts.args.join(' ')}: ${result.stderr}`);
  }
};

const repoWith = (opts: {
  files: Record<string, string>;
  ignore?: string;
  stage?: string[];
}): string => {
  const root = appWith({ files: { ...opts.files, '.gitignore': opts.ignore ?? '' } });

  gitIn({ cwd: root, args: ['init', '-q'] });
  gitIn({ cwd: root, args: ['add', '--', '.gitignore', ...(opts.stage ?? [])] });

  return root;
};

const filesOfScan = async (opts: { app: string }): Promise<string[]> => {
  const result = await AppScan.scan({
    app: opts.app,
    targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
  });

  return [
    ...new Set(
      result.touches.t.map((touch) => {
        return touch.file;
      }),
    ),
  ].sort();
};

describe('AppScan.scan in a git work tree', () => {
  test('a git-ignored folder is not scanned, a tracked file and a file not yet added are', async () => {
    const root = repoWith({
      files: { 'src/a.ts': IMPORTS, 'src/new.ts': IMPORTS, 'tmp/old/src/a.ts': IMPORTS },
      ignore: 'tmp/\n',
      stage: ['src/a.ts'],
    });

    const actual14 = await filesOfScan({ app: root });
    expect(actual14).toEqual(['src/a.ts', 'src/new.ts']);
    const actual15 = await AppScan.scan({ app: root, targets: [] });
    expect(actual15.note).toBeUndefined();
  });

  test('a tracked file that is deleted on disk is neither scanned nor reported as unreadable', async () => {
    const root = repoWith({
      files: { 'src/a.ts': IMPORTS, 'src/gone.ts': IMPORTS },
      stage: ['src/a.ts', 'src/gone.ts'],
    });

    rmSync(join(root, 'src/gone.ts'));

    const scanned = await AppScan.scan({
      app: root,
      targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
    });

    expect(scanned.unreadable).toEqual([]);
    const actual16 = await filesOfScan({ app: root });
    expect(actual16).toEqual(['src/a.ts']);
  });

  test('names with spaces and Vietnamese letters are listed whole', async () => {
    const root = repoWith({
      files: { 'src/tên file.ts': IMPORTS, 'src/Đơn hàng/bán.ts': IMPORTS },
      stage: ['src/tên file.ts', 'src/Đơn hàng/bán.ts'],
    });

    const actual17 = await filesOfScan({ app: root });
    expect(actual17).toEqual(['src/tên file.ts', 'src/Đơn hàng/bán.ts']);
  });

  test('an app folder below the repository root sees only its own files', async () => {
    const root = repoWith({
      files: { 'apps/web/src/a.ts': IMPORTS, 'libs/b.ts': IMPORTS, 'apps/web/tmp/c.ts': IMPORTS },
      ignore: 'tmp/\n',
      stage: ['apps/web/src/a.ts', 'libs/b.ts'],
    });

    const actual18 = await filesOfScan({ app: join(root, 'apps/web') });
    expect(actual18).toEqual(['src/a.ts']);
  });

  test('a linked worktree is scanned like a checkout', async () => {
    const root = repoWith({
      files: { 'src/a.ts': IMPORTS, 'tmp/c.ts': IMPORTS },
      ignore: 'tmp/\n',
      stage: ['src/a.ts'],
    });

    gitIn({ cwd: root, args: ['commit', '-q', '-m', 'one'] });

    const linked = join(root, 'linked');

    gitIn({ cwd: root, args: ['worktree', 'add', '-q', linked, '-b', 'side'] });
    mkdirSync(join(linked, 'tmp'), { recursive: true });
    writeFileSync(join(linked, 'tmp/d.ts'), IMPORTS);

    const actual19 = await filesOfScan({ app: linked });
    expect(actual19).toEqual(['src/a.ts']);
  });

  test('a folder skipped by name stays skipped even when git tracks it', async () => {
    const root = repoWith({
      files: { 'src/a.ts': IMPORTS, 'dist/b.ts': IMPORTS, '.hidden/c.ts': IMPORTS },
      stage: ['src/a.ts', 'dist/b.ts', '.hidden/c.ts'],
    });

    const actual20 = await filesOfScan({ app: root });
    expect(actual20).toEqual(['src/a.ts']);
  });

  test('an app inside a git-ignored folder with one force-added file is still scanned whole', async () => {
    const root = repoWith({
      files: { 'tmp/app/src/forced.ts': IMPORTS, 'tmp/app/src/other.ts': IMPORTS },
      ignore: 'tmp/\n',
    });

    gitIn({ cwd: root, args: ['add', '-f', '--', 'tmp/app/src/forced.ts'] });

    const actual21 = await filesOfScan({ app: join(root, 'tmp/app') });
    expect(actual21).toEqual(['src/forced.ts', 'src/other.ts']);
  });

  test('an app inside a git-ignored folder is scanned whole, with a note', async () => {
    const root = repoWith({ files: { 'tmp/app/src/a.ts': IMPORTS }, ignore: 'tmp/\n' });
    const app = join(root, 'tmp/app');
    const scanned = await AppScan.scan({
      app,
      targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
    });

    expect(
      scanned.touches.t.map((touch) => {
        return touch.file;
      }),
    ).toEqual(['src/a.ts', 'src/a.ts']);
    expect(scanned.note).toContain('git-ignored');
  });
});

describe('AppScan.scan with a nested repository', () => {
  test('an untracked repository inside the app is not scanned and the note names it', async () => {
    const root = repoWith({ files: { 'src/a.ts': IMPORTS }, stage: ['src/a.ts'] });
    const nested = join(root, 'vendor/lib');

    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, 'b.ts'), IMPORTS);
    gitIn({ cwd: nested, args: ['init', '-q'] });

    const scanned = await AppScan.scan({
      app: root,
      targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
    });

    expect(
      scanned.touches.t.map((touch) => {
        return touch.file;
      }),
    ).toEqual(['src/a.ts', 'src/a.ts']);
    expect(scanned.note).toBe('Not scanned, nested git repositories: vendor/lib/');
  });
});

describe('AppScan.scan names at most ten nested repositories and none in a skipped folder', () => {
  const nestedRepo = (opts: { root: string; path: string }): void => {
    mkdirSync(join(opts.root, opts.path), { recursive: true });
    writeFileSync(join(opts.root, opts.path, 'b.ts'), IMPORTS);
    gitIn({ cwd: join(opts.root, opts.path), args: ['init', '-q'] });
  };

  test('past ten the note says how many more', async () => {
    const root = repoWith({ files: { 'src/a.ts': IMPORTS }, stage: ['src/a.ts'] });

    for (let index = 0; index < 12; index += 1) {
      nestedRepo({ root, path: `vendor/n${String(index).padStart(2, '0')}` });
    }

    const scanned = await AppScan.scan({
      app: root,
      targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
    });
    const note = scanned.note ?? '';

    expect(note.startsWith('Not scanned, nested git repositories: vendor/n00/, vendor/n01/')).toBe(
      true,
    );
    expect(note).toContain('vendor/n09/');
    expect(note).not.toContain('vendor/n10/');
    expect(note.endsWith(' and 2 more')).toBe(true);
  });

  test('a nested repository inside a folder skipped by name is not named', async () => {
    const root = repoWith({ files: { 'src/a.ts': IMPORTS }, stage: ['src/a.ts'] });

    nestedRepo({ root, path: 'dist/lib' });
    nestedRepo({ root, path: '.hidden/lib' });

    const scanned = await AppScan.scan({
      app: root,
      targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
    });

    expect(scanned.note).toBeUndefined();
  });
});

describe('AppScan.scan without git', () => {
  test('every folder is walked and the note says so', async () => {
    const app = appWith({ files: { 'src/a.ts': IMPORTS, 'tmp/old/a.ts': IMPORTS } });
    const scanned = await AppScan.scan({
      app,
      targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
    });

    expect(
      scanned.touches.t
        .map((touch) => {
          return touch.file;
        })
        .sort(),
    ).toEqual(['src/a.ts', 'src/a.ts', 'tmp/old/a.ts', 'tmp/old/a.ts']);
    expect(scanned.note).toContain('Git could not list the files');
  });

  test('git missing on the machine gives the same walk and note', async () => {
    const app = appWith({ files: { 'src/a.ts': IMPORTS } });
    const path = process.env.PATH;

    process.env.PATH = '';

    try {
      const scanned = await AppScan.scan({
        app,
        targets: [{ id: 't', packages: ['@a/kernel'], symbols: ['Thing'] }],
      });

      expect(scanned.touches.t.length).toBe(2);
      expect(scanned.note).toContain('Git could not list the files');
    } finally {
      process.env.PATH = path;
    }
  });
});

describe('AppScan.scan skips and lookups that do not change the answer', () => {
  test('a file that names a symbol word but imports nothing from the package has no touch', async () => {
    const app = appWith({
      files: { 'a.ts': "import { Other } from '@b/other';\n\nThing.make();\nOther.make();\n" },
    });

    const actual22 = await lines({ app, symbols: ['Thing'] });
    expect(actual22).toEqual([]);
  });

  test('a module specifier symbol is found without the package text', async () => {
    const app = appWith({ files: { 'a.ts': "import x from '@c/sub/path';\n\nx();\n" } });

    const actual23 = await lines({ app, symbols: ['@c/sub/path'], packages: ['@a/kernel'] });
    expect(actual23).toEqual(['a.ts:1:@c/sub/path']);
  });

  test('a local name bound from another package and then from the package is read through the package', async () => {
    const app = appWith({
      files: {
        'a.ts':
          "import { Other as Thing } from '@b/other';\nimport { Thing } from '@a/kernel';\n\nThing.make();\n",
      },
    });

    const actual24 = await lines({ app, symbols: ['Thing'] });
    expect(actual24).toEqual(['a.ts:2:Thing', 'a.ts:4:Thing']);
  });

  test('a local name bound twice from the package is read through the first import', async () => {
    const app = appWith({
      files: {
        'a.ts':
          "import { Thing } from '@a/kernel';\nimport { Other as Thing } from '@a/kernel';\n\nThing.make();\n",
      },
    });

    const actual25 = await lines({ app, symbols: ['Thing', 'Other'] });
    expect(actual25).toEqual(['a.ts:1:Thing', 'a.ts:4:Thing', 'a.ts:2:Other']);
  });

  test('export * from the package in a file with no symbol word is a re-export place', async () => {
    const app = appWith({ files: { 'a.ts': "export * from '@a/kernel';\n" } });

    const actual26 = await lines({ app, symbols: ['Thing'] });
    expect(actual26).toEqual(['a.ts:1:Thing']);
  });

  test('a namespace import reads the symbol and its member', async () => {
    const app = appWith({
      files: { 'a.ts': "import * as k from '@a/kernel';\n\nk.Thing.make();\nk.Other.make();\n" },
    });

    const actual27 = await lines({ app, symbols: ['Thing.make'] });
    expect(actual27).toEqual(['a.ts:3:Thing.make']);
  });
});
