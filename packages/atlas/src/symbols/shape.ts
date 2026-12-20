import { SyntaxKind } from 'typescript/ast';
import type { Declaration, Node, SourceFile } from 'typescript/ast';

const SHAPE_LENGTH = 12;

export class SymbolShape {
  /** A digest is read many times, and a namespace lists declarations other records already digested. */
  private static readonly digests = new WeakMap<Declaration, string>();

  /**
   * The whole declaration as its tokens, joined by one space - so layout and comments never move it - reduced to a
   * digest. A class or interface counts its members; a function, every parameter.
   */
  static of(opts: { declaration: Declaration }): string {
    const known = SymbolShape.digests.get(opts.declaration);

    if (known !== undefined) {
      return known;
    }

    const tokens: string[] = [];

    SymbolShape.collect({
      node: opts.declaration,
      file: opts.declaration.getSourceFile(),
      tokens,
    });

    const digest = SymbolShape.digestOf({ text: tokens.join(' ') });

    SymbolShape.digests.set(opts.declaration, digest);

    return digest;
  }

  static digestOf(opts: { text: string }): string {
    return new Bun.CryptoHasher('sha256').update(opts.text).digest('hex').slice(0, SHAPE_LENGTH);
  }

  /** The leaves of the tree, in order: the tokens, with every comment block left out. */
  private static collect(opts: { node: Node; file: SourceFile; tokens: string[] }): void {
    const { node, file, tokens } = opts;

    if (node.kind >= SyntaxKind.FirstJSDocNode && node.kind <= SyntaxKind.LastJSDocNode) {
      return;
    }

    const children = node.getChildren(file);

    if (children.length === 0) {
      tokens.push(node.getText(file));

      return;
    }

    for (const child of children) {
      SymbolShape.collect({ node: child, file, tokens });
    }
  }
}
