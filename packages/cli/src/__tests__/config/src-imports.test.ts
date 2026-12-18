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

describe('SrcImportsCodemod.run, the cases of a real package', () => {
  const REAL: Record<string, string> = {
    'package.json':
      '{\n\t"name": "x",\n\t"imports": { "#other/*": "./o/*.js" },\n\t"version": "1.0.0"\n}',
    'tsconfig.json': '{\n  "compilerOptions": {\n    "strict": true\n  }\n}\n',
    '.configs/tsconfig.esm.json':
      '{\n  "compilerOptions": {\n    "paths": { "a/*": ["./a/*"], "@/*": ["./src/*"] }\n  }\n}\n',
    'src/index.ts': "export * from './changes.tool';\n",
    'src/sub/y.ts': "export { H } from '../x.helper';\n",
    'src/changes.tool.ts': 'export const T = 1;\n',
    'src/x.helper.ts': 'export const H = 1;\n',
    'src/b.ts': [
      "export { Z } from '@/z';",
      "import '@/side';",
      "// import { Y } from '@/z';",
      "/* import { Y } from './z'; */",
      'const text = "import { Y } from \'@/z\'";',
      "const tpl = `import { Y } from '@/z'`;",
      "const re = /from '@\\/z'/;",
      "import { W } from './z';",
      '',
    ].join('\n'),
    'src/z.ts': 'export const Z = 1;\n',
    'src/side.ts': 'export {};\n',
  };
  const after = textsOf({ files: REAL });

  test('a file name with a dot is not taken for an extension', () => {
    expect(after['src/index.ts']).toBe("export * from './changes.tool.ts';\n");
    expect(after['src/sub/y.ts']).toBe("export { H } from '../x.helper.ts';\n");
  });

  test('an import in a comment, a string, a template or a regular expression stays as it is', () => {
    const lines = after['src/b.ts'].split('\n');

    expect(lines.slice(0, 2)).toEqual(["export { Z } from '#src/z';", "import '#src/side';"]);
    expect(lines.slice(2, 7)).toEqual(REAL['src/b.ts'].split('\n').slice(2, 7));
    expect(lines[7]).toBe("import { W } from './z.ts';");
  });

  test('an existing imports field keeps its place and its other entries, and the indent is kept', () => {
    expect(after['package.json']).toBe(
      '{\n\t"name": "x",\n\t"imports": {\n\t\t"#other/*": "./o/*.js",\n\t\t"#src/*": "./src/*.js"\n\t},\n\t"version": "1.0.0"\n}',
    );
  });

  test('a tsconfig of .configs loses only the @/* entry, and the rewrite is turned on in each', () => {
    expect(after['.configs/tsconfig.esm.json']).toContain('"a/*": ["./a/*"]');
    expect(after['.configs/tsconfig.esm.json']).not.toContain('@/*');
    expect(after['.configs/tsconfig.esm.json']).toContain(
      '"rewriteRelativeImportExtensions": true',
    );
    expect(after['tsconfig.json']).toContain('"rewriteRelativeImportExtensions": true');
  });

  test('a call that only ends in import is not an import', () => {
    const files = {
      'src/a.ts': "reimport('./z');\nx.import('./z');\n",
      'src/z.ts': 'export {};\n',
    };

    expect(run({ files })).toEqual({ ok: true, changes: [], notes: [] });
  });

  test('a relative import the scanner could not reach is named, not skipped', () => {
    const files = {
      'src/a.ts':
        "export const t = (s: string) => { return /`/.test(s); };\nimport { Z } from './z';\n",
      'src/z.ts': 'export const Z = 1;\n',
    };
    const result = run({ files });

    expect(result.ok && result.notes).toEqual([
      'src-imports: src/a.ts still has relative imports without an extension: ./z',
    ]);
  });

  test('a paths entry that is left is named', () => {
    const result = run({ files: REAL });

    expect(result.ok && result.notes).toContain(
      'src-imports: .configs/tsconfig.esm.json still has paths entries: move them to imports by hand',
    );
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
