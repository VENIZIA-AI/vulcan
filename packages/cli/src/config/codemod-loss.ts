import { posix } from 'node:path';
import { CodemodConstants } from './common/index.ts';
import type { IFileChange } from './common/index.ts';
import { ConfigFormat } from './format.ts';
import type { TSourceFile, TTypeScript } from './format.ts';

type TNode = Parameters<TTypeScript['isIdentifier']>[0];

type TStatement = TSourceFile['statements'][number];

/** One name a file imports, or the file's side-effect import (no name), with the module it names resolved from that file. */
interface IImported {
  name?: string;
  module: string;
  path: string;
  line: number;
}

/** One comment of a file, each of its lines trimmed. */
interface IComment {
  path: string;
  line: number;
  text: string;
}

interface IParsed {
  path: string;
  source: TSourceFile;
}

/** What a planned output of `config-groups` would lose of the files it replaces or deletes. */
export class CodemodLossReader {
  /** The codemod rewrites the imports of this package itself, so its output need not keep them. */
  private static readonly OWN_PACKAGE = '@venizia/vulcan';

  /**
   * Why `changes` must not be written, or `undefined`: a comment of the config or of a file the run replaces or deletes occurs
   * fewer times in the output, a written file uses a name the config imports or declares at the top level without importing or
   * declaring it, or an import of the config is in no written file.
   */
  static reasonOf(opts: {
    typescript: TTypeScript;
    read: (path: string) => string | undefined;
    changes: IFileChange[];
  }): string | undefined {
    const { typescript } = opts;

    const parse = (path: string, text: string): IParsed => {
      return {
        path,
        source: typescript.createSourceFile(
          path,
          text,
          typescript.ScriptTarget.Latest,
          true,
          typescript.ScriptKind.TS,
        ),
      };
    };

    const before = [
      ...new Set([
        CodemodConstants.CONFIG_PATH,
        ...opts.changes.map((change) => {
          return change.path;
        }),
      ]),
    ].flatMap((path) => {
      const text = opts.read(path);

      return text === undefined ? [] : [parse(path, text)];
    });
    const after = opts.changes.flatMap((change) => {
      return change.text === undefined ? [] : [parse(change.path, change.text)];
    });
    const config = before.filter((file) => {
      return file.path === CodemodConstants.CONFIG_PATH;
    });
    const imported = config.flatMap((file) => {
      return CodemodLossReader.importsOf({ typescript, file });
    });
    const wanted = new Map([
      ...config.flatMap((file) => {
        return CodemodLossReader.variablesOf({ typescript, file });
      }),
      ...imported.flatMap(({ name, path, line }): [string, string][] => {
        return name === undefined ? [] : [[name, `${path} line ${line}`]];
      }),
    ]);

    return (
      CodemodLossReader.lostComment({ typescript, before, after }) ??
      CodemodLossReader.undeclaredName({ typescript, wanted, after }) ??
      CodemodLossReader.lostImport({
        typescript,
        imported,
        after,
        replaced: new Set(
          opts.changes.map((change) => {
            return change.path;
          }),
        ),
      })
    );
  }

  private static lostComment(opts: {
    typescript: TTypeScript;
    before: IParsed[];
    after: IParsed[];
  }): string | undefined {
    const left = new Map<string, number>();

    for (const file of opts.after) {
      const fileComments = CodemodLossReader.commentsOf({ typescript: opts.typescript, file });

      for (const { text } of fileComments) {
        left.set(text, (left.get(text) ?? 0) + 1);
      }
    }

    const wanted = opts.before.flatMap((file) => {
      return CodemodLossReader.commentsOf({ typescript: opts.typescript, file });
    });
    const lost = wanted.find((comment) => {
      const count = left.get(comment.text) ?? 0;

      left.set(comment.text, count - 1);

      return count <= 0;
    });

    if (lost === undefined) {
      return undefined;
    }

    // Copies of one comment cannot be told apart in the output, so each place is named. The words are never printed.
    const places = wanted
      .filter((comment) => {
        return comment.text === lost.text;
      })
      .map((comment) => {
        return `${comment.path} line ${comment.line}`;
      });

    return `a comment would be lost (${places.join(', ')}): move it above a key by hand, then run the codemod again`;
  }

  /** The comments of a file, each line trimmed: the codemod moves a comment to another column, never changes its words. */
  private static commentsOf(opts: { typescript: TTypeScript; file: IParsed }): IComment[] {
    const { typescript } = opts;
    const { source, path } = opts.file;
    const ranges = new Map<number, number>();

    const visit = (node: TNode): void => {
      // The inside of a doc comment is its text, not code that can hold a comment.
      if (
        node.kind >= typescript.SyntaxKind.FirstJSDocNode &&
        node.kind <= typescript.SyntaxKind.LastJSDocNode
      ) {
        return;
      }

      const commentRanges = [
        ...(typescript.getLeadingCommentRanges(source.text, node.pos) ?? []),
        ...(typescript.getTrailingCommentRanges(source.text, node.end) ?? []),
      ];

      for (const range of commentRanges) {
        ranges.set(range.pos, range.end);
      }

      node.getChildren(source).forEach(visit);
    };

    visit(source);

    return [...ranges]
      .sort(([left], [right]) => {
        return left - right;
      })
      .map(([from, to]) => {
        return {
          path,
          line: source.getLineAndCharacterOfPosition(from).line + 1,
          text: source.text
            .slice(from, to)
            .split('\n')
            .map((line) => {
              return line.trim();
            })
            .join('\n'),
        };
      });
  }

