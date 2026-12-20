import { TypeScriptApi } from '#src/common/compiler';
import { AtlasGit, AtlasTimeouts } from '#src/common/constants';
import type { TConstValue } from '#src/common/types';
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { join, relative } from 'node:path';
import {
  isCallExpression,
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isNamedExports,
  isNamedImports,
  isNamespaceExport,
  isNamespaceImport,
  isPropertyAccessExpression,
  isStringLiteralLikeNode,
  SyntaxKind,
} from 'typescript/ast';
import type { Node, SourceFile } from 'typescript/ast';

/** How a place reaches a symbol: the plan words each kind differently. */
export class TouchReaches {
  /** The app's code imports or uses the name. */
  static readonly NAME = 'name';
  /** `export * from '<package>'`: the app passes the whole module on, so the name is reached only by its consumers. */
  static readonly REEXPORT = 're-export';
  /** The symbol is a module specifier and this line imports it: the import alone is not what a change breaks. */
  static readonly MODULE = 'module';
}

export type TTouchReach = TConstValue<typeof TouchReaches>;

/** One place in the app's code a migration item reaches. */
export interface IMigrationTouch {
  /** Relative to the app directory. */
  file: string;
  line: number;
  symbol: string;
  reach: TTouchReach;
}

/** What to look for: the symbols of one migration item, as imported from the packages it names. */
export interface IScanTarget {
  id: string;
  /** npm package names; an import counts when its specifier is one of them or a sub-path of one. */
  packages: string[];
  /** `Name`, `Name.member` or a module specifier, as a changelog entry spells them. */
  symbols: string[];
}

/** What one source file says about names it imports and where it uses them. */
interface IFileFacts {
  /** Every `import ... from` and `export ... from` with a string specifier, and `import('...')`. */
  modules: { specifier: string; line: number }[];
  /** `export * from '<specifier>'`: everything of the module, so every bare name of it. */
  stars: { specifier: string; line: number }[];
  /** Named imports and the names `export { } from` re-exports. */
  named: { specifier: string; imported: string; line: number }[];
  /** Local names bound by an import: `{ A as B }` binds `B` to `A`; `* as ns` and a default import bind the local to everything. */
  bindings: { local: string; imported: string; specifier: string; isNamespace: boolean }[];
  /** Every identifier that is not a member name, with the member read from it (`a.b.c`: member `b`, deeper `c`). */
  uses: { local: string; member?: string; deeper?: string; line: number }[];
}

const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build', 'coverage']);

const belongsTo = (opts: { specifier: string; packages: string[] }): boolean => {
  return opts.packages.some((name) => {
    return opts.specifier === name || opts.specifier.startsWith(`${name}/`);
  });
};

/** Source files under `directory`; a folder that cannot be read is named in `unreadable` and left out. */
const filesOf = (opts: { directory: string; unreadable: string[]; root?: string }): string[] => {
  const root = opts.root ?? opts.directory;
  let entries: Dirent[];

  try {
    entries = readdirSync(opts.directory, { withFileTypes: true });
  } catch {
    opts.unreadable.push(relative(root, opts.directory) || '.');

    return [];
  }

  return entries.flatMap((entry) => {
    const path = join(opts.directory, entry.name);

    if (entry.isDirectory()) {
      return entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)
        ? []
        : filesOf({ directory: path, unreadable: opts.unreadable, root });
    }

    return entry.isFile() && SOURCE_FILE.test(entry.name) ? [path] : [];
  });
};

const NO_GIT_NOTE =
  'Git could not list the files (not a git work tree, git not installed, or git failed or timed out): every source file under the app was scanned, git-ignored folders included.';

const NESTED_REPOSITORIES_NOTE = 'Not scanned, nested git repositories:';

const NESTED_REPOSITORIES_SHOWN = 10;

const IGNORED_APP_NOTE =
  'The app folder is itself git-ignored: every source file under it was scanned, nested git-ignored folders included.';

const GIT_LIST_MAX_BYTES = 512 * 1024 * 1024;

const isSkippedDirectory = (name: string): boolean => {
  return name.startsWith('.') || SKIPPED_DIRECTORIES.has(name);
};

const isRegularFile = (path: string): boolean => {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
};

