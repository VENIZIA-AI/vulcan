import { TypeScriptAPI } from '#src/common/compiler';
import { DeclarationProgram } from '#src/common/declaration-program';
import { PackageEntries } from '#src/common/package-entries';
import { DeclarationText } from '#src/symbols/declaration-text';
import { AtlasSymbols } from '#src/symbols/generator';
import type { ISymbolRecord } from '#src/symbols/index';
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

/** A published package as npm unpacks it, with one declaration file that has each case the reader meets. */
const DECLARATIONS = [
  '/** Opens the door.',
  ' *',
  ' * Locks again after a minute. */',
  'export declare class Door {',
  '    /** The latch. */',
  '    latch: ILatch;',
  '    open(opts: { force: boolean }): Promise<Record<string, TOpened>>;',
  '}',
  '/** Not exported: only the door shows it. */',
  'interface ILatch {',
  '    held: boolean;',
  '}',
  'export type TOpened = "yes" | "no";',
  'export declare const a: number, b: string;',
  'export declare function plain(): void;',
  'export declare class Ids {',
  '    static readonly A = "a";',
  '}',
  'export type TId = (typeof Ids)[keyof typeof Ids];',
  'export declare function pick(id: TId): void;',
  'export * as ns from "./other.js";',
  '/**',
  ' * All the doors.',
  ' *',
  ' * @remarks one import for every door',
  ' */',
  'export * as allDoors from "./other.js";',
  'export {};',
  '',
].join('\n');

const recordsOfFixture = async (): Promise<Map<string, ISymbolRecord>> => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-declaration-text-'));

  roots.push(root);

  const files: Record<string, string> = {
    'package.json': JSON.stringify({
      name: '@x/doors',
      version: '1.0.0',
      exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
    }),
    'dist/index.d.ts': DECLARATIONS,
    'dist/other.d.ts': '/** Documented elsewhere. */\nexport declare function inner(): void;\n',
  };

  const projectFiles = Object.entries(files);

  for (const [path, text] of projectFiles) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  const records = await AtlasSymbols.recordsOf({
    repoRoot: root,
    packages: [PackageEntries.readDirectory({ directory: root })],
  });

  return new Map(
    records.map((record) => {
      return [record.name, record];
    }),
  );
};

describe('the declaration a symbol record keeps', async () => {
  const records = await recordsOfFixture();

  const get = (name: string): ISymbolRecord => {
    const record = records.get(name);

    if (record === undefined) {
      throw new Error(`no record for ${name}`);
    }

    return record;
  };

  test('doc is the TSDoc of the export alone, without comment markers', () => {
    expect(get('Door').doc).toBe('Opens the door.\n\nLocks again after a minute.');
    expect(get('plain').doc).toBe('');
  });

  test('the declaration keeps the TSDoc and the members, with their own TSDoc', () => {
    const { declaration } = get('Door');

    expect(declaration).toContain('Opens the door.');
    expect(declaration).toContain('/** The latch. */');
    expect(declaration).toContain('open(opts: {');
  });

  test('an internal type the export uses travels with it; a lib type does not', () => {
    const { declaration, uses } = get('Door');

    expect(declaration).toContain('interface ILatch');
    expect(declaration).toContain('Not exported: only the door shows it.');
    expect(uses).toEqual(['TOpened']);
  });

  test('exported symbols it refers to are named, in order, never itself', () => {
    expect(get('pick').uses).toEqual(['TId']);
    expect(get('TId').uses).toEqual(['Ids']);
    expect(get('Door').uses).not.toContain('Door');
  });

  test('a module re-exported as a namespace lists its members, not the file', () => {
    expect(get('ns').declaration).toBe(
      'export declare namespace ns {\n    /** Documented elsewhere. */\n    function inner(): void;\n}',
    );
    expect(get('ns').doc).toBeUndefined();
  });

  test('a namespace export keeps the TSDoc written on the export statement', () => {
    expect(get('allDoors').doc).toBe('All the doors.\n\n@remarks one import for every door');
    expect(get('allDoors').declaration).toContain('export declare namespace allDoors {');
  });

  test('a variable declared with another keeps its own declaration', () => {
    expect(get('a').declaration).toBe('export declare const a: number;');
    expect(get('b').declaration).toBe('export declare const b: string;');
  });
});

describe('a declaration listed twice in one run', () => {
  test('is read once per checker, and a new checker reads it again', async () => {
    const root = mkdtempSync(join(tmpdir(), 'atlas-declaration-cache-'));
    const path = join(root, 'index.d.ts');

    roots.push(root);
    writeFileSync(path, 'export declare function plain(): void;\n');

    const program = await DeclarationProgram.create({ files: [path], scope: 'test' });
    const { checker, moduleSymbol } = await program.moduleOf({ file: path });
    const [symbol] = await checker.getExportsOfModule(moduleSymbol);

    if (symbol === undefined) {
      throw new Error('no declaration');
    }

    const declarations = await program.declarationsOf({ symbol });
    const [declaration] = declarations;

    if (declaration === undefined) {
      throw new Error('no declaration');
    }

    const first = await DeclarationText.partsOf({ declaration, program });
    const other = await DeclarationProgram.create({ files: [path], scope: 'test' });

    const actual1 = await DeclarationText.partsOf({ declaration, program });
    expect(actual1).toBe(first);
    const actual2 = await DeclarationText.partsOf({ declaration, program: other });
    expect(actual2).not.toBe(first);
  });
});

