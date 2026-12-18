import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SrcImportsCodemod } from '../../config/src-imports.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const FILES: Record<string, string> = {
  'package.json': '{\n  "name": "x",\n  "type": "module",\n  "main": "./dist/index.js"\n}\n',
  'tsconfig.json':
    '{\n  "compilerOptions": {\n    "outDir": "dist",\n    "paths": { "@/*": ["./src/*"] },\n    "strict": true\n  }\n}\n',
  'src/index.ts': "export * from './common';\nexport { A } from './a';\n",
  'src/a.ts':
    "import { B } from '@/common/b';\nimport type { C } from '@/common';\nimport { D } from '@/ui/button';\nimport('@/lazy');\nimport { z } from 'zod';\nimport { Gone } from '@/missing';\nimport data from './data.json';\nimport { E } from './common/e.ts';\n",
  'src/common/index.ts': "export * from './b';\n",
  'src/common/b.ts': 'export const B = 1;\n',
  'src/common/e.ts': 'export const E = 1;\n',
  'src/ui/button.tsx': 'export const D = 1;\n',
  'src/lazy.ts': 'export const L = 1;\n',
  'src/__tests__/a.test.ts':
    "import { A } from '../a';\nmock.module('@/common/b', () => ({}));\nimport '..';\n",
};

const run = (opts: { files?: Record<string, string> }) => {
  const files = opts.files ?? FILES;

  return SrcImportsCodemod.run({
    read: (path) => {
      return files[path];
    },
    list: () => {
      return Object.keys(files);
    },
  });
};

const textsOf = (opts: { files: Record<string, string> }): Record<string, string> => {
  const result = run({ files: opts.files });
  const changes = result.ok ? result.changes : [];

  return Object.fromEntries(
    Object.entries(opts.files).map(([path, text]) => {
      return [
        path,
        changes.find((change) => {
          return change.path === path;
        })?.text ?? text,
      ];
    }),
  );
};

describe('SrcImportsCodemod.run', () => {
  const after = textsOf({ files: FILES });

  test('an alias import becomes #src, a folder names its index, a tsx file keeps no extension', () => {
    expect(after['src/a.ts']).toContain("from '#src/common/b'");
    expect(after['src/a.ts']).toContain("import type { C } from '#src/common/index'");
    expect(after['src/a.ts']).toContain("from '#src/ui/button'");
    expect(after['src/a.ts']).toContain("import('#src/lazy')");
    expect(after['src/__tests__/a.test.ts']).toContain("mock.module('#src/common/b'");
  });

  test('a package, an alias that names no file and an import that has its extension stay as they are', () => {
    expect(after['src/a.ts']).toContain("from 'zod'");
    expect(after['src/a.ts']).toContain("from '@/missing'");
    expect(after['src/a.ts']).toContain("from './data.json'");
    expect(after['src/a.ts']).toContain("from './common/e.ts'");
  });

  test('a relative import gets the extension of the file it names, a folder its index', () => {
    expect(after['src/index.ts']).toBe(
      "export * from './common/index.ts';\nexport { A } from './a.ts';\n",
    );
    expect(after['src/common/index.ts']).toBe("export * from './b.ts';\n");
    expect(after['src/__tests__/a.test.ts']).toContain("from '../a.ts'");
    expect(after['src/__tests__/a.test.ts']).toContain("import '../index.ts'");
  });

  test('package.json gets the #src imports after type, and tsconfig loses the paths and turns the rewrite on', () => {
    expect(JSON.parse(after['package.json'])).toEqual({
      name: 'x',
      type: 'module',
      imports: { '#src/*': './src/*.js' },
      main: './dist/index.js',
    });
    expect(Object.keys(JSON.parse(after['package.json']))).toEqual([
      'name',
      'type',
      'imports',
      'main',
    ]);
    expect(after['tsconfig.json']).not.toContain('paths');
    expect(after['tsconfig.json']).toContain('"rewriteRelativeImportExtensions": true');
    expect(JSON.parse(after['tsconfig.json']).compilerOptions.strict).toBe(true);
  });

  test('running it again changes nothing', () => {
    const second = run({ files: after });

    expect(second).toEqual({ ok: true, changes: [], notes: [] });
  });

  test('the note counts what it rewrote', () => {
    const result = run({});

    expect(result.ok && result.notes).toEqual([
      'src-imports: 5 alias imports and 5 relative imports in 6 files',
    ]);
  });
});

describe('vulcan package codemod src-imports', () => {
  const PROJECT = {
    ...FILES,
    '.configs/vulcan.config.mts': 'export default {};\n',
  };

  test('lists what it would write, and writes only with --write', () => {
    const root = createProject({ files: PROJECT });
    const dry = runCli({ args: ['package', 'codemod', 'src-imports', '.'], cwd: root });

    expect(dry.code, dry.stderr).toBe(0);
    expect(dry.stdout).toContain('would write  src/a.ts');
    expect(readFileSync(join(root, 'src/a.ts'), 'utf8')).toBe(FILES['src/a.ts']);

    const written = runCli({
      args: ['package', 'codemod', 'src-imports', '.', '--write'],
      cwd: root,
    });

    expect(written.code, written.stderr).toBe(0);
    expect(readFileSync(join(root, 'src/a.ts'), 'utf8')).toContain("from '#src/common/b'");
    expect(readFileSync(join(root, '.configs/vulcan.config.mts'), 'utf8')).toBe(
      'export default {};\n',
    );
    expect(
      runCli({ args: ['package', 'codemod', 'src-imports', '.', '--write'], cwd: root }).stdout,
    ).toBe('');
  });

  test('an option it does not have is refused, and --list names the codemod', () => {
    const root = createProject({ files: PROJECT });
    const result = runCli({
      args: ['package', 'codemod', 'src-imports', '.', '--reverse'],
      cwd: root,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("unknown argument '--reverse'");
    expect(runCli({ args: ['package', 'codemod', '--list'], cwd: root }).stdout).toBe(
      'src-imports\n',
    );
  });
});
