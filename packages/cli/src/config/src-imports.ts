import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { ConfigConstants } from './common/index.ts';
import type { TCodemodResult } from './common/index.ts';

const SOURCE_FILE = /\.(?:ts|tsx)$/;
const DECLARATION_FILE = /\.d\.ts$/;
const TSCONFIG_FILE = /^tsconfig[^/]*\.json$/;
const ALIAS_IMPORT = /(from\s+|import\(\s*|mock\.module\(\s*|import\s+)(['"])@\/([^'"]+)\2/g;
const RELATIVE_IMPORT =
  /(from\s+|import\(\s*|mock\.module\(\s*|import\s+)(['"])(\.{1,2}(?:\/[^'"]*)?)\2/g;
const ALIAS_PATHS = /\n[ \t]*"paths"\s*:\s*\{\s*"@\/\*"\s*:\s*\[[^\]]*\]\s*\},?/;
const COMPILER_OPTIONS = /("compilerOptions"\s*:\s*\{)/;
const REWRITE_OPTION = 'rewriteRelativeImportExtensions';

/**
 * The imports of one app or package, moved from the `@/` alias to Node subpath imports: `@/common/x` becomes `#src/common/x` (a
 * folder names its `index`), a relative import gets the extension of the file it names (`./x` becomes `./x.ts`, a folder
 * `./y/index.ts`), `package.json` gets `"imports": { "#src/*": "./src/*.js" }` and `tsconfig` loses the `paths` of `@/*`, so the
 * build rewrites no alias. It reads `src/`, `package.json`, `tsconfig.json` and the tsconfig files of `.configs/`. Running it again
 * changes nothing. The mapping ends in `.js`, which TypeScript, Bun and Vite find as the `.ts` or `.tsx` file.
 */
export class SrcImportsCodemod {
  static readonly NAME = 'src-imports';

  /** What the codemod reads and writes, from the root of the app or package: a folder (with a slash) or a file. */
  static readonly ACCESS = {
    read: ['src/', 'package.json', 'tsconfig.json', `${ConfigConstants.DIRECTORY}/`],
    write: ['src/', 'package.json', 'tsconfig.json', `${ConfigConstants.DIRECTORY}/`],
    remove: [],
  };

  /** The files it reads, from `root`: the source of `src/`, `package.json` and the tsconfig files. */
  static filesOf(opts: { root: string }): string[] {
    const walk = (folder: string): string[] => {
      return existsSync(join(opts.root, folder))
        ? readdirSync(join(opts.root, folder), { recursive: true, withFileTypes: true })
            .filter((entry) => {
              return entry.isFile() && !entry.parentPath.includes('node_modules');
            })
            .map((entry) => {
              return join(entry.parentPath, entry.name).slice(opts.root.length + 1);
            })
        : [];
    };

    const sources = walk('src').filter((path) => {
      return SOURCE_FILE.test(path) && !DECLARATION_FILE.test(path);
    });
    const configs = walk(ConfigConstants.DIRECTORY).filter((path) => {
      return TSCONFIG_FILE.test(posix.basename(path));
    });
    const own = ['package.json', 'tsconfig.json'].filter((path) => {
      return existsSync(join(opts.root, path));
    });

    return [...sources, ...own, ...configs];
  }

  static run(opts: {
    read: (path: string) => string | undefined;
    list: () => string[];
  }): TCodemodResult {
    const files = opts.list();
    const sources = files.filter((path) => {
      return path.startsWith('src/') && SOURCE_FILE.test(path);
    });
    const known = new Set(sources);

    const fileOrFolder = (base: string): string | undefined => {
      return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => {
        return known.has(path);
      });
    };

    let aliasCount = 0;
    let relativeCount = 0;
    const changes = files.flatMap((path) => {
      const text = opts.read(path);

      if (text === undefined) {
        return [];
      }

      const result = SrcImportsCodemod.rewrite({ path, text, resolve: fileOrFolder });

      aliasCount += result.aliases;
      relativeCount += result.relatives;

      return result.text === text ? [] : [{ path, text: result.text }];
    });

    return {
      ok: true,
      changes,
      notes:
        changes.length === 0
          ? []
          : [
              `src-imports: ${aliasCount} alias imports and ${relativeCount} relative imports in ${changes.length} files`,
            ],
    };
  }

  private static rewrite(opts: {
    path: string;
    text: string;
    resolve: (base: string) => string | undefined;
  }): { text: string; aliases: number; relatives: number } {
    if (opts.path === 'package.json') {
      return { text: SrcImportsCodemod.packageJson({ text: opts.text }), aliases: 0, relatives: 0 };
    }

    if (TSCONFIG_FILE.test(posix.basename(opts.path))) {
      return { text: SrcImportsCodemod.tsconfig({ text: opts.text }), aliases: 0, relatives: 0 };
    }

    const folder = dirname(opts.path);
    let aliases = 0;
    let relatives = 0;
    const aliased = opts.text.replace(
      ALIAS_IMPORT,
      (whole, lead: string, quote: string, spec: string) => {
        const target = opts.resolve(`src/${spec}`);

        if (target === undefined) {
          return whole;
        }

        aliases += 1;

        return `${lead}${quote}#src/${target.slice('src/'.length).replace(SOURCE_FILE, '')}${quote}`;
      },
    );
    const text = aliased.replace(
      RELATIVE_IMPORT,
      (whole, lead: string, quote: string, spec: string) => {
        const target = /\.[a-z]+$/.test(spec) ? undefined : opts.resolve(posix.join(folder, spec));

        if (target === undefined) {
          return whole;
        }

        relatives += 1;

        return `${lead}${quote}${posix.relative(folder, target).replace(/^(?!\.)/, './')}${quote}`;
      },
    );

    return { text, aliases, relatives };
  }

  /** `"imports": { "#src/*": "./src/*.js" }` after `type`, unless `package.json` names `#src/*` already. */
  private static packageJson(opts: { text: string }): string {
    const parsed: Record<string, unknown> = JSON.parse(opts.text);
    const imports = parsed.imports;

    if (typeof imports === 'object' && imports !== null && '#src/*' in imports) {
      return opts.text;
    }

    const entries = Object.entries(parsed);
    const at = entries.findIndex(([key]) => {
      return key === 'type';
    });
    const added: [string, unknown] = [
      'imports',
      {
        ...(typeof imports === 'object' && imports !== null ? imports : {}),
        '#src/*': './src/*.js',
      },
    ];
    const rest = entries.filter(([key]) => {
      return key !== 'imports';
    });
    const position = at === -1 ? rest.length : at + 1;

    return `${JSON.stringify(Object.fromEntries([...rest.slice(0, position), added, ...rest.slice(position)]), null, 2)}\n`;
  }

  /** Removes the `paths` of `@/*` and turns `rewriteRelativeImportExtensions` on, so `tsc` writes the `.js` of the `.ts` imports. */
  private static tsconfig(opts: { text: string }): string {
    const withoutPaths = opts.text.replace(ALIAS_PATHS, '');

    if (withoutPaths === opts.text || withoutPaths.includes(REWRITE_OPTION)) {
      return withoutPaths;
    }

    return withoutPaths.replace(COMPILER_OPTIONS, `$1\n    "${REWRITE_OPTION}": true,`);
  }
}