describe('DeclarationText.cut', () => {
  test('a text within the limit is returned whole', () => {
    expect(DeclarationText.cut({ text: 'a\nb', max: 10 })).toBe('a\nb');
  });

  test('the cut text and its mark fit in the limit', () => {
    const text = Array.from({ length: 50 }, () => {
      return 'abcdefghij';
    }).join('\n');

    expect(DeclarationText.cut({ text, max: 100 }).length).toBeLessThanOrEqual(100);
  });

  test('a longer text is cut at a line and marked', () => {
    const cut = DeclarationText.cut({ text: 'first line\nsecond line\nthird line here', max: 35 });

    expect(cut).toBe(`first line\nsecond line\n${DeclarationText.CUT_MARK}`);
  });
});

describe('DeclarationText.withoutDoc', () => {
  test('removes the leading TSDoc block and keeps the code', () => {
    const text = '/** One.\n * Two. */\nexport declare const a: number;';

    expect(DeclarationText.withoutDoc({ declaration: text })).toBe(
      'export declare const a: number;',
    );
  });

  test('a declaration with no TSDoc is unchanged', () => {
    expect(DeclarationText.withoutDoc({ declaration: 'export declare const a: number;' })).toBe(
      'export declare const a: number;',
    );
  });
});

describe('a package that publishes its TypeScript source', () => {
  const sourcePackage = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'atlas-source-package-'));

    roots.push(root);

    const files: Record<string, string> = {
      'package.json': JSON.stringify({
        name: '@x/src',
        version: '1.0.0',
        exports: { '.': './src/index.ts', './extra': { import: './src/extra.ts' } },
      }),
      'src/index.ts':
        "/** Adds two. */\nexport function add(a: number, b: number): number {\n  return a + b;\n}\nexport function bare(): string {\n  return 'x';\n}\nexport * from './more.ts';\n",
      'src/more.ts': '/** From another file. */\nexport const more = 1;\nexport class Undoc {}\n',
      'src/extra.ts': 'export const extra = 2;\n',
    };

    const projectFiles = Object.entries(files);

    for (const [path, text] of projectFiles) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    return root;
  };

  test('its entries are read only when asked, with the doc of each export and a signature, no body', async () => {
    const root = sourcePackage();

    expect(PackageEntries.readDirectory({ directory: root }).entries).toEqual([]);

    const read = PackageEntries.readDirectory({ directory: root, withSource: true });

    expect(
      read.entries.map((entry) => {
        return entry.subpath;
      }),
    ).toEqual(['.', './extra']);

    const symbols = await AtlasSymbols.recordsOf({ repoRoot: root, packages: [read] });
    const records = new Map(
      symbols.map((record) => {
        return [`${record.specifier}:${record.name}`, record];
      }),
    );

    expect(records.get('@x/src:add')?.doc).toBe('Adds two.');
    expect(records.get('@x/src:add')?.declaration).toContain('add(a: number, b: number): number');
    expect(records.get('@x/src:add')?.declaration).not.toContain('return a + b');
    expect(records.get('@x/src:bare')?.doc).toBe('');
    expect(records.get('@x/src:more')?.doc).toBe('From another file.');
    expect(records.get('@x/src:Undoc')?.doc).toBe('');
    expect(records.get('@x/src/extra:extra')?.doc).toBe('');
  });

  test('a .d.ts entry wins over a source entry of the same subpath', () => {
    expect(
      PackageEntries.sourceEntriesOf({
        exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
      }),
    ).toEqual([]);
    expect(
      PackageEntries.sourceEntriesOf({
        exports: { '.': { types: './src/index.ts' }, './x': './src/x.d.ts', './json': './a.json' },
      }),
    ).toEqual([{ subpath: '.', types: './src/index.ts' }]);
  });
});

