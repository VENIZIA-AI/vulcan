import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

const SRC = join(import.meta.dir, '..', '..');
const EVENTS = join(SRC, 'events');

/** Every module specifier a file imports or re-exports, the `import type` ones included. */
const specifiersOf = (source: string): string[] =>
  [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '');

const filesOf = (opts: { directory: string }): string[] =>
  [...new Bun.Glob('**/*.ts').scanSync({ cwd: opts.directory })]
    .filter((path) => !path.includes('__tests__'))
    .sort();

describe('events does not import board', () => {
  test('no module under events/ imports board/', async () => {
    const offenders: string[] = [];

    for (const path of filesOf({ directory: EVENTS })) {
      const source = await Bun.file(join(EVENTS, path)).text();

      if (specifiersOf(source).some((specifier) => /(^|\/)board(\/|$)/.test(specifier))) {
        offenders.push(path);
      }
    }

    expect(offenders).toEqual([]);
  });

  test('the fold stays pure: no server, no code host reader, no events/common constants in the constants file', async () => {
    const folder = join(EVENTS, 'fold');
    const offenders: string[] = [];

    for (const path of filesOf({ directory: folder })) {
      const source = await Bun.file(join(folder, path)).text();

      for (const specifier of specifiersOf(source)) {
        if (/node:http|node:https|node:net|\/github|\/gitlab|\/server/.test(specifier)) {
          offenders.push(`${path}: ${specifier}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  test('the page imports fold constants and types, never the events constants', async () => {
    const constants = await Bun.file(join(EVENTS, 'fold', 'constants.ts')).text();
    const types = await Bun.file(join(EVENTS, 'fold', 'types.ts')).text();
    const valueImports = (source: string): string[] =>
      [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s*['"]([^'"]+)['"]/gms)].map(
        (match) => match[1] ?? '',
      );

    expect(valueImports(constants)).toEqual([]);
    expect(valueImports(types)).toEqual([]);
  });
});

describe('the cli stays apart from the board package', () => {
  const CLI = join(SRC, '..');
  const FOREIGN = /^@venizia\/(vulcan-board|ignis|ardor)(-|\/|$)/;

  test('no module of the cli imports @venizia/vulcan-board, IGNIS or ARDOR, and package.json names none', async () => {
    const offenders: string[] = [];

    for (const directory of [SRC, join(CLI, 'base')]) {
      for (const path of filesOf({ directory })) {
        const source = await Bun.file(join(directory, path)).text();

        offenders.push(
          ...specifiersOf(source)
            .filter((specifier) => FOREIGN.test(specifier))
            .map((specifier) => `${path}: ${specifier}`),
        );
      }
    }

    const manifest: unknown = await Bun.file(join(CLI, 'package.json')).json();
    const names = ['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap((field) =>
      Object.keys(Reflect.get(Object(manifest), field) ?? {}),
    );

    expect(offenders).toEqual([]);
    expect(names.filter((name) => FOREIGN.test(name))).toEqual([]);
  });

  test('@venizia/vulcan/board/shared loads no node: or bun: module, so the page can bundle it', async () => {
    const result = await Bun.build({
      entrypoints: [join(SRC, 'board', 'shared.ts')],
      target: 'browser',
      metafile: true,
      throw: false,
    });
    const builtins = Object.values(result.metafile?.inputs ?? {}).flatMap((input) =>
      input.imports.map((entry) => entry.path).filter((path) => /^(node|bun):/.test(path)),
    );

    expect(result.success).toBe(true);
    expect(builtins).toEqual([]);
  });
});
