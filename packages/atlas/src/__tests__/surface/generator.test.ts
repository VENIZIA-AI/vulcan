import { PublicSurface, SurfaceCommand, SurfaceVerdicts } from '#src/surface/index';
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearAtlasProject, useAtlasProject } from '../helpers/project.helper.ts';

const tmpDirs: string[] = [];

const SURFACE_BASE = [
  'export declare class A {}',
  'export interface B {',
  '  x: number;',
  '}',
  'export declare const c: number;',
];

const makeRepoRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'ignis-public-surface-'));

  tmpDirs.push(root);
  const packageDir = join(root, 'packages', 'testpkg');

  mkdirSync(packageDir, { recursive: true });
  writeFileSync(
    join(packageDir, 'package.json'),
    JSON.stringify({ name: '@test/testpkg', exports: { '.': { types: './index.d.ts' } } }),
  );

  return root;
};

const writeSurface = (opts: { repoRoot: string; extraLines?: string[] }): void => {
  const body = [...SURFACE_BASE, ...(opts.extraLines ?? []), ''].join('\n');

  writeFileSync(join(opts.repoRoot, 'packages', 'testpkg', 'index.d.ts'), body);
};

afterAll(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('PublicSurface.render', () => {
  test('a css export next to the typed entry is skipped, never parsed as a declaration file', async () => {
    const repoRoot = makeRepoRoot();

    writeSurface({ repoRoot });
    const packageDir = join(repoRoot, 'packages', 'testpkg');

    writeFileSync(
      join(packageDir, 'package.json'),
      JSON.stringify({
        name: '@test/testpkg',
        exports: { '.': { types: './index.d.ts' }, './styles.css': './styles.css' },
      }),
    );
    writeFileSync(join(packageDir, 'styles.css'), '.a { color: red; }\n');

    const rendered = await PublicSurface.render({ repoRoot, packages: ['testpkg'] });

    expect(rendered).toContain('`@test/testpkg` (3)');
    expect(rendered).not.toContain('styles.css');
  });

  test('lists an exported class, interface and const with their kinds', async () => {
    const repoRoot = makeRepoRoot();

    writeSurface({ repoRoot });

    const rendered = await PublicSurface.render({ repoRoot, packages: ['testpkg'] });

    expect(rendered).toContain('- `A` class');
    expect(rendered).toContain('- `B` interface');
    expect(rendered).toContain('- `c` const');
  });

  test('the page says it is generated, so okf gen leaves it whole - no contents list written into it', async () => {
    const repoRoot = makeRepoRoot();

    writeSurface({ repoRoot });

    const rendered = await PublicSurface.render({ repoRoot, packages: ['testpkg'] });
    const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(rendered)?.[1] ?? '';

    expect(frontmatter).toContain('generated:\n  by: process:atlas-surface');
  });
});

describe('the package list', () => {
  afterEach(clearAtlasProject);

  test('no manifest, render stops with what to do', () => {
    expect(async () => {
      return PublicSurface.render({ repoRoot: makeRepoRoot() });
    }).toThrow(
      'atlas: no project manifest (.agents/atlas.manifest.json) - run `vulcan project sync`',
    );
  });

  test('render walks the live packages; a retired one with no directory is skipped, not read', async () => {
    const repoRoot = makeRepoRoot();

    writeSurface({ repoRoot });
    useAtlasProject({
      root: repoRoot,
      manifest: {
        packages: [
          { dir: 'testpkg', name: '@test/testpkg', aliases: [], retired: false },
          { dir: 'ui-kit', name: '@test/ui-kit', aliases: [], retired: true },
        ],
      },
    });

    const actual1 = await PublicSurface.render({});
    expect(actual1).toContain('`@test/testpkg` (3)');
  });

  test('a package outside packages/ is read where the manifest says it lives', async () => {
    const repoRoot = mkdtempSync(join(tmpdir(), 'ignis-public-surface-'));
    const packageDir = join(repoRoot, 'backends', 'kit');

    tmpDirs.push(repoRoot);
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(
      join(packageDir, 'package.json'),
      JSON.stringify({ name: '@shop/kit', exports: { '.': { types: './index.d.ts' } } }),
    );
    writeFileSync(join(packageDir, 'index.d.ts'), 'export declare const kit: number;\n');
    useAtlasProject({
      root: repoRoot,
      manifest: {
        packages: [
          { dir: 'kit', name: '@shop/kit', path: 'backends/kit', aliases: [], retired: false },
        ],
      },
    });

    const actual2 = await PublicSurface.render({});
    expect(actual2).toContain('- `kit` const');
  });

  test('only retired packages: nothing to walk, and it says what to add', () => {
    useAtlasProject({
      root: makeRepoRoot(),
      manifest: { packages: [{ dir: 'ui-kit', name: '@test/ui-kit', aliases: [], retired: true }] },
    });

    expect(async () => {
      return PublicSurface.render({});
    }).toThrow('atlas: add packages to .configs/vulcan.config.*');
  });
});

describe('PublicSurface.check', () => {
  test('is fresh right after a snapshot, and stale once an export is added', async () => {
    const repoRoot = makeRepoRoot();
    const outputPath = join(repoRoot, 'public-surface.md');

    writeSurface({ repoRoot });
    const actual3 = await PublicSurface.render({ repoRoot, packages: ['testpkg'] });
    writeFileSync(outputPath, actual3);

    const actual4 = await PublicSurface.check({ repoRoot, packages: ['testpkg'], outputPath });
    expect(actual4).toBe(true);

    writeSurface({ repoRoot, extraLines: ['export declare const d: number;'] });

    const actual5 = await PublicSurface.check({ repoRoot, packages: ['testpkg'], outputPath });
    expect(actual5).toBe(false);
  });
});

describe('SurfaceCommand.run check', () => {
  const run = async (opts: {
    outputPath: string;
  }): Promise<{ code: number; stdout: string; stderr: string }> => {
    const log = console.log;
    const error = console.error;
    const out: string[] = [];
    const err: string[] = [];

    console.log = (line: string) => {
      out.push(line);
    };

    console.error = (line: string) => {
      err.push(line);
    };

    try {
      const code = await SurfaceCommand.run({ command: 'check', outputPath: opts.outputPath });

      return { code, stdout: out.join('\n'), stderr: err.join('\n') };
    } finally {
      console.log = log;
      console.error = error;
    }
  };

  test('a surface that was never committed is not set up, never stale, and says what to run', async () => {
    const repoRoot = makeRepoRoot();
    const result = await run({ outputPath: join(repoRoot, 'public-surface.md') });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not set up');
    expect(result.stderr).toContain('no public surface is committed yet');
    expect(result.stderr).toContain('run `vulcan atlas surface gen`');
    expect(result.stderr).not.toContain('stale');
  });

  test('PublicSurface.verdict tells the three apart', async () => {
    const repoRoot = makeRepoRoot();
    const outputPath = join(repoRoot, 'public-surface.md');
    const opts = { repoRoot, packages: ['testpkg'], outputPath };

    writeSurface({ repoRoot });
    const actual6 = await PublicSurface.verdict(opts);
    expect(actual6).toBe(SurfaceVerdicts.MISSING);

    const actual7 = await PublicSurface.render({ repoRoot, packages: ['testpkg'] });
    writeFileSync(outputPath, actual7);
    const actual8 = await PublicSurface.verdict(opts);
    expect(actual8).toBe(SurfaceVerdicts.FRESH);

    writeSurface({ repoRoot, extraLines: ['export declare const d: number;'] });
    const actual9 = await PublicSurface.verdict(opts);
    expect(actual9).toBe(SurfaceVerdicts.STALE);
  });
});
