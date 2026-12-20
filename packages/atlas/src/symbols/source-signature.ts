import {
  isClassDeclaration,
  isEnumDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isModuleDeclaration,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isSourceFile,
  isTypeAliasDeclaration,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';
import type {
  Declaration,
  FunctionDeclaration,
  HeritageClause,
  Node,
  NodeArray,
  SourceFile,
  TypeParameterDeclaration,
} from 'typescript/ast';

/**
 * The signature of an export declared in a TypeScript source file. A declaration file holds no values, a source
 * file does (function bodies, initializers, default arguments, the expression of `export default`), so this builds
 * the text from the parts that are types or names and never quotes a statement: a value cannot reach a record.
 */
export class SourceSignature {
  static of(opts: { declaration: Declaration; name: string }): string {
    const { declaration, name } = opts;
    const file = declaration.getSourceFile();

    const text = (node?: Node): string => {
      return node === undefined ? '' : node.getText(file);
    };

    const typeParameters = (nodes?: NodeArray<TypeParameterDeclaration>) => {
      return nodes === undefined || nodes.length === 0 ? '' : `<${nodes.map(text).join(', ')}>`;
    };

    if (isFunctionDeclaration(declaration)) {
      const returns = declaration.type === undefined ? '' : `: ${text(declaration.type)}`;

      return `function ${name}${typeParameters(declaration.typeParameters)}(${SourceSignature.parametersOf({ declaration })})${returns}`;
    }

    if (isClassDeclaration(declaration) || isInterfaceDeclaration(declaration)) {
      const keyword = isClassDeclaration(declaration) ? 'class' : 'interface';
      const heritage = (declaration.heritageClauses ?? [])
        .map((clause) => {
          return SourceSignature.heritageOf({ clause, file });
        })
        .join(' ');
      const head = `${keyword} ${name}${typeParameters(declaration.typeParameters)}`;

      return heritage === '' ? head : `${head} ${heritage}`;
    }

    if (isTypeAliasDeclaration(declaration)) {
      return `type ${name}${typeParameters(declaration.typeParameters)} = ${text(declaration.type)}`;
    }

    if (isEnumDeclaration(declaration)) {
      return `enum ${name}`;
    }

    if (isModuleDeclaration(declaration) || isSourceFile(declaration)) {
      return `namespace ${name}`;
    }

    if (isVariableDeclaration(declaration)) {
      const type = declaration.type === undefined ? '' : `: ${text(declaration.type)}`;

      return `const ${name}${type}`;
    }

    // A binding element, `export default <expression>`, a specifier: the name is all that is safe to say.
    return `export ${name}`;
  }

  /** Names and types of the parameters, with no default value and no destructuring pattern spelled out. */
  private static parametersOf(opts: { declaration: FunctionDeclaration }): string {
    const file = opts.declaration.getSourceFile();

    return opts.declaration.parameters
      .map((parameter) => {
        const rest = parameter.dotDotDotToken === undefined ? '' : '...';
        const label = isIdentifier(parameter.name)
          ? parameter.name.text
          : isObjectBindingPattern(parameter.name)
            ? '{ ... }'
            : '[ ... ]';
        const optional =
          parameter.questionToken !== undefined || parameter.initializer !== undefined ? '?' : '';
        const type = parameter.type === undefined ? '' : `: ${parameter.type.getText(file)}`;

        return `${rest}${label}${optional}${type}`;
      })
      .join(', ');
  }

  /** `extends A<T>` or `implements B`; an expression that is not a plain name (a call, say) is `...`. */
  private static heritageOf(opts: { clause: HeritageClause; file: SourceFile }): string {
    const keyword = opts.clause.token === SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
    const types = opts.clause.types.map((item) => {
      // A type reference (`extends A<T>` in a type position) is already a name with its arguments.
      if (!isExpressionWithTypeArguments(item)) {
        return item.getText(opts.file);
      }

      const isName = isIdentifier(item.expression) || isPropertyAccessExpression(item.expression);
      const expression = isName ? item.expression.getText(opts.file) : '...';
      const args =
        item.typeArguments === undefined
          ? ''
          : `<${item.typeArguments
              .map((argument) => {
                return argument.getText(opts.file);
              })
              .join(', ')}>`;

      return `${expression}${args}`;
    });

    return `${keyword} ${types.join(', ')}`;
  }
}
