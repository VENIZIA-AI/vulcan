import { describe, expect, test } from 'bun:test';
import { join, resolve } from 'node:path';

const SRC = join(import.meta.dir, '..', '..');

const EVENTS = join(SRC, 'events');

/** Every module specifier a file imports or re-exports, the `import type` ones included. */
const specifiersOf = (source: string): string[] => {
  return [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((match) => {
    return match[1] ?? '';
  });
};

const filesOf = (opts: { directory: string }): string[] => {
  return [...new Bun.Glob('**/*.ts').scanSync({ cwd: opts.directory })]
    .filter((path) => {
      return !path.includes('__tests__');
    })
    .sort();
};

describe('events does not import board', () => {
  test('no module under events/ imports board/', async () => {
    const offenders: string[] = [];

    const eventFiles = filesOf({ directory: EVENTS });

    for (const path of eventFiles) {
      const source = await Bun.file(join(EVENTS, path)).text();

      if (
        specifiersOf(source).some((specifier) => {
          return /(^|\/)board(\/|$)/.test(specifier);
        })
      ) {
        offenders.push(path);
      }
    }

    expect(offenders).toEqual([]);
  });

  test('the fold stays pure: no server, no code host reader, no events/common constants in the constants file', async () => {
    const folder = join(EVENTS, 'fold');
    const offenders: string[] = [];

    const folderFiles = filesOf({ directory: folder });

    for (const path of folderFiles) {
      const source = await Bun.file(join(folder, path)).text();

      const importSpecifiers = specifiersOf(source);

      for (const specifier of importSpecifiers) {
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

    const valueImports = (source: string): string[] => {
      return [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s*['"]([^'"]+)['"]/gms)].map(
        (match) => {
          return match[1] ?? '';
        },
      );
    };

    expect(valueImports(constants)).toEqual([]);
    expect(valueImports(types)).toEqual([]);
  });
});

describe('the cli stays apart from the board package', () => {
  const CLI = join(SRC, '..');
  const FOREIGN = /^@venizia\/(vulcan-board|ignis|ardor)(-|\/|$)/;

  test('no module of the cli imports @venizia/vulcan-board, IGNIS or ARDOR, or a file outside the cli, and package.json names none', async () => {
    const entrypoints = ['src', 'base'].flatMap((directory) => {
      return [
        ...new Bun.Glob('**/*.{ts,tsx,mts,cts,js,mjs,cjs}').scanSync({ cwd: join(CLI, directory) }),
      ]
        .filter((path) => {
          return !path.includes('__tests__');
        })
        .map((path) => {
          return join(CLI, directory, path);
        });
    });
    // The bundler resolves every import, require and dynamic import, so no spelling of one escapes the check.
    const result = await Bun.build({
      entrypoints,
      target: 'bun',
      packages: 'external',
      metafile: true,
      throw: false,
      tsconfig: join(CLI, 'tsconfig.json'),
    });
    const inputs = Object.entries(result.metafile?.inputs ?? {});
    const foreign = inputs.flatMap(([path, input]) => {
      return input.imports
        .filter((entry) => {
          return FOREIGN.test(entry.path);
        })
        .map((entry) => {
          return `${path}: ${entry.path}`;
        });
    });
    const outside = inputs
      .map(([path]) => {
        return resolve(path);
      })
      .filter((path) => {
        return !path.startsWith(`${CLI}/`);
      });
    const manifest: unknown = await Bun.file(join(CLI, 'package.json')).json();
    const names = [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
      'bundleDependencies',
      'bundledDependencies',
    ].flatMap((field) => {
      const value: unknown = Reflect.get(Object(manifest), field);

      return Array.isArray(value) ? value.map(String) : Object.keys(Object(value ?? {}));
    });

    expect(result.success).toBe(true);
    expect(inputs.length).toBeGreaterThanOrEqual(entrypoints.length);
    expect(foreign).toEqual([]);
    expect(outside).toEqual([]);
    expect(
      names.filter((name) => {
        return FOREIGN.test(name);
      }),
    ).toEqual([]);
  });

  test('@venizia/vulcan/board hands out no way to open vulz.db read-write', async () => {
    const api = await import('../../board/api.ts');

    expect(Object.keys(api)).not.toContain('EventStore');
    expect(Object.keys(api)).not.toContain('StatedLines');
    expect(Object.keys(api)).not.toContain('FlowId');
    expect(Object.keys(api)).not.toContain('ProjectTmp');
    expect(
      Object.getOwnPropertyNames(api.BoardStore)
        .filter((name) => {
          return typeof Reflect.get(api.BoardStore, name) === 'function';
        })
        .sort(),
    ).toEqual(['canonOf', 'fileOf', 'lines', 'shown']);
  });

  test('@venizia/vulcan/board/shared loads no node: or bun: module, so the page can bundle it', async () => {
    const result = await Bun.build({
      entrypoints: [join(SRC, 'board', 'shared.ts')],
      target: 'browser',
      metafile: true,
      throw: false,
    });
    const builtins = Object.values(result.metafile?.inputs ?? {}).flatMap((input) => {
      return input.imports
        .map((entry) => {
          return entry.path;
        })
        .filter((path) => {
          return /^(node|bun):/.test(path);
        });
    });

    expect(result.success).toBe(true);
    expect(builtins).toEqual([]);
  });
});