const git = (opts: {
  directory: string;
  args: string[];
}): { status: number | null; out: string } => {
  const result = spawnSync('git', opts.args, {
    cwd: opts.directory,
    encoding: 'utf8',
    timeout: AtlasTimeouts.LOCAL_GIT_MS,
    killSignal: 'SIGKILL',
    maxBuffer: GIT_LIST_MAX_BYTES,
    env: AtlasGit.buildEnvironment(),
  });

  return { status: result.status, out: result.stdout };
};

/**
 * The source files git sees under `directory`: tracked, plus new and not ignored (so a file not yet added is
 * scanned and the old copies of a project in an ignored folder are not). `undefined` when git cannot say. Nested
 * repositories and submodules are not listed.
 */
const gitFilesOf = (opts: {
  directory: string;
}): { files: string[]; nested: string[] } | undefined => {
  const listed = git({
    directory: opts.directory,
    args: ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  });

  if (listed.status !== 0) {
    return undefined;
  }

  const found = new Set<string>();
  const nested: string[] = [];
  const names = listed.out.split('\0');

  for (const name of names) {
    const folders = name.split('/').slice(0, -1);

    if (folders.some(isSkippedDirectory)) {
      continue;
    }

    // An untracked repository inside the app is listed as a folder and never entered.
    if (name.endsWith('/')) {
      nested.push(name);

      continue;
    }

    if (!SOURCE_FILE.test(name)) {
      continue;
    }

    const path = join(opts.directory, name);

    if (isRegularFile(path)) {
      found.add(path);
    }
  }

  return { files: [...found], nested };
};

/** The files to scan, and a note when git could not narrow them or left nested repositories out. */
const appFilesOf = (opts: {
  directory: string;
  unreadable: string[];
}): { files: string[]; note?: string } => {
  // An app inside an ignored folder is listed by git as nothing, or as the few files someone force-added: walk it whole.
  const ignored = git({
    directory: opts.directory,
    args: ['check-ignore', '-q', '--no-index', '--', '.'],
  });

  if (ignored.status === 0) {
    return { files: filesOf(opts), note: IGNORED_APP_NOTE };
  }

  const listed = gitFilesOf({ directory: opts.directory });

  if (listed === undefined) {
    return { files: filesOf(opts), note: NO_GIT_NOTE };
  }

  if (listed.nested.length === 0) {
    return { files: listed.files };
  }

  const shown = listed.nested.slice(0, NESTED_REPOSITORIES_SHOWN).join(', ');
  const more = listed.nested.length - NESTED_REPOSITORIES_SHOWN;

  return {
    files: listed.files,
    note: `${NESTED_REPOSITORIES_NOTE} ${shown}${more > 0 ? ` and ${more} more` : ''}`,
  };
};

/**
 * Where an app's code uses what a migration names. Syntax only (no program, no type check): an
 * import binding is followed to its uses by name, so a local that shadows an import is counted -
 * the plan lists a place to look, never an edit.
 */
/** What a scan found: the touches of each target by id, and the files it could not read. */
export interface IScanResult {
  touches: Record<string, IMigrationTouch[]>;
  /** Relative paths of files or folders that could not be read; the rest was scanned. */
  unreadable: string[];
  /** A line for the plan when the scan was not the plain git listing: it walked every folder (git could not list, or the app folder is ignored) or left nested repositories out. */
  note?: string;
}

export class AppScan {
  /** One compiler process for the whole app: a file is parsed in it and released at once. */
  static scan(opts: { app: string; targets: IScanTarget[] }): Promise<IScanResult> {
    return TypeScriptApi.scoped({
      task: () => {
        return AppScan.scanFiles(opts);
      },
    });
  }

