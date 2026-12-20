import { posix } from 'node:path';
import {
  isAsExpression,
  isComputedPropertyName,
  isExportSpecifier,
  isIdentifier,
  isImportDeclaration,
  isNamedImports,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  isVariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';
import type { Node, SourceFile } from 'typescript/ast';
import { CodemodOutputBuilder } from './codemod-output.ts';
import { CodemodConstants } from './common/index.ts';
import type { IFileChange, TCodemodResult } from './common/index.ts';
import { ConfigFormat } from './format.ts';

interface IEdit {
  start: number;
  end: number;
  text: string;
}

/**
 * The codemod `events-use`: `board.events.log: x` of the config is `board.events.hooks: { use: x }`, in the config and in the
 * modules of a split config (`--reverse` puts it back). The files are read as text and never run. A file it cannot change
 * without guessing is refused with the line and the reason, and nothing is written: a `board` or `events` that is not an
 * object written out in the file (a shorthand, an identifier, a spread), a computed key, a `log` or `use` that is not
 * `true` or `false`, both keys at once, a spread inside `events`, and a config still in the flat shape (run
 * `config-groups` first). Comments around a key stay; a comment inside the value does not.
 */
export class ConfigEventsUse {
  static readonly NAME = 'events-use';

  static async run(opts: {
    root: string;
    /** The text of a file by path relative to `root`, or `undefined` when it is not there. */
    read: (path: string) => string | undefined;
    isReverse?: boolean;
  }): Promise<TCodemodResult> {
    const changes: IFileChange[] = [];
    const notes: string[] = [];

    const configPaths = await ConfigEventsUse.configPaths({ read: opts.read });

    for (const path of configPaths) {
      const text = opts.read(path);

      if (text === undefined) {
        continue;
      }

      const found = await ConfigFormat.parse({
        path,
        text,
        use: (source) => {
          return ConfigEventsUse.editsOf({
            source,
            path,
            isReverse: opts.isReverse === true,
            isConfig: path === CodemodConstants.CONFIG_PATH,
            read: opts.read,
          });
        },
      });

      if ('reason' in found) {
        return { ok: false, reason: found.reason };
      }

      if (found.edits.length === 0) {
        continue;
      }

      const next = [...found.edits]
        .sort((left, right) => {
          return right.start - left.start;
        })
        .reduce((result, edit) => {
          return `${result.slice(0, edit.start)}${edit.text}${result.slice(edit.end)}`;
        }, text);

      changes.push({ path, text: next });
      notes.push(
        opts.isReverse === true
          ? `${path}: board.events.hooks.use is board.events.log again`
          : `${path}: board.events.log is board.events.hooks.use`,
      );
    }

    return {
      ok: true,
      changes,
      notes:
        changes.length === 0
          ? [
              opts.isReverse === true
                ? 'no board.events.hooks to change back: nothing to do'
                : 'no board.events.log to change: nothing to do',
            ]
          : notes,
    };
  }

  private static unwrap(opts: { node: Node }): Node {
    let node = opts.node;

    while (isParenthesizedExpression(node) || isAsExpression(node) || isSatisfiesExpression(node)) {
      node = node.expression;
    }

    return node;
  }

  private static nameOf(opts: { name: Node }): string | undefined {
    return isIdentifier(opts.name) || isStringLiteral(opts.name) ? opts.name.text : undefined;
  }

  private static editsOf(opts: {
    source: SourceFile;
    path: string;
    isReverse: boolean;
    isConfig: boolean;
    read: (path: string) => string | undefined;
  }): { edits: IEdit[] } | { reason: string } {
    const found = ConfigEventsUse.eventObjectsOf(opts);

    if ('reason' in found) {
      return found;
    }

    const edits: IEdit[] = [];

    for (const events of found.events) {
      const result = ConfigEventsUse.editOfEvents({
        source: opts.source,
        isReverse: opts.isReverse,
        events,
        refuse: found.refuse,
      });

      if ('reason' in result) {
        return result;
      }

      edits.push(...result.edits);
    }

    return { edits };
  }

  /** The config, the modules a split writes, and every module of `.configs/vulcan/` the config reaches through imports. */
  static async configPaths(opts: {
    read: (path: string) => string | undefined;
  }): Promise<string[]> {
    const { read } = opts;
    const reached = await ConfigFormat.parse({
      path: CodemodConstants.CONFIG_PATH,
      text: read(CodemodConstants.CONFIG_PATH) ?? '',
      use: (source) => {
        return CodemodOutputBuilder.moduleFiles({ source, read });
      },
    });

    return [
      ...new Set([
        CodemodConstants.CONFIG_PATH,
        ...CodemodConstants.STANDARD_MODULE_PATHS,
        ...reached,
      ]),
    ];
  }

  /** The names a file imports, unrenamed, from a module of `.configs/vulcan/` that is there: a codemod reads that module too. */
  private static importedNames(opts: {
    source: SourceFile;
    path: string;
    read: (path: string) => string | undefined;
  }): Set<string> {
    return new Set(
      opts.source.statements.flatMap((statement) => {
        if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) {
          return [];
        }

        const target = posix.join(posix.dirname(opts.path), statement.moduleSpecifier.text);
        const named = statement.importClause?.namedBindings;

        if (
          !target.startsWith(`${CodemodConstants.MODULES_DIRECTORY}/`) ||
          opts.read(target) === undefined ||
          named === undefined ||
          !isNamedImports(named)
        ) {
          return [];
        }

        return named.elements
          .filter((element) => {
            return element.propertyName === undefined;
          })
          .map((element) => {
            return element.name.text;
          });
      }),
    );
  }

  /**
   * The objects written as `board.events` in a file, or the refusal of a file it cannot read without guessing: shared by the
   * codemods that change the keys of `events`.
   */
  static eventObjectsOf(opts: {
    source: SourceFile;
    path: string;
    isConfig: boolean;
    read: (path: string) => string | undefined;
  }):
    | { events: Node[]; refuse: (node: Node, why: string) => { reason: string } }
    | { reason: string } {
    const { source } = opts;
    const objects: Node[] = [];

    const refuse = (node: Node, why: string): { reason: string } => {
      return {
        reason: `${opts.path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${why}, so nothing of the file is changed`,
      };
    };

    const boards: Node[] = [];

    if (opts.isConfig) {
      const top = ConfigFormat.findObject({ source });

      if (!('reason' in top)) {
        const hasEvents = top.object.properties.find((property) => {
          const name = ConfigFormat.nameNodeOf({ property });

          return name !== undefined && ConfigEventsUse.nameOf({ name }) === 'events';
        });

        if (hasEvents !== undefined) {
          return refuse(
            hasEvents,
            'the config is in the flat shape (a top-level events): run `config-groups` first',
          );
        }
      }
    }

    let refusal: { reason: string } | undefined;
    const isImported = ConfigEventsUse.importedNames(opts).has('board');

    const collect = (node: Node): void => {
      if (refusal !== undefined) {
        return;
      }

      // A `board` imported from a module of the config is changed where it is written.
      if (
        isShorthandPropertyAssignment(node) &&
        ConfigFormat.shorthandNameOf({ property: node }) === 'board'
      ) {
        if (!isImported) {
          refusal = refuse(node, 'board is a shorthand for a value written elsewhere');
        }

        return;
      }

      if (
        (isPropertyAssignment(node) || isVariableDeclaration(node)) &&
        node.initializer !== undefined &&
        ConfigEventsUse.nameOf({ name: node.name }) === 'board'
      ) {
        const value = ConfigEventsUse.unwrap({ node: node.initializer });
        const isPassedOn = isImported && isIdentifier(value) && value.text === 'board';

        if (!isObjectLiteralExpression(value) && !isPassedOn) {
          refusal = refuse(node, 'board is not an object written out in the file');

          return;
        }
      }

      if (
        isExportSpecifier(node) &&
        node.propertyName !== undefined &&
        node.name.getText(source) === 'board'
      ) {
        refusal = refuse(node, 'board is another name passed on');

        return;
      }

      if (isObjectLiteralExpression(node)) {
        let parent = node.parent;

        while (
          isParenthesizedExpression(parent) ||
          isAsExpression(parent) ||
          isSatisfiesExpression(parent)
        ) {
          parent = parent.parent;
        }

        const isBoard =
          (isPropertyAssignment(parent) &&
            ConfigEventsUse.nameOf({ name: parent.name }) === 'board') ||
          (isVariableDeclaration(parent) &&
            isIdentifier(parent.name) &&
            parent.name.text === 'board');

        if (isBoard) {
          boards.push(node);
        }
      }

      node.forEachChild(collect);
    };

    collect(source);

    if (refusal !== undefined) {
      return refusal;
    }

    for (const board of boards) {
      if (!isObjectLiteralExpression(board)) {
        continue;
      }

      for (const property of board.properties) {
        if (isSpreadAssignment(property)) {
          return refuse(property, 'board holds a spread, which can hold events');
        }

        if (
          isShorthandPropertyAssignment(property) &&
          ConfigFormat.shorthandNameOf({ property }) === 'events'
        ) {
          return refuse(property, 'events is a shorthand for a value written elsewhere');
        }

        if (property.name !== undefined && isComputedPropertyName(property.name)) {
          return refuse(property, 'board holds a computed key, which can be events');
        }

        if (
          !isPropertyAssignment(property) ||
          ConfigEventsUse.nameOf({ name: property.name }) !== 'events'
        ) {
          continue;
        }

        const events = ConfigEventsUse.unwrap({ node: property.initializer });

        if (!isObjectLiteralExpression(events)) {
          return refuse(property, 'events is not an object written out in the file');
        }

        objects.push(events);
      }
    }

    return { events: objects, refuse };
  }

  private static editOfEvents(opts: {
    source: SourceFile;
    isReverse: boolean;
    events: Node;
    refuse: (node: Node, why: string) => { reason: string };
  }): { edits: IEdit[] } | { reason: string } {
    const { source, events, refuse } = opts;

    if (!isObjectLiteralExpression(events)) {
      return { edits: [] };
    }

    if (
      events.properties.some((property) => {
        return isSpreadAssignment(property);
      })
    ) {
      return refuse(events, 'events holds a spread, which can hold log or hooks');
    }

    const computed = events.properties.find((property) => {
      const name = ConfigFormat.nameNodeOf({ property });

      return name !== undefined && isComputedPropertyName(name);
    });

    if (computed !== undefined) {
      return refuse(computed, 'events holds a computed key, which can be log or hooks');
    }

    const keyed = (name: string) => {
      return events.properties.filter((property) => {
        const key = ConfigFormat.nameNodeOf({ property });

        return key !== undefined && ConfigEventsUse.nameOf({ name: key }) === name;
      });
    };

    const [from, to] = opts.isReverse ? ['hooks', 'log'] : ['log', 'hooks'];
    const present = keyed(from);

    if (present.length === 0) {
      return { edits: [] };
    }

    if (keyed(to).length > 0) {
      return refuse(events, `events has both log and hooks`);
    }

    const [property] = present;

    if (present.length > 1 || !isPropertyAssignment(property)) {
      return refuse(property, `${from} is not written as a plain key and value`);
    }

    const quote = isStringLiteral(property.name) ? property.name.getText(source).slice(0, 1) : '';

    const isBoolean = (node: Node): boolean => {
      return node.kind === SyntaxKind.TrueKeyword || node.kind === SyntaxKind.FalseKeyword;
    };

    let literal: Node = property.initializer;

    if (opts.isReverse) {
      const inner = ConfigEventsUse.unwrap({ node: property.initializer });
      const use =
        isObjectLiteralExpression(inner) && inner.properties.length === 1
          ? inner.properties[0]
          : undefined;

      if (
        use === undefined ||
        !isPropertyAssignment(use) ||
        ConfigEventsUse.nameOf({ name: use.name }) !== 'use'
      ) {
        return refuse(property, 'hooks is not { use: true } or { use: false }');
      }

      literal = use.initializer;
    }

    if (!isBoolean(literal)) {
      return refuse(
        property,
        `the value of ${opts.isReverse ? 'use' : 'log'} is not true or false`,
      );
    }

    const value = literal.getText(source);
    const text = opts.isReverse
      ? `${quote}log${quote}: ${value}`
      : `${quote}hooks${quote}: { ${quote}use${quote}: ${value} }`;

    return { edits: [{ start: property.getStart(source), end: property.getEnd(), text }] };
  }
}