describe('a record of a source file never holds a value', () => {
  const SOURCE = [
    "export function body(): string {\n  return 'LEAK_BODY';\n}",
    "export const arrow = (): string => 'LEAK_ARROW';",
    "export const config = { token: 'LEAK_TOKEN' };",
    "export const { destructured = 'LEAK_DESTR' } = { destructured: undefined as string | undefined };",
    "export default function (a: string): string {\n  return 'LEAK_DEFAULT_FN' + a;\n}",
    "export function withDefault(a = process.env.LEAK_PARAM, { b = 'LEAK_PATTERN' } = {}): void {}",
    "export class Named<T> extends mixin('LEAK_EXTENDS') implements Marker<T> {\n  field = 'LEAK_FIELD';\n}",
    'declare function mixin(name: string): new () => object;\ninterface Marker<T> { value: T }',
    "export enum Level { Low = 'LEAK_ENUM' }",
    "export * as everything from './other.ts';",
    "export class Statics {\n  static readonly TOKEN = 'LEAK_STATIC_FIELD';\n  static helper(a = 'LEAK_STATIC_DEFAULT'): string {\n    return 'LEAK_STATIC_BODY' + a;\n  }\n}",
  ].join('\n');
  const OTHER = "export const hidden = 'LEAK_OTHER_FILE';\n";

  const recordsOfSource = async (): Promise<ISymbolRecord[]> => {
    const root = mkdtempSync(join(tmpdir(), 'atlas-source-leak-'));

    roots.push(root);

    const files: Record<string, string> = {
      'package.json': JSON.stringify({
        name: '@x/leak',
        version: '1.0.0',
        exports: { '.': './src/index.ts' },
      }),
      'src/index.ts': SOURCE,
      'src/other.ts': OTHER,
    };

    const projectFiles = Object.entries(files);

    for (const [path, text] of projectFiles) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    return AtlasSymbols.recordsOf({
      repoRoot: root,
      packages: [PackageEntries.readDirectory({ directory: root, withSource: true })],
    });
  };

  test('neither the signature nor the declaration of any export quotes a body, an initializer or a default', async () => {
    const records = await recordsOfSource();
    const names = records
      .map((record) => {
        return record.name;
      })
      .sort();

    expect(names).toEqual(
      [
        'Level',
        'Named',
        'Statics',
        'arrow',
        'body',
        'config',
        'default',
        'destructured',
        'everything',
        'withDefault',
      ].sort(),
    );

    for (const record of records) {
      expect(`${record.signature}\n${record.declaration ?? ''}`).not.toContain('LEAK');
    }
  });

  test('what is said instead is the name and the types', async () => {
    const sourceRecords = await recordsOfSource();
    const bySymbol = new Map(
      sourceRecords.map((record) => {
        return [record.name, record.signature];
      }),
    );

    expect(bySymbol.get('body')).toBe('function body(): string');
    expect(bySymbol.get('arrow')).toBe('const arrow');
    expect(bySymbol.get('withDefault')).toBe('function withDefault(a?, { ... }?): void');
    expect(bySymbol.get('Named')).toBe('class Named<T> extends ... implements Marker<T>');
    expect(bySymbol.get('everything')).toBe('namespace everything');
  });
});

describe('the exports of a source package that are and are not read', () => {
  test('a condition nested under another is looked through, a pattern subpath is not read', () => {
    expect(
      PackageEntries.sourceEntriesOf({
        exports: {
          '.': { import: { types: './src/a.ts', default: './src/a.js' } },
          './*': './src/*.ts',
          './b': { default: { bun: './src/b.ts' } },
          './c': './src/c.js',
        },
      }),
    ).toEqual([
      { subpath: '.', types: './src/a.ts' },
      { subpath: './b', types: './src/b.ts' },
    ]);
  });
});

describe('an export another package declares', () => {
  test('points at the same declaration as the declaring package', async () => {
    const root = mkdtempSync(join(tmpdir(), 'atlas-re-export-'));

    roots.push(root);

    const files: Record<string, string> = {
      'packages/kernel/package.json': JSON.stringify({
        name: '@x/kernel',
        version: '1.0.0',
        exports: { '.': { types: './dist/index.d.ts' } },
      }),
      'packages/kernel/dist/index.d.ts':
        '/** Waits. */\nexport declare function sleep(): Promise<void>;\n',
      'packages/umbrella/package.json': JSON.stringify({
        name: '@x/umbrella',
        version: '1.0.0',
        exports: { '.': { types: './dist/index.d.ts' } },
      }),
      'packages/umbrella/dist/index.d.ts': 'export * from "../../kernel/dist/index.js";\n',
    };

    const projectFiles = Object.entries(files);

    for (const [path, text] of projectFiles) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    const records = await AtlasSymbols.recordsOf({
      repoRoot: root,
      packages: ['kernel', 'umbrella'].map((dir) => {
        return PackageEntries.readDirectory({ directory: join(root, 'packages', dir) });
      }),
    });
    const kernel = records.find((record) => {
      return record.package === '@x/kernel';
    });
    const umbrella = records.find((record) => {
      return record.package === '@x/umbrella';
    });

    expect(umbrella?.doc).toBe('Waits.');
    expect(`${umbrella?.file}:${umbrella?.line}`).toBe(`${kernel?.file}:${kernel?.line}`);
    expect(umbrella?.shape).toBe(kernel?.shape);
  });
});
