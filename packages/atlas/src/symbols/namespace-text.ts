import type { DeclarationProgram } from '#src/common/declaration-program';
import {
  getNameOfDeclaration,
  isExportSpecifier,
  isNamespaceExport,
  isSourceFile,
  isVariableDeclaration,
} from 'typescript/ast';
import type { Declaration, Node } from 'typescript/ast';
import type { Symbol as TsSymbol } from 'typescript/async';
import type { ISymbolRecord } from './common/index.ts';
import { DeclarationText } from './declaration-text.ts';
import type { IDeclarationParts } from './declaration-text.ts';
import { SymbolShape } from './shape.ts';
import { SourceSignature } from './source-signature.ts';
import { ThirdParty } from './third-party.ts';

interface IWalk {
  program: DeclarationProgram;
  repoRoot: string;
  /** Each module already listed (by symbol id), with the dotted path it is listed under: a cycle ends here. */
  listed: Map<number, string>;
  members: Set<string>;
  uses: Set<string>;
  /** The exported name and the shape of every member, in order: what the digest of the namespace is made of. */
  shapes: string[];
}

const INDENT = '    ';

const MODIFIERS = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?/;

/**
 * The text of a module re-exported as a namespace (`export * as X from`, `import * as X` then `export { X }`),
 * read from declaration files: each export of the module with its declaration and TSDoc, as the members of a class are.
 */
export class NamespaceText {
  /** How many namespaces deep members are listed. */
  static readonly MAX_DEPTH = 8;

  /** What a record of a module re-exported as a namespace adds; nothing for any other export. */
  static async fieldsOf(opts: {
    symbol: TsSymbol;
    /** What the export stands for, its aliases followed. */
    resolved: TsSymbol;
    program: DeclarationProgram;
    repoRoot: string;
  }): Promise<Partial<ISymbolRecord>> {
    const [target, ownDeclarations] = await Promise.all([
      opts.program.targetOf({ symbol: opts.resolved }),
      opts.program.declarationsOf({ symbol: opts.symbol }),
    ]);
    const { declaration } = target;
    const [own] = ownDeclarations;

    if (
      declaration === undefined ||
      own === undefined ||
      !isSourceFile(declaration) ||
      !declaration.isDeclarationFile
    ) {
      return {};
    }

    const name = opts.symbol.name;
    const walk: IWalk = {
      program: opts.program,
      repoRoot: opts.repoRoot,
      listed: new Map([[opts.resolved.id, name]]),
      members: new Set(),
      uses: new Set(),
      shapes: [],
    };
    const lines = await NamespaceText.blockOf({
      walk,
      module: opts.resolved,
      path: [name],
      outer: new Set(),
    });
    const text = DeclarationText.commented({
      comment: DeclarationText.commentOf({ declaration: own }),
      body: [`export declare namespace ${name} {`, ...lines, '}'].join('\n'),
    });

    return {
      declaration: DeclarationText.cut({ text, max: DeclarationText.RECORD_MAX_CHARS }),
      uses: [...walk.uses].filter((used) => {
        return !walk.members.has(used);
      }),
      isModuleNamespace: true,
      shape: SymbolShape.digestOf({ text: walk.shapes.join('\n') }),
    };
  }

  /** The lines inside the braces of a namespace: its members by name, then the unexported declarations they use. */
  private static async blockOf(opts: {
    walk: IWalk;
    module: TsSymbol;
    path: string[];
    /** What the namespaces around this one already show. */
    outer: ReadonlySet<Node>;
  }): Promise<string[]> {
    const listed = await opts.walk.program.checker.getExportsOfModule(opts.module);
    const exported = [...listed].sort((left, right) => {
      return left.name < right.name ? -1 : 1;
    });
    const shown = new Set(opts.outer);
    const declarations: Declaration[] = [];

    // Said before any member is read, so a local that is also a member is not repeated.
    for (const symbol of exported) {
      const { declarations: own } = await NamespaceText.resolvedOf({ ...opts, symbol });

      for (const declaration of own) {
        shown.add(isVariableDeclaration(declaration) ? declaration.parent.parent : declaration);
      }

      declarations.push(...own);
      opts.walk.members.add(symbol.name);
    }

    // Taken before any nested namespace is listed, so a local is shown at the highest level that uses it.
    const locals: string[] = [];

    for (const declaration of declarations) {
      const parts = await NamespaceText.partsOf({ ...opts, declaration });

      for (const local of parts?.locals ?? []) {
        if (!shown.has(local.statement)) {
          shown.add(local.statement);
          locals.push(NamespaceText.indented({ text: local.text.replace(MODIFIERS, '') }));
        }
      }
    }

    const lines: string[] = [];

    for (const symbol of exported) {
      const member = await NamespaceText.memberOf({
        walk: opts.walk,
        path: opts.path,
        symbol,
        shown,
      });

      lines.push(...member);
    }

    return [...lines, ...locals];
  }