  private static async scanFiles(opts: {
    app: string;
    targets: IScanTarget[];
  }): Promise<IScanResult> {
    const found: Record<string, IMigrationTouch[]> = Object.fromEntries(
      opts.targets.map((target) => {
        return [target.id, []];
      }),
    );
    const unreadable: string[] = [];
    const needles = opts.targets.flatMap((target) => {
      return target.symbols.map((symbol) => {
        return symbol.startsWith('@') ? symbol : symbol.split('.')[0];
      });
    });
    const packages = opts.targets.flatMap((target) => {
      return target.packages;
    });
    // A place is reached only through an import of a target's package, or names a module specifier symbol as written.
    const anchors = [
      ...packages,
      ...opts.targets.flatMap((target) => {
        return target.symbols.filter((symbol) => {
          return symbol.startsWith('@');
        });
      }),
    ];

    const { files: appFiles, note } = appFilesOf({ directory: opts.app, unreadable });

    for (const path of appFiles) {
      let text: string;

      try {
        text = readFileSync(path, 'utf8');
      } catch {
        unreadable.push(relative(opts.app, path));

        continue;
      }

      // Most files do not name a package of the targets: they are never parsed.
      const hasAnchor = anchors.some((anchor) => {
        return text.includes(anchor);
      });

      if (!hasAnchor) {
        continue;
      }

      // Most files name none of the symbols: they are never parsed. `export *` names none, only the package.
      const names = needles.some((needle) => {
        return text.includes(needle);
      });
      const stars =
        text.includes('export *') &&
        packages.some((name) => {
          return text.includes(name);
        });

      if (!names && !stars) {
        continue;
      }

      const facts = await TypeScriptApi.parse({
        fileName: path,
        text,
        use: (source) => {
          return AppScan.factsOf({ source });
        },
      });
      const file = relative(opts.app, path);

      for (const target of opts.targets) {
        found[target.id].push(...AppScan.touchesIn({ facts, target, file }));
      }
    }

    return {
      touches: found,
      unreadable: unreadable.map((path) => {
        return path;
      }),
      ...(note === undefined ? {} : { note }),
    };
  }

  /** Every place of one file that touches a symbol of the target. */
  private static touchesIn(opts: {
    facts: IFileFacts;
    target: IScanTarget;
    file: string;
  }): IMigrationTouch[] {
    const { facts, target } = opts;
    const reachedBy = AppScan.reachedBy({ facts, target });

    return target.symbols.flatMap((symbol) => {
      return AppScan.linesOf({ facts, target, symbol, reachedBy }).map(({ line, reach }) => {
        return { file: opts.file, line, symbol, reach };
      });
    });
  }

  /**
   * The uses of the file that read a name of the target's packages, by the name they reach: built once per file and
   * target, so a symbol is a lookup and not a walk over every use.
   */
  private static reachedBy(opts: {
    facts: IFileFacts;
    target: IScanTarget;
  }): Map<string, { member: string | undefined; line: number }[]> {
    const { facts, target } = opts;
    const bound = new Map<string, IFileFacts['bindings'][number]>();

    for (const binding of facts.bindings) {
      if (
        !bound.has(binding.local) &&
        belongsTo({ specifier: binding.specifier, packages: target.packages })
      ) {
        bound.set(binding.local, binding);
      }
    }

    const reachedBy = new Map<string, { member: string | undefined; line: number }[]>();

    if (bound.size === 0) {
      return reachedBy;
    }

    for (const use of facts.uses) {
      const binding = bound.get(use.local);

      if (binding === undefined) {
        continue;
      }

      // `ns.Name` and `ns.Name.member` read through a namespace import; a named import is read by its local name.
      const reached = binding.isNamespace ? use.member : binding.imported;

      if (reached === undefined) {
        continue;
      }

      const entries = reachedBy.get(reached) ?? [];

      entries.push({ member: binding.isNamespace ? use.deeper : use.member, line: use.line });
      reachedBy.set(reached, entries);
    }

    return reachedBy;
  }