  private static importsOf(opts: { typescript: TTypeScript; file: IParsed }): IImported[] {
    const { typescript } = opts;
    const { source, path } = opts.file;

    return source.statements.flatMap((statement: TStatement): IImported[] => {
      if (
        !typescript.isImportDeclaration(statement) ||
        !typescript.isStringLiteral(statement.moduleSpecifier)
      ) {
        return [];
      }

      const specifier = statement.moduleSpecifier.text;
      const clause = statement.importClause;

      const module = specifier.startsWith('.')
        ? posix.join(posix.dirname(path), specifier)
        : specifier;
      const line = source.getLineAndCharacterOfPosition(statement.getStart(source)).line + 1;
      const named = clause?.namedBindings;
      const names = [
        ...(clause?.name === undefined ? [] : [clause.name.text]),
        ...(named === undefined
          ? []
          : typescript.isNamedImports(named)
            ? named.elements.map((element) => {
                return element.name.text;
              })
            : [named.name.text]),
      ];

      return clause === undefined
        ? [{ module, path, line }]
        : names.map((name) => {
            return { name, module, path, line };
          });
    });
  }

  /** The names a file's top-level variables declare, each with the place of its statement. */
  private static variablesOf(opts: { typescript: TTypeScript; file: IParsed }): [string, string][] {
    const { typescript } = opts;
    const { source } = opts.file;

    return source.statements.flatMap((statement: TStatement): [string, string][] => {
      if (!typescript.isVariableStatement(statement)) {
        return [];
      }

      const place = ConfigFormat.placeOf({ source, node: statement });

      return statement.declarationList.declarations.flatMap((declaration): [string, string][] => {
        return typescript.isIdentifier(declaration.name) ? [[declaration.name.text, place]] : [];
      });
    });
  }

  private static undeclaredName(opts: {
    typescript: TTypeScript;
    /** Each name the config imports or declares, with the place that does. */
    wanted: Map<string, string>;
    after: IParsed[];
  }): string | undefined {
    const { typescript, wanted } = opts;

    for (const file of opts.after) {
      const declared = new Set(
        CodemodLossReader.importsOf({ typescript, file }).flatMap((entry) => {
          return entry.name ?? [];
        }),
      );
      const used: string[] = [];

      const visit = (node: TNode): void => {
        if (typescript.isImportDeclaration(node) || typescript.isExportDeclaration(node)) {
          return;
        }

        if (typescript.isVariableDeclaration(node) && typescript.isIdentifier(node.name)) {
          declared.add(node.name.text);
        }

        if (typescript.isIdentifier(node) && CodemodLossReader.isReference({ typescript, node })) {
          used.push(node.text);
        }

        typescript.forEachChild(node, visit);
      };

      visit(file.source);

      const missing = used.find((name) => {
        return wanted.has(name) && !declared.has(name);
      });

      if (missing !== undefined) {
        return `${file.path} would use a name of ${wanted.get(missing)} without importing it: put its value in the config by hand, then run the codemod again`;
      }
    }

    return undefined;
  }

  /** Whether an identifier reads a binding: not the name of a key, of a member or of a property type. */
  private static isReference(opts: { typescript: TTypeScript; node: TNode }): boolean {
    const { typescript, node } = opts;
    const parent = node.parent;

    if (typescript.isPropertyAccessExpression(parent)) {
      return parent.name !== node;
    }

    if (typescript.isQualifiedName(parent)) {
      return parent.right !== node;
    }

    if (
      typescript.isPropertyAssignment(parent) ||
      typescript.isPropertySignature(parent) ||
      typescript.isMethodDeclaration(parent)
    ) {
      return parent.name !== node;
    }

    return true;
  }

  private static lostImport(opts: {
    typescript: TTypeScript;
    imported: IImported[];
    after: IParsed[];
    replaced: Set<string>;
  }): string | undefined {
    const kept = opts.after.flatMap((file) => {
      return CodemodLossReader.importsOf({ typescript: opts.typescript, file });
    });
    const lost = opts.imported.find((entry) => {
      return (
        entry.module !== CodemodLossReader.OWN_PACKAGE &&
        // A module of an old split that this run replaces or deletes has its value in the output.
        !(
          entry.module.startsWith(`${CodemodConstants.MODULES_DIRECTORY}/`) &&
          opts.replaced.has(entry.module)
        ) &&
        !kept.some((other) => {
          return other.module === entry.module && other.name === entry.name;
        })
      );
    });

    return lost === undefined
      ? undefined
      : `the import at ${lost.path} line ${lost.line} would be lost: remove it or move it by hand, then run the codemod again`;
  }
}
