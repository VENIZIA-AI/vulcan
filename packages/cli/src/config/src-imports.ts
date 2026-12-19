import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { ConfigConstants } from './common/index.ts';
import type { TCodemodResult } from './common/index.ts';

const SOURCE_FILE = /\.(?:ts|tsx)$/;

const DECLARATION_FILE = /\.d\.ts$/;

const TSCONFIG_FILE = /^tsconfig[^/]*\.json$/;

const ALIAS_IMPORT =
  /(?<![\w$.])(from\s+|import\(\s*|mock\.module\(\s*|import\s+)(['"])@\/([^'"]+)\2/g;

const RELATIVE_IMPORT =
  /(?<![\w$.])(from\s+|import\(\s*|mock\.module\(\s*|import\s+)(['"])(\.{1,2}(?:\/[^'"]*)?)\2/g;

const ALIAS_PATHS_ENTRY = /\s*"@\/\*"\s*:\s*\[[^\]]*\]\s*,?/;

const EMPTY_PATHS = /\n[ \t]*"paths"\s*:\s*\{\s*\},?/;

const ANY_PATHS = /"paths"\s*:/;

const WITH_EXTENSION = /\.(?:ts|tsx|js|jsx|mjs|cjs|json)$/;

const REGEX_PRECEDERS = '(,=:[!&|?{};';

const COMPILER_OPTIONS = /("compilerOptions"\s*:\s*\{)/;

const REWRITE_OPTION = 'rewriteRelativeImportExtensions';

/**
 * The imports of one app or package, moved from the `@/` alias to Node subpath imports: `@/common/x` becomes `#src/common/x` (a
 * folder names its `index`), a relative import gets the extension of the file it names (`./x` becomes `./x.ts`, a folder
 * `./y/index.ts`), `package.json` gets `"imports": { "#src/*": "./src/*.js" }` and `tsconfig` loses the `paths` of `@/*`, so the
 * build rewrites no alias. An import inside a string, a comment or a template is left alone. It reads `src/`, `package.json`,
 * `tsconfig.json` and the tsconfig files of `.configs/`. A relative import that still has no extension afterwards (the scanner
 * can misread a regular expression after a keyword, or a template's `${}`) is named in a note. Running it again changes nothing. The mapping ends in `.js`, which TypeScript, Bun and Vite find as the `.ts` or `.tsx` file.
 */
export class SrcImportsCodemod {
  static readonly NAME = 'src-imports';

  /** What the codemod reads, from the root of the app or package: a folder (with a slash) or a file. It writes only what it read. */
  static readonly ACCESS = {
    read: ['src/', 'package.json', 'tsconfig.json', `${ConfigConstants.DIRECTORY}/`],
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

    const isSetting = (path: string): boolean => {
      return path === 'package.json' || TSCONFIG_FILE.test(posix.basename(path));
    };

    const code = files.filter((file) => {
      return !isSetting(file);
    });
    let aliasCount = 0;
    let relativeCount = 0;
    const missed: string[] = [];
    const changes: { path: string; text: string }[] = [];

    for (const path of code) {
      const text = opts.read(path);

      if (text === undefined) {
        continue;
      }

      const result = SrcImportsCodemod.rewrite({ path, text, resolve: fileOrFolder });

      aliasCount += result.aliases;
      relativeCount += result.relatives;

      const left = [...result.text.matchAll(RELATIVE_IMPORT)]
        .map((match) => {
          return match[3];
        })
        .filter((spec) => {
          return !WITH_EXTENSION.test(spec);
        });

      if (left.length > 0) {
        missed.push(
          `src-imports: ${path} still has relative imports without an extension: ${left.join(', ')}`,
        );
      }

      if (result.text !== text) {
        changes.push({ path, text: result.text });
      }
    }

    const settings = files.filter(isSetting);
    const leftovers: string[] = [...missed];

    for (const path of settings) {
      const text = opts.read(path);

      if (text === undefined) {
        continue;
      }

      const result =
        path === 'package.json'
          ? { text: SrcImportsCodemod.packageJson({ text }), isLeftover: false }
          : SrcImportsCodemod.tsconfig({ text, isRewriting: relativeCount > 0 });

      if (result.isLeftover) {
        leftovers.push(
          `src-imports: ${path} still has paths entries: move them to imports by hand`,
        );
      }

      if (result.text !== text) {
        changes.push({ path, text: result.text });
      }
    }

    return {
      ok: true,
      changes,
      notes: [
        ...(changes.length === 0
          ? []
          : [
              `src-imports: ${aliasCount} alias imports and ${relativeCount} relative imports in ${changes.length} files`,
            ]),
        ...leftovers,
      ],
    };
  }

  /** 1 at each character of `text` that is code, 0 inside a comment, a string, a template or a regular expression. */
  private static codeMask(opts: { text: string }): Uint8Array {
    const { text } = opts;
    const mask = new Uint8Array(text.length);
    let previous = '';
    let at = 0;

    const skip = (skipping: {
      from: number;
      closer: string;
      isEscaped: boolean;
      isLine: boolean;
    }): number => {
      let end = skipping.from;

      while (end < text.length) {
        if (skipping.isEscaped && text[end] === '\\') {
          end += 2;
          continue;
        }

        if (skipping.isLine && text[end] === '\n') {
          return end;
        }

        if (text.startsWith(skipping.closer, end)) {
          return end + skipping.closer.length;
        }

        end += 1;
      }

      return text.length;
    };

    while (at < text.length) {
      const char = text[at];
      const pair = text.slice(at, at + 2);
      let next = at + 1;
      let isCode = false;

      if (pair === '//') {
        next = skip({ from: at + 2, closer: '\n', isEscaped: false, isLine: false });
      } else if (pair === '/*') {
        next = skip({ from: at + 2, closer: '*/', isEscaped: false, isLine: false });
      } else if (char === "'" || char === '"') {
        next = skip({ from: at + 1, closer: char, isEscaped: true, isLine: true });
      } else if (char === '`') {
        next = skip({ from: at + 1, closer: '`', isEscaped: true, isLine: false });
      } else if (char === '/' && (previous === '' || REGEX_PRECEDERS.includes(previous))) {
        next = skip({ from: at + 1, closer: '/', isEscaped: true, isLine: true });
      } else {
        isCode = true;
      }

      if (isCode) {
        mask[at] = 1;

        if (!/\s/.test(char)) {
          previous = char;
        }
      } else {
        previous = 'x';
      }

      at = next;
    }

    return mask;
  }

  private static rewrite(opts: {
    path: string;
    text: string;
    resolve: (base: string) => string | undefined;
  }): { text: string; aliases: number; relatives: number } {
    const folder = dirname(opts.path);
    const mask = SrcImportsCodemod.codeMask({ text: opts.text });
    let aliases = 0;
    let relatives = 0;
    const aliased = opts.text.replace(
      ALIAS_IMPORT,
      (whole, lead: string, quote: string, spec: string, offset: number) => {
        const target = mask[offset] === 1 ? opts.resolve(`src/${spec}`) : undefined;

        if (target === undefined) {
          return whole;
        }

        aliases += 1;

        return `${lead}${quote}#src/${target.slice('src/'.length).replace(SOURCE_FILE, '')}${quote}`;
      },
    );
    const aliasedMask = SrcImportsCodemod.codeMask({ text: aliased });
    const text = aliased.replace(
      RELATIVE_IMPORT,
      (whole, lead: string, quote: string, spec: string, offset: number) => {
        const target =
          aliasedMask[offset] === 1 ? opts.resolve(posix.join(folder, spec)) : undefined;

        if (target === undefined) {
          return whole;
        }

        relatives += 1;

        return `${lead}${quote}${posix.relative(folder, target).replace(/^(?!\.)/, './')}${quote}`;
      },
    );

    return { text, aliases, relatives };
  }

  /** `"imports": { "#src/*": "./src/*.js" }` after `type` (in place when `imports` exists), unless `package.json` names `#src/*` already. */
  private static packageJson(opts: { text: string }): string {
    const parsed: Record<string, unknown> = JSON.parse(opts.text);
    const imports = parsed.imports;
    const existing = typeof imports === 'object' && imports !== null ? imports : undefined;

    if (existing !== undefined && '#src/*' in existing) {
      return opts.text;
    }

    const indent = /^([ \t]+)"/m.exec(opts.text)?.[1] ?? '  ';
    const ending = opts.text.endsWith('\n') ? '\n' : '';
    const merged = { ...existing, '#src/*': './src/*.js' };

    if (existing !== undefined) {
      return `${JSON.stringify({ ...parsed, imports: merged }, null, indent)}${ending}`;
    }

    const rest = Object.entries(parsed);
    const at = rest.findIndex(([key]) => {
      return key === 'type';
    });
    const position = at === -1 ? rest.length : at + 1;
    const entries = [...rest.slice(0, position), ['imports', merged], ...rest.slice(position)];

    return `${JSON.stringify(Object.fromEntries(entries), null, indent)}${ending}`;
  }

  /**
   * Removes the `@/*` entry of `paths` (and `paths` when it is empty) and turns `rewriteRelativeImportExtensions` on when the
   * imports were rewritten, so `tsc` writes the `.js` of the `.ts` imports. `isLeftover` says `paths` still has entries.
   */
  private static tsconfig(opts: { text: string; isRewriting: boolean }): {
    text: string;
    isLeftover: boolean;
  } {
    const withoutEntry = opts.text.replace(ALIAS_PATHS_ENTRY, '');
    const withoutPaths = withoutEntry.replace(EMPTY_PATHS, '');
    const isRewriting = opts.isRewriting || withoutEntry !== opts.text;
    const isLeftover = ANY_PATHS.test(withoutPaths);

    if (!isRewriting || withoutPaths.includes(REWRITE_OPTION)) {
      return { text: withoutPaths, isLeftover };
    }

    return {
      text: withoutPaths.replace(COMPILER_OPTIONS, `$1\n    "${REWRITE_OPTION}": true,`),
      isLeftover,
    };
  }
}
