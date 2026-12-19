import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PackageEntries } from '#src/common/package-entries';
import { AtlasSymbols } from '#src/symbols/generator';

const roots: string[] = [];

afterAll(() => {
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
  ].join('\n'),
  'dist/view.d.ts': 'export declare function View(): number;\n',
  'src/view.tsx': '// a view\n\n\nexport function View(): number {\n  return 1;\n}\n',
  'dist/util.d.mts': 'export declare const shared: 1;\n',
  'src/util.mts': '// util\n\nexport const shared = 1;\n',
};

const recordsOf = (): Map<string, { file: string; line: number }> => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-source-lines-'));

  roots.push(root);

  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, 'packages/kit', path)), { recursive: true });
    writeFileSync(join(root, 'packages/kit', path), text);
  }

  const records = AtlasSymbols.recordsOf({
    repoRoot: root,
    packages: [PackageEntries.readDirectory({ directory: join(root, 'packages/kit') })],
  });

  return new Map(
    records.map((record) => {
      return [record.name, { file: record.file, line: record.line }];
    }),
  );
};

describe('source lines without declaration maps', () => {
  const found = recordsOf();

  test('a name is found in the source, with the form that tells merged declarations apart', () => {
    expect(found.get('Widget')).toEqual({ file: 'packages/kit/src/index.ts', line: 5 });
    expect(found.get('make')).toEqual({ file: 'packages/kit/src/index.ts', line: 11 });
    expect(found.get('LIMIT')).toEqual({ file: 'packages/kit/src/index.ts', line: 17 });
    expect(found.get('TWidget')).toEqual({ file: 'packages/kit/src/index.ts', line: 19 });
  });

  test('a .tsx source and a .mts source are found', () => {
    expect(found.get('View')).toEqual({ file: 'packages/kit/src/view.tsx', line: 4 });
    expect(found.get('shared')).toEqual({ file: 'packages/kit/src/util.mts', line: 3 });
  });
});
