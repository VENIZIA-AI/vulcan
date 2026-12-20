import type { DeclarationProgram, IDeclarationTarget } from '#src/common/declaration-program';
import {
  getCombinedModifierFlags,
  getLeadingCommentRanges,
  getNameOfDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isMethodSignatureDeclaration,
  isModuleBlock,
  isParameterDeclaration,
  isPropertyDeclaration,
  isPropertySignatureDeclaration,
  isSourceFile,
  isTypeParameterDeclaration,
  isVariableDeclaration,
  isVariableStatement,
  ModifierFlags,
} from 'typescript/ast';
import type { Declaration, Identifier, Node } from 'typescript/ast';

/** What a symbol record keeps of its declaration. */
export interface IDeclarationText {
  /** The declaration as the `.d.ts` has it - its TSDoc, its members, the unexported declarations it uses - capped. */
  declaration: string;
  /** The TSDoc of the export alone, comment markers removed; empty when it has none. */
  doc: string;
  /** Names of exported symbols the declaration refers to, in order of appearance. */
  uses: string[];
}

/** A `lib.*.d.ts` of the compiler: `Promise`, `Record` and the like never document the export that uses them. */
const LIB_FILE = /[\\/]lib\.[^\\/]*\.d\.ts$/;

/** A declaration apart from the unexported ones it uses, each with the statement it was read from. */
export interface IDeclarationParts {
  body: string;
  comment: string;
  readonly locals: readonly { statement: Node; text: string }[];
  readonly uses: readonly string[];
}

/**
 * The text of one declaration read from a built `.d.ts`: the same text for the `symbol` tool and for
 * the generated API pages, so a reader of either sees what the package ships.
 */
export class DeclarationText {
  /** A class of hundreds of members is cut here, at a line, and says so. */
  static readonly RECORD_MAX_CHARS = 40_000;
  static readonly CUT_MARK = '// ... cut';
  /** A namespace lists declarations the other records of a run already read; what is read depends on the program. */
  private static readonly parts = new WeakMap<
    DeclarationProgram,
    WeakMap<Declaration, Promise<IDeclarationParts>>
  >();

  static async of(opts: {
    declaration: Declaration;
    program: DeclarationProgram;
  }): Promise<IDeclarationText> {
    // A module re-exported as a namespace is the whole file: nothing of it is this export's declaration.
    if (isSourceFile(opts.declaration)) {
      return { declaration: '', doc: '', uses: [] };
    }

    const own = await DeclarationText.partsOf(opts);
    const text = [
      DeclarationText.commented({ comment: own.comment, body: own.body }),
      ...own.locals.map((local) => {
        return local.text;
      }),
    ].join('\n\n');

    return {
      declaration: DeclarationText.cut({ text, max: DeclarationText.RECORD_MAX_CHARS }),
      doc: DeclarationText.cleanDoc({ comment: own.comment }),
      uses: [...own.uses],
    };
  }

  /** Read once per program: the same object each time, which a caller never changes. */
  static partsOf(opts: {
    declaration: Declaration;
    program: DeclarationProgram;
  }): Promise<IDeclarationParts> {
    const read =
      DeclarationText.parts.get(opts.program) ??
      new WeakMap<Declaration, Promise<IDeclarationParts>>();
    const parts = read.get(opts.declaration) ?? DeclarationText.readParts(opts);

    DeclarationText.parts.set(opts.program, read.set(opts.declaration, parts));

    return parts;
  }

  private static async readParts(opts: {
    declaration: Declaration;
    program: DeclarationProgram;
  }): Promise<IDeclarationParts> {
    const statement = DeclarationText.statementOf({ declaration: opts.declaration });
    const own = DeclarationText.textOf({ statement, declaration: opts.declaration });
    const locals: Node[] = [];
    const uses: string[] = [];
    const ownName = getNameOfDeclaration(opts.declaration)?.getText();

    await DeclarationText.collect({
      node: statement,
      statement,
      program: opts.program,
      locals,
      uses,
      seen: new Set<Node>([statement]),
    });

    return {
      ...own,
      locals: locals.map((local) => {
        return {
          statement: local,
          text: DeclarationText.commented(
            DeclarationText.textOf({ statement: local, declaration: local }),
          ),
        };
      }),
      uses: [...new Set(uses)].filter((name) => {
        return name !== ownName;
      }),
    };
  }

  /** A body under its TSDoc block, when it has one. */
  static commented(opts: { comment: string; body: string }): string {
    return opts.comment === '' ? opts.body : `${opts.comment}\n${opts.body}`;
  }

  /** The TSDoc block above the statement of a declaration, as written; empty when there is none. */
  static commentOf(opts: { declaration: Declaration }): string {
    const statement = DeclarationText.statementOf(opts);

    return DeclarationText.textOf({ statement, declaration: opts.declaration }).comment;
  }

  /** The TSDoc of an export alone, for a declaration in a source file, where the statement text would hold bodies. */
  static docOf(opts: { declaration: Declaration }): string {
    return DeclarationText.cleanDoc({ comment: DeclarationText.commentOf(opts) });
  }

  /** The text without its leading TSDoc block, for a reader that shows the prose apart from the code. */
  static withoutDoc(opts: { declaration: string }): string {
    const text = opts.declaration.trimStart();

    if (!text.startsWith('/**')) {
      return opts.declaration;
    }

    const end = text.indexOf('*/');

    return end === -1 ? opts.declaration : text.slice(end + 2).replace(/^\s*\n/, '');
  }