  private static factsOf(opts: { source: SourceFile }): IFileFacts {
    const { source } = opts;
    const facts: IFileFacts = { modules: [], stars: [], named: [], bindings: [], uses: [] };

    const lineOf = (node: Node): number => {
      return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    };

    const specifierOf = (node: Node | undefined): string | undefined => {
      return node !== undefined && isStringLiteralLikeNode(node) ? node.text : undefined;
    };

    const visit = (node: Node): void => {
      if (isImportDeclaration(node) || isExportDeclaration(node)) {
        const specifier = specifierOf(node.moduleSpecifier);

        if (specifier === undefined) {
          return;
        }

        facts.modules.push({ specifier, line: lineOf(node) });

        const clause = isImportDeclaration(node)
          ? node.importClause?.namedBindings
          : node.exportClause;

        // `export * from` and `export * as ns from` both pass the whole module on.
        if (
          isExportDeclaration(node) &&
          (node.exportClause === undefined || isNamespaceExport(node.exportClause))
        ) {
          facts.stars.push({ specifier, line: lineOf(node) });
        }

        if (isImportDeclaration(node) && node.importClause?.name !== undefined) {
          facts.bindings.push({
            local: node.importClause.name.text,
            imported: 'default',
            specifier,
            isNamespace: true,
          });
        }

        if (clause !== undefined && isNamespaceImport(clause)) {
          facts.bindings.push({
            local: clause.name.text,
            imported: '*',
            specifier,
            isNamespace: true,
          });
        }

        if (clause === undefined || !(isNamedImports(clause) || isNamedExports(clause))) {
          return;
        }

        for (const element of clause.elements) {
          const imported = (element.propertyName ?? element.name).text;

          facts.named.push({ specifier, imported, line: lineOf(element) });

          if (isImportSpecifier(element)) {
            facts.bindings.push({
              local: element.name.text,
              imported,
              specifier,
              isNamespace: false,
            });
          }
        }

        return;
      }

      if (isCallExpression(node) && node.expression.kind === SyntaxKind.ImportKeyword) {
        const specifier = specifierOf(node.arguments[0]);

        if (specifier !== undefined) {
          facts.modules.push({ specifier, line: lineOf(node) });
        }
      }

      if (isIdentifier(node)) {
        const access = isPropertyAccessExpression(node.parent) ? node.parent : undefined;

        // `a.Name` reads a member of `a`: the identifier `Name` is not a name of this file.
        if (access?.name !== node) {
          const outer =
            access !== undefined && isPropertyAccessExpression(access.parent)
              ? access.parent
              : undefined;

          facts.uses.push({
            local: node.text,
            member: access?.expression === node ? access.name.text : undefined,
            deeper:
              outer !== undefined && outer.expression === access ? outer.name.text : undefined,
            line: lineOf(node),
          });
        }
      }

      node.forEachChild(visit);
    };

    visit(source);

    return facts;
  }

  /** The lines of one file where `symbol` is reached through the target's packages, each once, with how. */
  private static linesOf(opts: {
    facts: IFileFacts;
    target: IScanTarget;
    symbol: string;
    reachedBy: Map<string, { member: string | undefined; line: number }[]>;
  }): { line: number; reach: TTouchReach }[] {
    const { facts, target, symbol } = opts;
    const lines = new Map<number, TTouchReach>();

    if (symbol.startsWith('@')) {
      const matchingModules = facts.modules.filter((entry) => {
        return entry.specifier === symbol;
      });

      for (const module of matchingModules) {
        lines.set(module.line, TouchReaches.MODULE);
      }

      return AppScan.sorted({ lines });
    }

    const [head, member] = symbol.split('.');

    const ours = (specifier: string): boolean => {
      return belongsTo({ specifier, packages: target.packages });
    };

    // The import (or re-export) of the bare name is itself a place the migration reaches.
    if (member === undefined) {
      const reexportStars = facts.stars.filter((candidate) => {
        return ours(candidate.specifier);
      });

      for (const star of reexportStars) {
        lines.set(star.line, TouchReaches.REEXPORT);
      }

      const namedImports = facts.named.filter((candidate) => {
        return candidate.imported === head && ours(candidate.specifier);
      });

      for (const entry of namedImports) {
        lines.set(entry.line, TouchReaches.NAME);
      }
    }

    const reaching = opts.reachedBy.get(head) ?? [];

    for (const entry of reaching) {
      if (member === undefined || entry.member === member) {
        lines.set(entry.line, TouchReaches.NAME);
      }
    }

    return AppScan.sorted({ lines });
  }

  private static sorted(opts: {
    lines: Map<number, TTouchReach>;
  }): { line: number; reach: TTouchReach }[] {
    return [...opts.lines.entries()]
      .map(([line, reach]) => {
        return { line, reach };
      })
      .sort((left, right) => {
        return left.line - right.line;
      });
  }
}
