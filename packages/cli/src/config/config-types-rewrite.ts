import {
  isClassDeclaration,
  isEnumDeclaration,
  isExportDeclaration,
  isExpressionWithTypeArguments,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportTypeNode,
  isIndexedAccessTypeNode,
  isInterfaceDeclaration,
  isLiteralTypeNode,
  isModuleDeclaration,
  isNamedExports,
  isNamedImports,
  isNamespaceImport,
  isPropertyAccessExpression,
  isQualifiedName,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeParameterDeclaration,
  isTypeReferenceNode,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';
import type { Node, SourceFile, Statement } from 'typescript/ast';
import { CodemodConstants } from './common/index.ts';
import { ConfigFormat } from './format.ts';

const PACKAGE = '@venizia/vulcan';

/** The namespace of the group types: its name is the same before and after. */
const NAMESPACE = 'VulcanConfig';

const WHOLE = 'VulcanConfigType';

const GROUPS = ['Project', 'Agent', 'Guard', 'Board', 'Knowledge', 'Check', 'Common', 'Groups'];

/** The keys of the whole-file type that a grouped config has: any other key read from it belongs to the flat shape. */
const GROUP_KEYS = new Set(
  GROUPS.filter((group) => {
    return group !== 'Groups';
  }).map((group) => {
    return group.toLowerCase();
  }),
);

const FLAT_NAMES: readonly [string, string][] = [
  ['TFlatConfig', 'TVulcanConfigInput'],
  ['TResolvedConfig', 'TVulcanConfigOutput'],
];

interface ISpan {
  start: number;
  end: number;
  text: string;
}

interface IImportBinding {
  imported: string;
  local: string;
  isAliased: boolean;
  isTypeModifier: boolean;
  /** The imported name, and the whole specifier. */
  name: Node;
  specifier: Node;
  siblings: readonly Node[];
  statement: Node;
}

/** A use of a local name: bare (`C`), or with the member read from it (`C.Board`). */
interface IReference {
  node: Node;
  local: string;
  member?: { node: Node; text: string };
  /** The key of an indexed access on a bare use (`C['board']`). */
  indexed?: string;
}

interface IFileNames {
  bindings: IImportBinding[];
  references: IReference[];
  /** The names the file declares, or imports from another module. */
  declared: Map<string, Node>;
  exported: Set<string>;
  namespaceImports: Set<string>;
  notes: string[];
}

export interface IRewrite {
  text: string;
  count: number;
  /** What is left as written, one line each: the place and the kind, never the words of the file. */
  notes: string[];
}

/** The config type names of `@venizia/vulcan` in one file, rewritten from the earlier names to the new ones, or back. */
export class ConfigTypeRewriter {
  /** Whether a statement only imports the config types under their own names: what the earlier releases and this one write on top of a module. */
  static isTypeImport(opts: { statement: Statement }): boolean {
    const { statement } = opts;

    if (!isImportDeclaration(statement)) {
      return false;
    }

    const clause = statement.importClause;
    const named = clause?.namedBindings;

    return (
      isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === PACKAGE &&
      clause !== undefined &&
      clause.name === undefined &&
      clause.phaseModifier === SyntaxKind.TypeKeyword &&
      named !== undefined &&
      isNamedImports(named) &&
      named.elements.every((element) => {
        return (
          element.propertyName === undefined &&
          (element.name.text === NAMESPACE || element.name.text === WHOLE)
        );
      })
    );
  }

  static rewrite(opts: { path: string; text: string; isReverse?: boolean }): Promise<IRewrite> {
    return ConfigFormat.parse({
      path: opts.path,
      text: opts.text,
      use: (source) => {
        return ConfigTypeRewriter.rewriteIn({ ...opts, source });
      },
    });
  }

  private static rewriteIn(opts: {
    source: SourceFile;
    text: string;
    isReverse?: boolean;
  }): IRewrite {
    const { source } = opts;
    const names = ConfigTypeRewriter.read({
      source,
      isReverse: opts.isReverse === true,
    });
    const planned = ConfigTypeRewriter.plan({ source, names, isReverse: opts.isReverse === true });

    if ('refusal' in planned) {
      return { text: opts.text, count: 0, notes: [...names.notes, planned.refusal] };
    }

    const text = [...planned.spans]
      .sort((left, right) => {
        return right.start - left.start;
      })
      .reduce((result, span) => {
        return `${result.slice(0, span.start)}${span.text}${result.slice(span.end)}`;
      }, opts.text);

    return {
      text: planned.spans.length === 0 ? text : ConfigTypeRewriter.wrapExport({ text }),
      count: planned.spans.length,
      notes: [...names.notes, ...planned.notes],
    };
  }

  /** The `export default { a, b } satisfies X;` of a split config, one property a line once it passes the formatter's width. */
  static wrapExport(opts: { text: string }): string {
    return opts.text.replace(
      /^export default \{ ([\w, ]+) \} satisfies (\w+);$/m,
      (line: string, names: string, type: string) => {
        return line.length <= CodemodConstants.LINE_WIDTH
          ? line
          : `export default {\n${names
              .split(', ')
              .map((name) => {
                return `  ${name},\n`;
              })
              .join('')}} satisfies ${type};`;
      },
    );
  }

  private static renamesOf(opts: { isReverse: boolean }): {
    whole: [string, string];
    flat: Map<string, string>;
    members: Map<string, string>;
    /** The member names that need no change. */
    done: Set<string>;
  } {
    const pairs = (list: readonly [string, string][]): [string, string][] => {
      return list.map(([before, after]) => {
        return opts.isReverse ? [after, before] : [before, after];
      });
    };

    const members = pairs(
      GROUPS.map((group) => {
        return [group, `${group}Type`];
      }),
    );

    return {
      whole: opts.isReverse ? [WHOLE, NAMESPACE] : [NAMESPACE, WHOLE],
      flat: new Map(pairs(FLAT_NAMES)),
      members: new Map(members),
      done: new Set(
        members.map(([, after]) => {
          return after;
        }),
      ),
    };
  }

  /** The imports from the package, every use of a name, and what cannot be rewritten. */
  private static read(opts: { source: SourceFile; isReverse: boolean }): IFileNames {
    const { source } = opts;
    const renames = ConfigTypeRewriter.renamesOf({ isReverse: opts.isReverse });
    const old = new Set([renames.whole[0], ...renames.flat.keys()]);
    const found: IFileNames = {
      bindings: [],
      references: [],
      declared: new Map(),
      exported: new Set(),
      namespaceImports: new Set(),
      notes: [],
    };

    const isPackage = (node: Node | undefined): boolean => {
      return node !== undefined && isStringLiteral(node) && node.text === PACKAGE;
    };

    const place = (node: Node): string => {
      return ConfigFormat.placeOf({ source, node });
    };
    // The first declaration of a name is the one a refusal points to.

    const declare = (name: string, node: Node): void => {
      if (!found.declared.has(name)) {
        found.declared.set(name, node);
      }
    };

    const keyOf = (node: Node): string | undefined => {
      const access = node.parent.parent;

      return isIndexedAccessTypeNode(access) &&
        access.objectType === node.parent &&
        isLiteralTypeNode(access.indexType) &&
        isStringLiteral(access.indexType.literal)
        ? access.indexType.literal.text
        : undefined;
    };

    const refer = (node: Node, member?: Node): void => {
      if (isIdentifier(node)) {
        found.references.push({
          node,
          local: node.text,
          indexed: member === undefined ? keyOf(node) : undefined,
          member:
            member !== undefined && isIdentifier(member)
              ? { node: member, text: member.text }
              : undefined,
        });
      }
    };

    const visit = (node: Node): void => {
      if (isImportDeclaration(node)) {
        const clause = node.importClause;
        const named = clause?.namedBindings;
        const isOurs = isPackage(node.moduleSpecifier);

        if (clause?.name !== undefined) {
          declare(clause.name.text, clause.name);
        }

        if (named !== undefined && isNamespaceImport(named)) {
          if (isOurs) {
            found.namespaceImports.add(named.name.text);
          } else {
            declare(named.name.text, named.name);
          }

          return;
        }

        if (named === undefined || !isNamedImports(named)) {
          return;
        }

        for (const element of named.elements) {
          if (!isOurs) {
            declare(element.name.text, element.name);
            continue;
          }

          const imported = element.propertyName ?? element.name;

          found.bindings.push({
            imported: imported.text,
            local: element.name.text,
            isAliased: element.propertyName !== undefined,
            isTypeModifier: element.isTypeOnly,
            name: imported,
            specifier: element,
            siblings: named.elements,
            statement: node,
          });
        }

        return;
      }

      if (isExportDeclaration(node)) {
        const clause = node.exportClause;

        if (clause === undefined || !isNamedExports(clause)) {
          return;
        }

        for (const element of clause.elements) {
          const name = (element.propertyName ?? element.name).text;

          if (node.moduleSpecifier === undefined) {
            found.exported.add(name);
          } else if (isPackage(node.moduleSpecifier) && old.has(name)) {
            found.notes.push(
              `${place(node)}: a re-export of ${name}: rename it by hand, with the files that read it`,
            );
          }
        }

        return;
      }

      if (isImportTypeNode(node)) {
        const argument = node.argument;

        if (isLiteralTypeNode(argument) && isPackage(argument.literal)) {
          found.notes.push(
            `${place(node)}: it reads a type through import(): check its name by hand`,
          );
        }
      } else if (isTypeReferenceNode(node)) {
        refer(node.typeName);
      } else if (isQualifiedName(node)) {
        refer(node.left, node.right);
      } else if (isExpressionWithTypeArguments(node)) {
        refer(node.expression);
      } else if (isPropertyAccessExpression(node)) {
        refer(node.expression, node.name);
      } else if (
        (isTypeAliasDeclaration(node) ||
          isInterfaceDeclaration(node) ||
          isClassDeclaration(node) ||
          isEnumDeclaration(node) ||
          isModuleDeclaration(node) ||
          isTypeParameterDeclaration(node) ||
          isVariableDeclaration(node) ||
          isFunctionDeclaration(node)) &&
        node.name !== undefined &&
        isIdentifier(node.name)
      ) {
        declare(node.name.text, node.name);
      }

      node.forEachChild(visit);
    };

    source.forEachChild(visit);

    for (const { local, member, node } of found.references) {
      if (member !== undefined && found.namespaceImports.has(local) && old.has(member.text)) {
        found.notes.push(
          `${place(node)}: ${member.text} is read through \`import * as\`: rename it by hand`,
        );
      }
    }

    return found;
  }

  /** The edits of a file, or why it is left whole: a name the rewrite needs is taken, or an imported name is exported again. */
  private static plan(opts: {
    source: SourceFile;
    names: IFileNames;
    isReverse: boolean;
  }): { spans: ISpan[]; notes: string[] } | { refusal: string } {
    const { source, names } = opts;
    const { whole, flat, members, done } = ConfigTypeRewriter.renamesOf(opts);
    const [wholeBefore, wholeAfter] = whole;
    // A name bound twice has two sets of uses, and a second run would take the other one: the file is left to its owner.
    const twice = [NAMESPACE, wholeBefore, ...flat.keys()].find((name) => {
      return (
        names.bindings.filter((binding) => {
          return binding.imported === name;
        }).length > 1
      );
    });

    const place = (node: Node | undefined): string => {
      return ConfigFormat.placeOf({ source, node });
    };

    if (twice !== undefined) {
      const [, second] = names.bindings.filter((binding) => {
        return binding.imported === twice;
      });

      return {
        refusal: `${place(second?.specifier)}: the file imports ${twice} twice, so nothing of it is changed: keep one import, then run the codemod again`,
      };
    }

    const spans: ISpan[] = [];
    const notes: string[] = [];
    const targets: string[] = [];

    const of = (imported: string): IImportBinding | undefined => {
      return names.bindings.find((binding) => {
        return binding.imported === imported;
      });
    };

    const usesOf = (local: string): IReference[] => {
      return names.references.filter((reference) => {
        return reference.local === local;
      });
    };

    const replace = (node: Node, text: string): void => {
      spans.push({ start: node.getStart(source), end: node.getEnd(), text });
    };

    const bare = (local: string): IReference[] => {
      return usesOf(local).filter((reference) => {
        return reference.member === undefined;
      });
    };

    // The specifier takes the new name; without an alias the uses take it too.
    const retarget = (binding: IImportBinding, name: string, uses: IReference[]): void => {
      const present = of(name);

      if (present !== undefined) {
        uses.forEach((use) => {
          return replace(use.node, present.local);
        });
        spans.push(ConfigTypeRewriter.removalOf({ source, binding }));

        return;
      }

      targets.push(name);
      replace(binding.name, name);

      if (!binding.isAliased) {
        uses.forEach((use) => {
          return replace(use.node, name);
        });
      }
    };

    for (const [before, after] of flat) {
      const binding = of(before);

      if (binding !== undefined) {
        retarget(binding, after, usesOf(binding.local));
      }
    }

    const namespace = of(NAMESPACE);
    const read = namespace === undefined ? [] : usesOf(namespace.local);
    const grouped = read.flatMap((reference) => {
      return reference.member === undefined ? [] : [reference.member];
    });

    for (const member of grouped) {
      const renamed = members.get(member.text);

      if (renamed !== undefined) {
        replace(member.node, renamed);
      } else if (!done.has(member.text)) {
        notes.push(
          `${place(member.node)}: a member that is not a group type this codemod knows: check it by hand`,
        );
      }
    }

    const binding = of(wholeBefore);
    const uses = binding === undefined ? [] : bare(binding.local);
    const flatUse = opts.isReverse
      ? undefined
      : uses.find((use) => {
          return use.indexed !== undefined && !GROUP_KEYS.has(use.indexed);
        });

    if (flatUse !== undefined) {
      return {
        refusal: `${place(flatUse.node)}: a key of the flat shape is read, so nothing of the file is changed: run \`config-groups\` first, which retypes it`,
      };
    }

    if (binding !== undefined && opts.isReverse) {
      retarget(binding, wholeAfter, uses);
    } else if (binding !== undefined && uses.length > 0) {
      if (grouped.length === 0) {
        retarget(binding, wholeAfter, uses);
      } else {
        // The namespace is still read: it stays, and the whole-file type is imported beside it.
        const present = of(wholeAfter);

        if (present === undefined) {
          targets.push(wholeAfter);
          spans.push({
            start: binding.specifier.getEnd(),
            end: binding.specifier.getEnd(),
            text: `, ${binding.isTypeModifier ? 'type ' : ''}${wholeAfter}`,
          });
        }

        uses.forEach((use) => {
          return replace(use.node, present?.local ?? wholeAfter);
        });
      }
    }

    // An import exported again is read by other files, so its name is theirs to follow too.
    const exported = names.bindings.find((entry) => {
      return (
        names.exported.has(entry.local) &&
        (entry.imported === wholeBefore || flat.has(entry.imported))
      );
    });

    if (exported !== undefined) {
      return {
        refusal: `${place(exported.specifier)}: the file exports ${exported.imported} again, so nothing of it is changed: rename it by hand, with the files that read it`,
      };
    }

    if (spans.length === 0) {
      return { spans, notes };
    }

    const taken = [
      ...targets,
      ...names.bindings.map((entry) => {
        return entry.local;
      }),
    ].find((name) => {
      return names.declared.has(name);
    });

    if (taken === undefined) {
      return { spans, notes };
    }

    return {
      refusal: `${place(names.declared.get(taken))}: a declaration takes a name the codemod needs, so nothing of the file is changed: rename it, then run the codemod again`,
    };
  }

  /** A specifier with its comma, or the whole import when it is the only one. */
  private static removalOf(opts: { source: SourceFile; binding: IImportBinding }): ISpan {
    const { source, binding } = opts;
    const { siblings, specifier, statement } = binding;
    const at = siblings.indexOf(specifier);

    if (siblings.length === 1) {
      const end = statement.getEnd();

      return {
        start: statement.getStart(source),
        end: source.text[end] === '\n' ? end + 1 : end,
        text: '',
      };
    }

    return at === 0
      ? { start: specifier.getStart(source), end: siblings[1].getStart(source), text: '' }
      : { start: siblings[at - 1].getEnd(), end: specifier.getEnd(), text: '' };
  }
}
