import { existsSync, readFileSync } from 'node:fs';
import { Fallback } from '../common/fallback.ts';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const CODE_FILE = /\.[cm]?[jt]sx?$/;

const DECLARATION_FILE = /\.d\.[cm]?ts$/;

/** Folders whose files are not the project's own source. */
const FOREIGN_FOLDER = /(?:^|\/)(?:node_modules|dist|build|coverage)\//;

const REACT_PACKAGES = ['react', 'react-dom'];

/** What a file edit is, by its path alone: the lookup of the rules it asks for. */
export class RuleEditKind {
  /** The kinds in the order they are tried: a test file in a `src` folder is a test, not server code. */
  private static readonly KINDS: readonly { kind: string; query: string; is: RegExp }[] = [
    {
      kind: 'test',
      query: 'write tests',
      is: /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\/)/,
    },
    { kind: 'migration', query: 'database migration', is: /(?:^|\/)migrations?\// },
    {
      kind: 'config',
      query: 'lint or build config',
      is: /(?:\.config\.[cm]?[jt]s$|(?:^|\/)\.configs\/)/,
    },
    { kind: 'react', query: 'react component hook', is: /\.[jt]sx$/ },
    { kind: 'server', query: 'service class code', is: /^(?:.*\/)?src\// },
  ];

  /**
   * The kind of the file at `path` (absolute, or from `root`), or `undefined` for a file that asks for no lookup: one outside the
   * project, in node_modules or a build folder, not code, a declaration file, or server code in a package that depends on React.
   */
  static of(opts: { root: string; path: string }): { kind: string; query: string } | undefined {
    const absolute = isAbsolute(opts.path) ? opts.path : resolve(opts.root, opts.path);
    const inside = relative(opts.root, absolute).replaceAll('\\', '/');

    if (
      inside.startsWith('..') ||
      isAbsolute(inside) ||
      FOREIGN_FOLDER.test(inside) ||
      !CODE_FILE.test(inside) ||
      DECLARATION_FILE.test(inside)
    ) {
      return undefined;
    }

    const found = RuleEditKind.KINDS.find((entry) => {
      return entry.is.test(inside);
    });

    if (
      found?.kind === 'server' &&
      RuleEditKind.isReactPackage({ root: opts.root, file: absolute })
    ) {
      return undefined;
    }

    return found === undefined ? undefined : { kind: found.kind, query: found.query };
  }

  /** The nearest package.json at or above the file, up to the root, depends on React. */
  private static isReactPackage(opts: { root: string; file: string }): boolean {
    for (let folder = dirname(opts.file); ; folder = dirname(folder)) {
      const manifest = join(folder, 'package.json');

      if (existsSync(manifest)) {
        return RuleEditKind.dependsOnReact({ manifest });
      }

      if (folder === opts.root || folder === dirname(folder)) {
        return false;
      }
    }
  }

  private static dependsOnReact(opts: { manifest: string }): boolean {
    return Fallback.of({
      read: () => {
        const parsed: unknown = JSON.parse(readFileSync(opts.manifest, 'utf8'));

        if (typeof parsed !== 'object' || parsed === null) {
          return false;
        }

        return ['dependencies', 'devDependencies', 'peerDependencies'].some((field) => {
          const group: unknown = Reflect.get(parsed, field);

          return (
            typeof group === 'object' &&
            group !== null &&
            REACT_PACKAGES.some((name) => {
              return Object.hasOwn(group, name);
            })
          );
        });
      },
      orElse: false,
    });
  }
}
