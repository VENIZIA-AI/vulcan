import { TypeScriptAPI } from '#src/common/compiler';
import { PackageEntries } from '#src/common/package-entries';
import { AtlasSymbols } from '#src/symbols/generator';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const roots: string[] = [];

afterAll(async () => {
  await TypeScriptAPI.close();

  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** The declarations of a package built without declaration maps: `dist/*.d.ts` and the `src` they came from. */
const FILES: Record<string, string> = {
  'package.json': JSON.stringify({
    name: '@x/kit',
    version: '1.0.0',
    exports: {
      '.': { types: './dist/index.d.ts' },
      './view': { types: './dist/view.d.ts' },
      './util': { types: './dist/util.d.mts' },
    },
  }),
  'dist/index.d.ts': [
    'export declare class Widget {',
    '}',
    'export interface Widget {',
    '    size: number;',
    '}',
    'export declare function make(name: string): Widget;',
    'export declare function make(size: number): Widget;',
    'export declare const LIMIT: 5;',
    'export type TWidget = Widget;',
    'export declare const A: 1;',
    'export declare const B: 2;',
    '',
  ].join('\n'),
  'src/index.ts': [
    "import { helper } from './helper';",
    '',
    '// the class comes first',
    '',
    'export class Widget {}',
    '',
    'export interface Widget {',
    '  size: number;',
    '}',
    '',
    'export function make(name: string): Widget;',
    'export function make(size: number): Widget;',
    'export function make(input: string | number): Widget {',
    '  return helper(input);',
    '}',
    '',
    'export const LIMIT = 5;',
    '',
    'export type TWidget = Widget;',
    '',
    'const pair = { A: 1, B: 2 } as const;',
    'export const { A, B } = pair;',
    '',
  ].join('\n'),
  'dist/view.d.ts': 'export declare function View(): number;\n',
  'src/view.tsx': '// a view\n\n\nexport function View(): number {\n  return 1;\n}\n',
  'dist/util.d.mts': 'export declare const shared: 1;\n',
  'src/util.mts': '// util\n\nexport const shared = 1;\n',
};

const putFiles = (opts: { root: string; files: Record<string, string> }): void => {
  const written = Object.entries(opts.files);

  for (const [path, text] of written) {
    mkdirSync(dirname(join(opts.root, 'packages/kit', path)), { recursive: true });
    writeFileSync(join(opts.root, 'packages/kit', path), text);
  }
};

const newRoot = (opts: { files: Record<string, string> }): string => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-source-lines-'));

  roots.push(root);
  putFiles({ root, files: opts.files });

  return root;
};

const recordsOf = async (
  opts: { root?: string } = {},
): Promise<Map<string, { file: string; line: number }>> => {
  const root = opts.root ?? newRoot({ files: FILES });
  const records = await AtlasSymbols.recordsOf({
    repoRoot: root,
    packages: [PackageEntries.readDirectory({ directory: join(root, 'packages/kit') })],
  });

  return new Map(
    records.map((record) => {
      return [record.name, { file: record.file, line: record.line }];
    }),
  );
};

describe('source lines without declaration maps', async () => {
  const found = await recordsOf();

  test('a name is found in the source, with the form that tells merged declarations apart', () => {
    expect(found.get('Widget')).toEqual({ file: 'packages/kit/src/index.ts', line: 5 });
    expect(found.get('make')).toEqual({ file: 'packages/kit/src/index.ts', line: 11 });
    expect(found.get('LIMIT')).toEqual({ file: 'packages/kit/src/index.ts', line: 17 });
    expect(found.get('TWidget')).toEqual({ file: 'packages/kit/src/index.ts', line: 19 });
  });

  test('a name the source does not declare by itself gets line 1 of its source, never the line of the .d.ts', () => {
    expect(found.get('A')).toEqual({ file: 'packages/kit/src/index.ts', line: 1 });
    expect(found.get('B')).toEqual({ file: 'packages/kit/src/index.ts', line: 1 });
  });

  test('a .tsx source and a .mts source are found', () => {
    expect(found.get('View')).toEqual({ file: 'packages/kit/src/view.tsx', line: 4 });
    expect(found.get('shared')).toEqual({ file: 'packages/kit/src/util.mts', line: 3 });
  });
});

describe('two reads that overlap', () => {
  test('each keeps its own parsed sources: the first to end does not release what the other uses', async () => {
    const first = newRoot({ files: FILES });
    const second = newRoot({ files: FILES });
    const [one, two] = await Promise.all([recordsOf({ root: first }), recordsOf({ root: second })]);

    expect(one.get('Widget')).toEqual({ file: 'packages/kit/src/index.ts', line: 5 });
    expect(two.get('make')).toEqual({ file: 'packages/kit/src/index.ts', line: 11 });
    expect([...one.entries()]).toEqual([...two.entries()]);
  });
});

describe('a second read sees what changed on disk', () => {
  test('a source edited between two reads gives the new line', async () => {
    const root = newRoot({ files: FILES });
    const before = await recordsOf({ root });

    expect(before.get('LIMIT')).toEqual({
      file: 'packages/kit/src/index.ts',
      line: 17,
    });

    putFiles({
      root,
      files: { 'src/index.ts': `\n\n${FILES['src/index.ts']}` },
    });

    const after = await recordsOf({ root });

    expect(after.get('LIMIT')).toEqual({
      file: 'packages/kit/src/index.ts',
      line: 19,
    });
  });

  test('a declaration map rebuilt between two reads gives the new line', async () => {
    const files: Record<string, string> = {
      'package.json': JSON.stringify({
        name: '@x/kit',
        version: '1.0.0',
        exports: { '.': { types: './dist/index.d.ts' } },
      }),
      'dist/index.d.ts': 'export declare const only: 1;\n',
      'src/index.ts': '// 1\n// 2\n// 3\n// 4\n// 5\nexport const only = 1;\n',
      'dist/index.d.ts.map': JSON.stringify({
        version: 3,
        sources: ['../src/index.ts'],
        mappings: 'AAKA',
      }),
    };
    const root = newRoot({ files });

    const first = await recordsOf({ root });

    expect(first.get('only')?.line).toBe(6);

    putFiles({
      root,
      files: {
        'dist/index.d.ts.map': JSON.stringify({
          version: 3,
          sources: ['../src/index.ts'],
          mappings: 'AAAA',
        }),
      },
    });

    const second = await recordsOf({ root });

    expect(second.get('only')?.line).toBe(1);
  });
});
