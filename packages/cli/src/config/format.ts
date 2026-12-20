import { TypeScriptAPI } from '@venizia/vulcan-atlas';
import {
  getTrailingCommentRanges,
  isAsExpression,
  isCallExpression,
  isComputedPropertyName,
  isExportAssignment,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isSpreadAssignment,
  isStringLiteral,
} from 'typescript/ast';
import type {
  ExportAssignment,
  ObjectLiteralElementLike,
  ObjectLiteralExpression,
  PropertyName,
  ShorthandPropertyAssignment,
  SourceFile,
} from 'typescript/ast';
import { CodemodConstants, ConfigKeyOrder } from './common/index.ts';

/** What `ConfigFormat.format` gives back: the text with its keys in order, or why it cannot order them. */
export type TConfigFormatResult =
  | {
      ok: true;
      text: string;
      /** The top-level keys in the order the text now has. */
      keys: string[];
      /** The keys that change place: the fewest whose move puts the rest in order. Empty when the file is in order. */
      moved: string[];
    }
  | { ok: false; reason: string };

/** One property of the object, cut into the text that moves with it. */
export interface IPropertySegment {
  key: string;
  /** The text from the end of the property before it up to its first token: blank lines, comments, indentation. */
  leading: string;
  body: string;
  /** The text after its comma up to the end of its line: a trailing comment and the line break. */
  trailing: string;
  hasComma: boolean;
}

type TFound = { object: ObjectLiteralExpression } | { reason: string };

/** The indexes of `sequence` that make its longest strictly increasing run, in order. */
const findIncreasingRun = (opts: { sequence: number[] }): Set<number> => {
  const { sequence } = opts;
  const length = sequence.map(() => {
    return 1;
  });
  const previous = sequence.map(() => {
    return -1;
  });

  for (let index = 0; index < sequence.length; index++) {
    for (let before = 0; before < index; before++) {
      if (sequence[before] < sequence[index] && length[before] + 1 > length[index]) {
        length[index] = length[before] + 1;
        previous[index] = before;
      }
    }
  }

  const kept = new Set<number>();
  let at = length.indexOf(Math.max(0, ...length));

  while (at !== -1) {
    kept.add(at);
    at = previous[at];
  }

  return kept;
};

/** Puts the top-level keys of `.configs/vulcan.config.mts` in one order, as text: the file is parsed, never run. */
export class ConfigFormat {
  /** The text of the config with the keys of its default-export object in the order of `ConfigKeyOrder`; the same text when they are in order already. */
  static format(opts: { text: string; root: string }): Promise<TConfigFormatResult> {
    return TypeScriptAPI.scoped({
      task: () => {
        return ConfigFormat.orderKeys({ text: opts.text });
      },
    });
  }

  /**
   * The syntax tree of a text, handed to `use` and released after. The tree is named `/<path>` so its file name never depends on the
   * folder the process runs in: `nameOf` gives `path` back.
   */
  static parse<TResult>(opts: {
    path: string;
    text: string;
    use: (source: SourceFile) => TResult;
  }): Promise<TResult> {
    return TypeScriptAPI.parse<TResult>({
      fileName: `/${opts.path}`,
      text: opts.text,
      use: opts.use,
    });
  }

  /** The name of a property, `undefined` for a spread, which has none. */
  static nameNodeOf(opts: { property: ObjectLiteralElementLike }): PropertyName | undefined {
    return isSpreadAssignment(opts.property) ? undefined : opts.property.name;
  }

  /** The name of a shorthand property `{ a }`, which is always an identifier. */
  static shorthandNameOf(opts: { property: ShorthandPropertyAssignment }): string {
    const { name } = opts.property;

    return isIdentifier(name) ? name.text : name.getText();
  }

  /** The path a tree of `parse` was made for. */
  static nameOf(opts: { source: SourceFile }): string {
    return opts.source.fileName.slice(1);
  }

