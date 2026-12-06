import { TypeScriptCompiler } from '@venizia/vulcan-atlas';
import { CodemodConstants } from './common/index.ts';
import type { IFileChange, TCodemodResult } from './common/index.ts';
import { ConfigFormat } from './format.ts';
import type { TSourceFile, TTypeScript } from './format.ts';

type TNode = Parameters<TTypeScript['forEachChild']>[0];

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

  static run(opts: {
    root: string;
    /** The text of a file by path relative to `root`, or `undefined` when it is not there. */
    read: (path: string) => string | undefined;
    isReverse?: boolean;
  }): TCodemodResult {
    const typescript = TypeScriptCompiler.load({ from: opts.root });
    const changes: IFileChange[] = [];
    const notes: string[] = [];

    for (const path of [CodemodConstants.CONFIG_PATH, ...CodemodConstants.STANDARD_MODULE_PATHS]) {
      const text = opts.read(path);

      if (text === undefined) {
        continue;
      }

      const source = typescript.createSourceFile(
        path,
        text,
        typescript.ScriptTarget.Latest,
        true,
        typescript.ScriptKind.TS,
      );
      const found = ConfigEventsUse.editsOf({
        typescript,
        source,
        path,
        isReverse: opts.isReverse === true,
        isConfig: path === CodemodConstants.CONFIG_PATH,
      });

      if ('reason' in found) {
        return { ok: false, reason: found.reason };
      }

      if (found.edits.length === 0) {
        continue;
      }

      const next = [...found.edits]
        .sort((left, right) => right.start - left.start)
        .reduce(
          (result, edit) => `${result.slice(0, edit.start)}${edit.text}${result.slice(edit.end)}`,
          text,
        );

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

  private static unwrap(opts: { typescript: TTypeScript; node: TNode }): TNode {
    let node = opts.node;

    while (
      opts.typescript.isParenthesizedExpression(node) ||
      opts.typescript.isAsExpression(node) ||
      opts.typescript.isSatisfiesExpression(node)
    ) {
      node = node.expression;
    }

    return node;
  }

  private static nameOf(opts: { typescript: TTypeScript; name: TNode }): string | undefined {
    return opts.typescript.isIdentifier(opts.name) || opts.typescript.isStringLiteral(opts.name)
      ? opts.name.text
      : undefined;
  }

  private static editsOf(opts: {
    typescript: TTypeScript;
    source: TSourceFile;
    path: string;
    isReverse: boolean;
    isConfig: boolean;
  }): { edits: IEdit[] } | { reason: string } {
    const found = ConfigEventsUse.eventObjectsOf(opts);

    if ('reason' in found) {
      return found;
    }

    const edits: IEdit[] = [];

    for (const events of found.events) {
      const result = ConfigEventsUse.editOfEvents({
        typescript: opts.typescript,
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

  /**
   * The objects written as `board.events` in a file, or the refusal of a file it cannot read without guessing: shared by the
   * codemods that change the keys of `events`.
   */
  static eventObjectsOf(opts: {
    typescript: TTypeScript;
    source: TSourceFile;
    path: string;
    isConfig: boolean;
  }):
    | { events: TNode[]; refuse: (node: TNode, why: string) => { reason: string } }
    | { reason: string } {
    const { typescript, source } = opts;
    const objects: TNode[] = [];
    const refuse = (node: TNode, why: string): { reason: string } => ({
      reason: `${opts.path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${why}, so nothing of the file is changed`,
    });
    const boards: TNode[] = [];

    if (opts.isConfig) {
      const top = ConfigFormat.findObject({ typescript, source });

      if (!('reason' in top)) {
        const hasEvents = top.object.properties.find(
          (property) =>
            property.name !== undefined &&
            ConfigEventsUse.nameOf({ typescript, name: property.name }) === 'events',
        );

        if (hasEvents !== undefined) {
          return refuse(
            hasEvents,
            'the config is in the flat shape (a top-level events): run `config-groups` first',
          );
        }
      }
    }

    let refusal: { reason: string } | undefined;

    const collect = (node: TNode): void => {
      if (refusal !== undefined) {
        return;
      }

      if (typescript.isShorthandPropertyAssignment(node) && node.name.text === 'board') {
        refusal = refuse(node, 'board is a shorthand for a value written elsewhere');

        return;
      }

      if (
        typescript.isPropertyAssignment(node) &&
        ConfigEventsUse.nameOf({ typescript, name: node.name }) === 'board' &&
        !typescript.isObjectLiteralExpression(
          ConfigEventsUse.unwrap({ typescript, node: node.initializer }),
        )
      ) {
        refusal = refuse(node, 'board is not an object written out in the file');

        return;
      }

      if (typescript.isObjectLiteralExpression(node)) {
        let parent = node.parent;

        while (
          typescript.isParenthesizedExpression(parent) ||
          typescript.isAsExpression(parent) ||
          typescript.isSatisfiesExpression(parent)
        ) {
          parent = parent.parent;
        }

        const isBoard =
          (typescript.isPropertyAssignment(parent) &&
            ConfigEventsUse.nameOf({ typescript, name: parent.name }) === 'board') ||
          (typescript.isVariableDeclaration(parent) &&
            typescript.isIdentifier(parent.name) &&
            parent.name.text === 'board');

        if (isBoard) {
          boards.push(node);
        }
      }

      typescript.forEachChild(node, collect);
    };

    collect(source);

    if (refusal !== undefined) {
      return refusal;
    }

    for (const board of boards) {
      if (!typescript.isObjectLiteralExpression(board)) {
        continue;
      }

      for (const property of board.properties) {
        if (typescript.isSpreadAssignment(property)) {
          return refuse(property, 'board holds a spread, which can hold events');
        }

        if (typescript.isShorthandPropertyAssignment(property) && property.name.text === 'events') {
          return refuse(property, 'events is a shorthand for a value written elsewhere');
        }

        if (property.name !== undefined && typescript.isComputedPropertyName(property.name)) {
          return refuse(property, 'board holds a computed key, which can be events');
        }

        if (
          !typescript.isPropertyAssignment(property) ||
          ConfigEventsUse.nameOf({ typescript, name: property.name }) !== 'events'
        ) {
          continue;
        }

        const events = ConfigEventsUse.unwrap({ typescript, node: property.initializer });

        if (!typescript.isObjectLiteralExpression(events)) {
          return refuse(property, 'events is not an object written out in the file');
        }

        objects.push(events);
      }
    }

    return { events: objects, refuse };
  }

  private static editOfEvents(opts: {
    typescript: TTypeScript;
    source: TSourceFile;
    isReverse: boolean;
    events: TNode;
    refuse: (node: TNode, why: string) => { reason: string };
  }): { edits: IEdit[] } | { reason: string } {
    const { typescript, source, events, refuse } = opts;

    if (!typescript.isObjectLiteralExpression(events)) {
      return { edits: [] };
    }

    if (events.properties.some((property) => typescript.isSpreadAssignment(property))) {
      return refuse(events, 'events holds a spread, which can hold log or hooks');
    }

    const computed = events.properties.find(
      (property) => property.name !== undefined && typescript.isComputedPropertyName(property.name),
    );

    if (computed !== undefined) {
      return refuse(computed, 'events holds a computed key, which can be log or hooks');
    }

    const keyed = (name: string) =>
      events.properties.filter(
        (property) =>
          property.name !== undefined &&
          ConfigEventsUse.nameOf({ typescript, name: property.name }) === name,
      );
    const [from, to] = opts.isReverse ? ['hooks', 'log'] : ['log', 'hooks'];
    const present = keyed(from);

    if (present.length === 0) {
      return { edits: [] };
    }

    if (keyed(to).length > 0) {
      return refuse(events, `events has both log and hooks`);
    }

    const [property] = present;

    if (present.length > 1 || !typescript.isPropertyAssignment(property)) {
      return refuse(property, `${from} is not written as a plain key and value`);
    }

    const quote = typescript.isStringLiteral(property.name)
      ? property.name.getText(source).slice(0, 1)
      : '';
    const isBoolean = (node: TNode): boolean =>
      node.kind === typescript.SyntaxKind.TrueKeyword ||
      node.kind === typescript.SyntaxKind.FalseKeyword;
    let literal: TNode = property.initializer;

    if (opts.isReverse) {
      const inner = ConfigEventsUse.unwrap({ typescript, node: property.initializer });
      const use =
        typescript.isObjectLiteralExpression(inner) && inner.properties.length === 1
          ? inner.properties[0]
          : undefined;

      if (
        use === undefined ||
        !typescript.isPropertyAssignment(use) ||
        ConfigEventsUse.nameOf({ typescript, name: use.name }) !== 'use'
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