  /** `text` cut at a line break so that it and its mark fit in `max` characters; whole when it fits. */
  static cut(opts: { text: string; max: number }): string {
    if (opts.text.length <= opts.max) {
      return opts.text;
    }

    const head = opts.text.slice(0, Math.max(0, opts.max - DeclarationText.CUT_MARK.length - 1));
    const at = head.lastIndexOf('\n');

    return `${at === -1 ? head : head.slice(0, at)}\n${DeclarationText.CUT_MARK}`;
  }

  /** The statement a declaration is written in: a variable's declaration is one of several in its statement. */
  private static statementOf(opts: { declaration: Declaration }): Node {
    let node: Node = opts.declaration;

    while (node.parent !== undefined && !isSourceFile(node.parent) && !isModuleBlock(node.parent)) {
      node = node.parent;
    }

    return node;
  }

  /** A statement with its TSDoc block; a variable statement of several names keeps only the one asked for. */
  private static textOf(opts: { statement: Node; declaration: Node }): {
    body: string;
    comment: string;
  } {
    const { statement } = opts;
    const sourceFile = statement.getSourceFile();
    const ranges = getLeadingCommentRanges(sourceFile.text, statement.getFullStart()) ?? [];
    const last = ranges.at(-1);
    const comment =
      last !== undefined && sourceFile.text.startsWith('/**', last.pos)
        ? sourceFile.text.slice(last.pos, last.end)
        : '';
    const isShared =
      isVariableStatement(statement) &&
      statement.declarationList.declarations.length > 1 &&
      isVariableDeclaration(opts.declaration);
    const body = isShared
      ? `export declare const ${opts.declaration.getText(sourceFile)};`
      : statement.getText(sourceFile);

    return { body, comment };
  }

  /**
   * Walks a declaration for the names it refers to. A name declared in the same file without `export` is
   * an internal type of the package: its declaration is kept with the export. A name declared elsewhere is
   * listed by name, for a reader that can look it up. The identifiers are collected first and asked of the
   * compiler together; they are then taken in source order, which is the order of `uses` and `locals`.
   */
  private static async collect(opts: {
    node: Node;
    statement: Node;
    program: DeclarationProgram;
    locals: Node[];
    uses: string[];
    seen: Set<Node>;
  }): Promise<void> {
    const identifiers: Identifier[] = [];

    const visit = (node: Node): void => {
      if (isIdentifier(node) && DeclarationText.isReference({ node })) {
        identifiers.push(node);
      }

      node.forEachChild(visit);
    };

    visit(opts.node);

    const found = await opts.program.checker.getSymbolAtLocation(identifiers);
    const targets = await Promise.all(
      found.map(async (symbol) => {
        if (symbol === undefined) {
          return undefined;
        }

        return opts.program.targetOf({ symbol });
      }),
    );

    for (const target of targets) {
      if (target !== undefined) {
        await DeclarationText.take({ ...opts, target });
      }
    }
  }

  private static async take(opts: {
    target: IDeclarationTarget;
    statement: Node;
    program: DeclarationProgram;
    locals: Node[];
    uses: string[];
    seen: Set<Node>;
  }): Promise<void> {
    const { symbol: resolved, declaration: target } = opts.target;

    // A module (`export * as ns`) is not a declaration to quote, and a type parameter belongs to the statement.
    if (target === undefined || isSourceFile(target) || isTypeParameterDeclaration(target)) {
      return;
    }

    const targetFile = target.getSourceFile();

    if (LIB_FILE.test(targetFile.fileName)) {
      return;
    }

    const targetStatement = DeclarationText.statementOf({ declaration: target });

    // Inside the statement itself (a member, a parameter): nothing to add.
    if (
      targetFile === opts.statement.getSourceFile() &&
      targetStatement.pos >= opts.statement.pos &&
      targetStatement.end <= opts.statement.end
    ) {
      return;
    }

    const isTopLevel = isSourceFile(targetStatement.parent);
    const isExported = (getCombinedModifierFlags(target) & ModifierFlags.Export) !== 0;

    if (targetFile === opts.statement.getSourceFile() && isTopLevel && !isExported) {
      if (!opts.seen.has(targetStatement)) {
        opts.seen.add(targetStatement);
        opts.locals.push(targetStatement);
        await DeclarationText.collect({ ...opts, node: targetStatement });
      }

      return;
    }

    opts.uses.push(resolved.name);
  }

  /** An identifier that names something, not one that is itself the name being declared or a member key. */
  private static isReference(opts: { node: Identifier }): boolean {
    const { parent } = opts.node;

    if (parent === undefined) {
      return false;
    }

    if (isPropertySignatureDeclaration(parent) || isPropertyDeclaration(parent)) {
      return parent.name !== opts.node;
    }

    if (isMethodSignatureDeclaration(parent) || isMethodDeclaration(parent)) {
      return parent.name !== opts.node;
    }

    if (isParameterDeclaration(parent)) {
      return parent.name !== opts.node;
    }

    return true;
  }

  /** The TSDoc block without `/**`, `*\/` and the leading ` * ` of each line. */
  private static cleanDoc(opts: { comment: string }): string {
    return opts.comment
      .replace(/^\/\*\*+/, '')
      .replace(/\*+\/$/, '')
      .split('\n')
      .map((line) => {
        return line.replace(/^\s*\*\s?/, '').trimEnd();
      })
      .join('\n')
      .trim();
  }
}
