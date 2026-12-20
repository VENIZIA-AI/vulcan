import { posix } from 'node:path';
import {
  getLeadingCommentRanges,
  getTrailingCommentRanges,
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isMethodDeclaration,
  isNamedImports,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isQualifiedName,
  isStringLiteral,
  isVariableDeclaration,
  isVariableStatement,
  SyntaxKind,
} from 'typescript/ast';
import type { Node, SourceFile, Statement } from 'typescript/ast';
import { CodemodConstants } from './common/index.ts';
import type { IFileChange } from './common/index.ts';
import { ConfigFormat } from './format.ts';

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

/** A file while its tree is open. */
interface IParsed {
  path: string;
  source: SourceFile;
}

/** What is read from one file, taken while its tree is open so that no tree outlives it. */
interface IFacts {
  path: string;
  comments: IComment[];
  imports: IImported[];
  variables: [string, string][];
  /** The names the file declares: its imports and every variable declaration. */
  declared: Set<string>;
  /** The identifiers that read a binding, outside imports and exports. */
  used: string[];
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
  static async reasonOf(opts: {
    read: (path: string) => string | undefined;
    changes: IFileChange[];
  }): Promise<string | undefined> {
    const beforeFiles = [
      ...new Set([
        CodemodConstants.CONFIG_PATH,
        ...opts.changes.map((change) => {
          return change.path;
        }),
      ]),
    ].flatMap((path) => {
      const text = opts.read(path);

      return text === undefined ? [] : [{ path, text }];
    });
    const afterFiles = opts.changes.flatMap((change) => {
      return change.text === undefined ? [] : [{ path: change.path, text: change.text }];
    });
    const [before, after] = await Promise.all([
      Promise.all(beforeFiles.map(CodemodLossReader.factsOf)),
      Promise.all(afterFiles.map(CodemodLossReader.factsOf)),
    ]);

    const config = before.filter((file) => {
      return file.path === CodemodConstants.CONFIG_PATH;
    });
    const imported = config.flatMap((file) => {
      return file.imports;
    });
    const wanted = new Map([
      ...config.flatMap((file) => {
        return file.variables;
      }),
      ...imported.flatMap(({ name, path, line }): [string, string][] => {
        return name === undefined ? [] : [[name, `${path} line ${line}`]];
      }),
    ]);

    return (
      CodemodLossReader.lostComment({ before, after }) ??
      CodemodLossReader.undeclaredName({ wanted, after }) ??
      CodemodLossReader.lostImport({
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

  private static factsOf(opts: { path: string; text: string }): Promise<IFacts> {
    return ConfigFormat.parse({
      path: opts.path,
      text: opts.text,
      use: (source) => {
        const file = { path: opts.path, source };

        return {
          path: opts.path,
          comments: CodemodLossReader.commentsOf({ file }),
          imports: CodemodLossReader.importsOf({ file }),
          variables: CodemodLossReader.variablesOf({ file }),
          ...CodemodLossReader.namesOf({ file }),
        };
      },
    });
  }

  private static lostComment(opts: { before: IFacts[]; after: IFacts[] }): string | undefined {
    const left = new Map<string, number>();

    for (const file of opts.after) {
      for (const { text } of file.comments) {
        left.set(text, (left.get(text) ?? 0) + 1);
      }
    }

    const wanted = opts.before.flatMap((file) => {
      return file.comments;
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
  private static commentsOf(opts: { file: IParsed }): IComment[] {
    const { source, path } = opts.file;
    const ranges = new Map<number, number>();

    const visit = (node: Node): void => {
      // The inside of a doc comment is its text, not code that can hold a comment.
      if (node.kind >= SyntaxKind.FirstJSDocNode && node.kind <= SyntaxKind.LastJSDocNode) {
        return;
      }

      const commentRanges = [
        ...(getLeadingCommentRanges(source.text, node.pos) ?? []),
        ...(getTrailingCommentRanges(source.text, node.end) ?? []),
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

  private static importsOf(opts: { file: IParsed }): IImported[] {
    const { source, path } = opts.file;

    return source.statements.flatMap((statement: Statement): IImported[] => {
      if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) {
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
          : isNamedImports(named)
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
  private static variablesOf(opts: { file: IParsed }): [string, string][] {
    const { source } = opts.file;

    return source.statements.flatMap((statement: Statement): [string, string][] => {
      if (!isVariableStatement(statement)) {
        return [];
      }

      const place = ConfigFormat.placeOf({ source, node: statement });

      return statement.declarationList.declarations.flatMap((declaration): [string, string][] => {
        return isIdentifier(declaration.name) ? [[declaration.name.text, place]] : [];
      });
    });
  }

  /** The names a file declares and the ones it reads, in one walk of its tree. */
  private static namesOf(opts: { file: IParsed }): { declared: Set<string>; used: string[] } {
    const declared = new Set(
      CodemodLossReader.importsOf(opts).flatMap((entry) => {
        return entry.name ?? [];
      }),
    );
    const used: string[] = [];

    const visit = (node: Node): void => {
      if (isImportDeclaration(node) || isExportDeclaration(node)) {
        return;
      }

      if (isVariableDeclaration(node) && isIdentifier(node.name)) {
        declared.add(node.name.text);
      }

      if (isIdentifier(node) && CodemodLossReader.isReference({ node })) {
        used.push(node.text);
      }

      node.forEachChild(visit);
    };

    visit(opts.file.source);

    return { declared, used };
  }

  private static undeclaredName(opts: {
    /** Each name the config imports or declares, with the place that does. */
    wanted: Map<string, string>;
    after: IFacts[];
  }): string | undefined {
    const { wanted } = opts;

    for (const file of opts.after) {
      const missing = file.used.find((name) => {
        return wanted.has(name) && !file.declared.has(name);
      });

      if (missing !== undefined) {
        return `${file.path} would use a name of ${wanted.get(missing)} without importing it: put its value in the config by hand, then run the codemod again`;
      }
    }

    return undefined;
  }

  /** Whether an identifier reads a binding: not the name of a key, of a member or of a property type. */
  private static isReference(opts: { node: Node }): boolean {
    const { node } = opts;
    const parent = node.parent;

    if (isPropertyAccessExpression(parent)) {
      return parent.name !== node;
    }

    if (isQualifiedName(parent)) {
      return parent.right !== node;
    }

    if (
      isPropertyAssignment(parent) ||
      isPropertySignatureDeclaration(parent) ||
      isMethodDeclaration(parent)
    ) {
      return parent.name !== node;
    }

    return true;
  }

  private static lostImport(opts: {
    imported: IImported[];
    after: IFacts[];
    replaced: Set<string>;
  }): string | undefined {
    const kept = opts.after.flatMap((file) => {
      return file.imports;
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