  /** The parts of a declaration quoted as text: one of this package, written in a declaration file. */
  private static async partsOf(opts: {
    walk: IWalk;
    declaration: Declaration;
  }): Promise<IDeclarationParts | undefined> {
    const { declaration, walk } = opts;
    const file = declaration.getSourceFile();

    if (
      !file.isDeclarationFile ||
      isSourceFile(declaration) ||
      ThirdParty.isThirdParty({ repoRoot: walk.repoRoot, path: file.fileName })
    ) {
      return undefined;
    }

    return DeclarationText.partsOf({ declaration, program: walk.program });
  }

  private static async memberOf(opts: {
    walk: IWalk;
    symbol: TsSymbol;
    path: string[];
    shown: ReadonlySet<Node>;
  }): Promise<string[]> {
    const { walk, symbol } = opts;
    const name = symbol.name;
    const { symbol: resolved, declarations } = await NamespaceText.resolvedOf(opts);

    const note = (text: string): string[] => {
      return [`${INDENT}// \`${name}\`: ${text}`];
    };

    if (declarations.length === 0) {
      walk.shapes.push(name);

      return note('no declaration was found');
    }

    const [own] = await walk.program.declarationsOf({ symbol });
    const exportComment =
      own !== undefined && (isNamespaceExport(own) || isExportSpecifier(own))
        ? DeclarationText.commentOf({ declaration: own })
        : '';
    const lines: string[] = [];

    // In order: the shapes and the nested listing both depend on what was read before.
    const indexed = [...declarations.entries()];

    for (const [at, declaration] of indexed) {
      const file = declaration.getSourceFile();

      if (ThirdParty.isThirdParty({ repoRoot: walk.repoRoot, path: file.fileName })) {
        walk.shapes.push(name);
        lines.push(...(at === 0 ? note('re-exported from a third-party package') : []));

        continue;
      }

      if (isSourceFile(declaration) && file.isDeclarationFile) {
        const nested = await NamespaceText.nestedOf({
          ...opts,
          module: resolved,
          comment: exportComment,
          outer: opts.shown,
        });

        lines.push(...nested);

        continue;
      }

      walk.shapes.push(`${name}:${SymbolShape.of({ declaration })}`);

      const parts = await NamespaceText.partsOf({ walk, declaration });

      // A source file holds values: only what its signature says is quoted.
      if (parts === undefined) {
        lines.push(`${INDENT}${SourceSignature.of({ declaration, name })};`);

        continue;
      }

      const declared = getNameOfDeclaration(declaration)?.getText();
      const comment = parts.comment === '' && at === 0 ? exportComment : parts.comment;
      const body = parts.body.replace(MODIFIERS, '');

      for (const used of parts.uses) {
        walk.uses.add(used);
      }

      lines.push(
        ...(declared === name ? [] : [`${INDENT}// exported as \`${name}\``]),
        NamespaceText.indented({ text: DeclarationText.commented({ comment, body }) }),
      );
    }

    return lines;
  }

  private static async nestedOf(opts: {
    walk: IWalk;
    module: TsSymbol;
    symbol: TsSymbol;
    path: string[];
    comment: string;
    outer: ReadonlySet<Node>;
  }): Promise<string[]> {
    const { walk, module } = opts;
    const name = opts.symbol.name;
    const path = [...opts.path, name];
    const listedAs = walk.listed.get(module.id);

    if (listedAs !== undefined) {
      walk.shapes.push(`${name}=${listedAs.split('.').slice(1).join('.')}`);

      return [`${INDENT}// \`${name}\`: the same members as \`${listedAs}\``];
    }

    if (path.length > NamespaceText.MAX_DEPTH) {
      walk.shapes.push(name);

      return [
        `${INDENT}// \`${name}\`: not listed: deeper than ${NamespaceText.MAX_DEPTH} namespaces`,
      ];
    }

    walk.listed.set(module.id, path.join('.'));
    walk.shapes.push(`${name}{`);

    const lines = await NamespaceText.blockOf({ walk, module, path, outer: opts.outer });

    walk.shapes.push('}');

    const body = [`namespace ${name} {`, ...lines, '}'].join('\n');

    return [
      NamespaceText.indented({
        text: DeclarationText.commented({ comment: opts.comment, body }),
      }),
    ];
  }

  private static resolvedOf(opts: { walk: IWalk; symbol: TsSymbol }) {
    return opts.walk.program.targetOf({ symbol: opts.symbol });
  }

  private static indented(opts: { text: string }): string {
    return opts.text
      .split('\n')
      .map((line) => {
        return line === '' ? line : `${INDENT}${line}`;
      })
      .join('\n');
  }
}