  private static async orderKeys(opts: { text: string }): Promise<TConfigFormatResult> {
    const top = await ConfigFormat.parse({
      path: CodemodConstants.CONFIG_PATH,
      text: opts.text,
      use: (source) => {
        return ConfigFormat.orderTop({ source });
      },
    });

    if (!top.ok) {
      return top;
    }

    let text = top.text;
    const moved = [...top.moved];

    // Inside a group of a grouped file, the keys of the groups written as object literals (a module the group names is not touched).
    const groupNames = top.isFlat
      ? []
      : ConfigKeyOrder.GROUPS.filter((name) => {
          return name !== 'guard';
        });

    for (const group of groupNames) {
      const ordered = await ConfigFormat.parse({
        path: CodemodConstants.CONFIG_PATH,
        text,
        use: (source) => {
          return ConfigFormat.orderGroup({ source, group });
        },
      });

      if (ordered === undefined) {
        continue;
      }

      if (!ordered.ok) {
        return { ok: false, reason: ConfigFormat.withoutLine({ reason: ordered.reason }) };
      }

      text = ordered.text;
      moved.push(
        ...ordered.moved.map((key) => {
          return `${group}.${key}`;
        }),
      );
    }

    return { ok: true, text: moved.length === 0 ? opts.text : text, keys: top.keys, moved };
  }

  private static async orderTop(opts: {
    source: SourceFile;
  }): Promise<
    | { ok: true; text: string; keys: string[]; moved: string[]; isFlat: boolean }
    | { ok: false; reason: string }
  > {
    const { source } = opts;
    const found = ConfigFormat.findObject({ source });

    if ('reason' in found) {
      return { ok: false, reason: found.reason };
    }

    const topKeys = ConfigFormat.keysOf({ object: found.object, label: '' });

    if ('reason' in topKeys) {
      return { ok: false, reason: topKeys.reason };
    }

    const isFlat = ConfigKeyOrder.isFlatShape({
      keys: topKeys,
      boardKeys: ConfigFormat.boardKeysOf({ object: found.object }),
    });
    const top = await ConfigFormat.reorder({
      source,
      object: found.object,
      keys: topKeys,
      rank: (key) => {
        return isFlat ? ConfigKeyOrder.rankOf({ key }) : ConfigKeyOrder.groupRankOf({ key });
      },
      label: '',
    });

    return top.ok ? { ...top, isFlat } : top;
  }

  /** One group of a grouped file reordered, or `undefined` when the group is not an object literal. */
  private static async orderGroup(opts: {
    source: SourceFile;
    group: string;
  }): Promise<
    { ok: true; text: string; moved: string[] } | { ok: false; reason: string } | undefined
  > {
    const { source, group } = opts;
    const object = ConfigFormat.findObject({ source });
    const inner =
      'reason' in object ? undefined : ConfigFormat.groupObject({ object: object.object, group });

    if (inner === undefined) {
      return undefined;
    }

    const keys = ConfigFormat.keysOf({ object: inner, label: group });

    if ('reason' in keys) {
      return { ok: false, reason: keys.reason };
    }

    return ConfigFormat.reorder({
      source,
      object: inner,
      keys,
      rank: (key) => {
        return ConfigKeyOrder.innerRankOf({ group, key });
      },
      label: group,
    });
  }

  private static keysOf(opts: {
    object: ObjectLiteralExpression;
    label: string;
  }): string[] | { reason: string } {
    const keys: string[] = [];

    for (const property of opts.object.properties) {
      const key = ConfigFormat.keyOf({ property });

      if (typeof key !== 'string') {
        return { reason: opts.label === '' ? key.reason : `in \`${opts.label}\`: ${key.reason}` };
      }

      keys.push(key);
    }

    return keys;
  }

  /** The first syntax error TypeScript reports in `text`, by its line: the text is parsed, never run. */
  static async syntaxErrorOf(opts: {
    text: string;
    fileName: string;
  }): Promise<{ line: number } | undefined> {
    const { diagnostics = [] } = await TypeScriptAPI.scoped({
      task: (api) => {
        return api.transpileModule(opts.text, {
          reportDiagnostics: true,
          fileName: opts.fileName,
        });
      },
    });
    const [first] = diagnostics;

    if (first === undefined) {
      return undefined;
    }

    return { line: (first.startPosition?.line ?? 0) + 1 };
  }

  /**
   * Where a refusal points: the file and, with `node`, its line. A refusal never repeats the text of the file, which may hold a
   * value that must not be printed.
   */
  static placeOf(opts: {
    source: SourceFile;
    node?: { getStart: (source: SourceFile) => number };
  }): string {
    const { source, node } = opts;

    const name = ConfigFormat.nameOf({ source });

    return node === undefined
      ? name
      : `${name} line ${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
  }

  /** A refusal from inside a group without its line: the text it was read from has the top keys moved, so it is not the file's. */
  private static withoutLine(opts: { reason: string }): string {
    return opts.reason.replace(/ line \d+:/, ':');
  }

  /** The object literal that is the value of the property `group` of the default export, or `undefined` when it is not a literal. */
  private static groupObject(opts: {
    object: ObjectLiteralExpression;
    group: string;
  }): ObjectLiteralExpression | undefined {
    const property = opts.object.properties.find((entry) => {
      return (
        isPropertyAssignment(entry) &&
        (isIdentifier(entry.name) || isStringLiteral(entry.name)) &&
        entry.name.text === opts.group
      );
    });

    return property !== undefined &&
      isPropertyAssignment(property) &&
      isObjectLiteralExpression(property.initializer)
      ? property.initializer
      : undefined;
  }

  /** One object's properties in the order of `rank`, each with its comments; the text is the same when they are in order already. */
  private static async reorder(opts: {
    source: SourceFile;
    object: ObjectLiteralExpression;
    keys: string[];
    rank: (key: string) => number;
    label: string;
  }): Promise<
    { ok: true; text: string; keys: string[]; moved: string[] } | { ok: false; reason: string }
  > {
    const { source, keys } = opts;
    const order = keys
      .map((key, index) => {
        return { key, index };
      })
      .sort((left, right) => {
        return opts.rank(left.key) - opts.rank(right.key);
      });
    const target = new Map(
      order.map((entry, position) => {
        return [entry.index, position];
      }),
    );
    const kept = findIncreasingRun({
      sequence: keys.map((_, index) => {
        return target.get(index) ?? 0;
      }),
    });
    const moved = order
      .filter((entry) => {
        return !kept.has(entry.index);
      })
      .map((entry) => {
        return entry.key;
      });

    if (moved.length === 0) {
      return { ok: true, text: source.text, keys, moved };
    }

    const cut = ConfigFormat.cut({ source, object: opts.object, keys });

    if ('reason' in cut) {
      return {
        ok: false,
        reason: opts.label === '' ? cut.reason : `in \`${opts.label}\`: ${cut.reason}`,
      };
    }

    const last = cut.segments[cut.segments.length - 1];
    const body = order
      .map((entry, position) => {
        const segment = cut.segments[entry.index];
        const comma = position < order.length - 1 || last.hasComma ? ',' : '';

        return `${segment.leading}${segment.body}${comma}${segment.trailing}`;
      })
      .join('');

    const formatted = `${cut.prefix}${body}${cut.suffix}`;

    const broken = await ConfigFormat.syntaxErrorOf({
      text: formatted,
      fileName: 'vulcan.config.mts',
    });

    if (broken !== undefined) {
      return {
        ok: false,
        reason: `${ConfigFormat.nameOf({ source })}: the keys could not be moved without breaking the file (a comma after a comment?): order them by hand`,
      };
    }

    return {
      ok: true,
      text: formatted,
      keys: order.map((entry) => {
        return entry.key;
      }),
      moved,
    };
  }

  /** The object of `export default { ... }`, through `satisfies`, `as`, parentheses and `defineConfig(...)`. */
  static findObject(opts: { source: SourceFile }): TFound {
    const exported = opts.source.statements.find((statement): statement is ExportAssignment => {
      return isExportAssignment(statement) && statement.isExportEquals !== true;
    });

    if (exported === undefined) {
      return { reason: `${ConfigFormat.placeOf(opts)}: the file has no \`export default\`` };
    }

    let expression = exported.expression;

    for (;;) {
      if (
        isParenthesizedExpression(expression) ||
        isSatisfiesExpression(expression) ||
        isAsExpression(expression)
      ) {
        expression = expression.expression;
        continue;
      }

      if (
        isCallExpression(expression) &&
        isIdentifier(expression.expression) &&
        expression.expression.text === 'defineConfig' &&
        expression.arguments.length === 1
      ) {
        expression = expression.arguments[0];
        continue;
      }

      break;
    }

    return isObjectLiteralExpression(expression)
      ? { object: expression }
      : {
          reason: `${ConfigFormat.placeOf({ source: opts.source, node: exported })}: the default export is not an object literal (\`export default { ... }\`)`,
        };
  }

  static keyOf(opts: { property: ObjectLiteralElementLike }): string | { reason: string } {
    const { property } = opts;

    if (isSpreadAssignment(property)) {
      return {
        reason: `${ConfigFormat.placeOf({ source: property.getSourceFile(), node: property })}: the object has a spread: its keys are known only when the config runs`,
      };
    }

    const name = property.name;

    if (isComputedPropertyName(name)) {
      return {
        reason: `${ConfigFormat.placeOf({ source: property.getSourceFile(), node: property })}: the object has a computed key: its name is known only when the config runs`,
      };
    }

    return isIdentifier(name) ||
      isStringLiteral(name) ||
      isNumericLiteral(name) ||
      isNoSubstitutionTemplateLiteral(name)
      ? name.text
      : name.getText();
  }

  /** The readable keys of the `board` object, shared by the codemod and the formatter's shape check. */
  static boardKeysOf(opts: { object: ObjectLiteralExpression }): string[] {
    const board = ConfigFormat.groupObject({ ...opts, group: 'board' });

    if (board === undefined) {
      return [];
    }

    return board.properties.flatMap((member) => {
      // A spread is not a key the conversion would move.
      const key = ConfigFormat.keyOf({ property: member });

      return typeof key === 'string' ? [key] : [];
    });
  }

  /** The object's text cut into what stays (before the first key, after the last) and one segment per property. */
  static cut(opts: {
    source: SourceFile;
    object: ObjectLiteralExpression;
    keys: string[];
  }): { prefix: string; segments: IPropertySegment[]; suffix: string } | { reason: string } {
    const { source, object } = opts;
    const text = source.text;
    const properties = object.properties;
    const firstLineEnd = text.indexOf('\n', object.getStart(source));

    if (firstLineEnd === -1 || properties[0].getStart(source) < firstLineEnd) {
      return {
        reason: `${ConfigFormat.placeOf({ source, node: properties[0] })}: the first key is on the line of \`{\`: put each key on its own line`,
      };
    }

    const segments: IPropertySegment[] = [];
    let start = firstLineEnd + 1;

    const indexedProperties = properties.entries();

    for (const [index, property] of indexedProperties) {
      const bodyStart = property.getStart(source);
      let after = property.end;

      while (text[after] === ' ' || text[after] === '\t') {
        after++;
      }

      const hasComma = text[after] === ',';
      const trailingStart = hasComma ? after + 1 : property.end;
      const comments = getTrailingCommentRanges(text, trailingStart) ?? [];
      const lineEnd = text.indexOf(
        '\n',
        comments.length === 0 ? trailingStart : comments[comments.length - 1].end,
      );
      const next = properties[index + 1];
      const limit = next === undefined ? object.getEnd() - 1 : next.getStart(source);

      if (lineEnd === -1 || lineEnd >= limit) {
        return {
          reason: `${ConfigFormat.placeOf({ source, node: property })}: a key shares its line with ${next === undefined ? 'the closing `}`' : 'the next key'}: put each key on its own line`,
        };
      }

      segments.push({
        key: opts.keys[index],
        leading: text.slice(start, bodyStart),
        body: text.slice(bodyStart, property.end),
        trailing: text.slice(trailingStart, lineEnd + 1),
        hasComma,
      });
      start = lineEnd + 1;
    }

    return { prefix: text.slice(0, firstLineEnd + 1), segments, suffix: text.slice(start) };
  }
}
