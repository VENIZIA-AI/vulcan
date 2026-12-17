import { TypeScriptCompiler } from '@venizia/vulcan-atlas';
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

export type TTypeScript = ReturnType<typeof TypeScriptCompiler.load>;
export type TSourceFile = ReturnType<TTypeScript['createSourceFile']>;
export type TObjectLiteral = ReturnType<TTypeScript['factory']['createObjectLiteralExpression']>;
export type TExportDeclaration = ReturnType<TTypeScript['factory']['createExportDeclaration']>;
export type TObjectElement = TObjectLiteral['properties'][number];
type TExportAssignment = ReturnType<TTypeScript['factory']['createExportAssignment']>;

type TFound = { object: TObjectLiteral } | { reason: string };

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
  static format(opts: { text: string; root: string }): TConfigFormatResult {
    const typescript = TypeScriptCompiler.load({ from: opts.root });

    const parse = (text: string): TSourceFile => {
      return typescript.createSourceFile(
        CodemodConstants.CONFIG_PATH,
        text,
        typescript.ScriptTarget.Latest,
        true,
        typescript.ScriptKind.TS,
      );
    };

    let source = parse(opts.text);
    const found = ConfigFormat.findObject({ typescript, source });

    if ('reason' in found) {
      return { ok: false, reason: found.reason };
    }

    const keysOf = (object: TObjectLiteral, label: string): string[] | { reason: string } => {
      const keys: string[] = [];

      for (const property of object.properties) {
        const key = ConfigFormat.keyOf({ typescript, property });

        if (typeof key !== 'string') {
          return { reason: label === '' ? key.reason : `in \`${label}\`: ${key.reason}` };
        }

        keys.push(key);
      }

      return keys;
    };

    const topKeys = keysOf(found.object, '');

    if ('reason' in topKeys) {
      return { ok: false, reason: topKeys.reason };
    }

    const isFlat = ConfigKeyOrder.isFlatShape({
      keys: topKeys,
      boardKeys: ConfigFormat.boardKeysOf({ typescript, object: found.object }),
    });
    const top = ConfigFormat.reorder({
      typescript,
      source,
      object: found.object,
      keys: topKeys,
      rank: (key) => {
        return isFlat ? ConfigKeyOrder.rankOf({ key }) : ConfigKeyOrder.groupRankOf({ key });
      },
      label: '',
    });

    if (!top.ok) {
      return top;
    }

    let text = top.text;
    const moved = [...top.moved];

    // Inside a group of a grouped file, the keys of the groups written as object literals (a module the group names is not touched).
    const groupNames = isFlat
      ? []
      : ConfigKeyOrder.GROUPS.filter((name) => {
          return name !== 'guard';
        });

    for (const group of groupNames) {
      source = parse(text);

      const object = ConfigFormat.findObject({ typescript, source });
      const inner =
        'reason' in object
          ? undefined
          : ConfigFormat.groupObject({ typescript, object: object.object, group });

      if (inner === undefined) {
        continue;
      }

      const keys = keysOf(inner, group);

      if ('reason' in keys) {
        return { ok: false, reason: ConfigFormat.withoutLine({ reason: keys.reason }) };
      }

      const ordered = ConfigFormat.reorder({
        typescript,
        source,
        object: inner,
        keys,
        rank: (key) => {
          return ConfigKeyOrder.innerRankOf({ group, key });
        },
        label: group,
      });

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

  /** The first syntax error TypeScript reports in `text`, by its line: the text is parsed, never run. */
  static syntaxErrorOf(opts: {
    typescript: TTypeScript;
    text: string;
    fileName: string;
  }): { line: number } | undefined {
    const { diagnostics = [] } = opts.typescript.transpileModule(opts.text, {
      reportDiagnostics: true,
      fileName: opts.fileName,
    });
    const [first] = diagnostics;

    if (first === undefined) {
      return undefined;
    }

    const at = first.file?.getLineAndCharacterOfPosition(first.start ?? 0);

    return { line: (at?.line ?? 0) + 1 };
  }

  /**
   * Where a refusal points: the file and, with `node`, its line. A refusal never repeats the text of the file, which may hold a
   * value that must not be printed.
   */
  static placeOf(opts: {
    source: TSourceFile;
    node?: { getStart: (source: TSourceFile) => number };
  }): string {
    const { source, node } = opts;

    return node === undefined
      ? source.fileName
      : `${source.fileName} line ${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
  }

  /** A refusal from inside a group without its line: the text it was read from has the top keys moved, so it is not the file's. */
  private static withoutLine(opts: { reason: string }): string {
    return opts.reason.replace(/ line \d+:/, ':');
  }

  /** The object literal that is the value of the property `group` of the default export, or `undefined` when it is not a literal. */
  private static groupObject(opts: {
    typescript: TTypeScript;
    object: TObjectLiteral;
    group: string;
  }): TObjectLiteral | undefined {
    const { typescript } = opts;
    const property = opts.object.properties.find((entry) => {
      return (
        typescript.isPropertyAssignment(entry) &&
        (typescript.isIdentifier(entry.name) || typescript.isStringLiteral(entry.name)) &&
        entry.name.text === opts.group
      );
    });

    return property !== undefined &&
      typescript.isPropertyAssignment(property) &&
      typescript.isObjectLiteralExpression(property.initializer)
      ? property.initializer
      : undefined;
  }

  /** One object's properties in the order of `rank`, each with its comments; the text is the same when they are in order already. */
  private static reorder(opts: {
    typescript: TTypeScript;
    source: TSourceFile;
    object: TObjectLiteral;
    keys: string[];
    rank: (key: string) => number;
    label: string;
  }): { ok: true; text: string; keys: string[]; moved: string[] } | { ok: false; reason: string } {
    const { typescript, source, keys } = opts;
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

    const cut = ConfigFormat.cut({ typescript, source, object: opts.object, keys });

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

    if (
      ConfigFormat.syntaxErrorOf({ typescript, text: formatted, fileName: 'vulcan.config.mts' })
    ) {
      return {
        ok: false,
        reason: `${source.fileName}: the keys could not be moved without breaking the file (a comma after a comment?): order them by hand`,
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
  static findObject(opts: { typescript: TTypeScript; source: TSourceFile }): TFound {
    const { typescript } = opts;
    const exported = opts.source.statements.find((statement): statement is TExportAssignment => {
      return typescript.isExportAssignment(statement) && statement.isExportEquals !== true;
    });

    if (exported === undefined) {
      return { reason: `${ConfigFormat.placeOf(opts)}: the file has no \`export default\`` };
    }

    let expression = exported.expression;

    for (;;) {
      if (
        typescript.isParenthesizedExpression(expression) ||
        typescript.isSatisfiesExpression(expression) ||
        typescript.isAsExpression(expression)
      ) {
        expression = expression.expression;
        continue;
      }

      if (
        typescript.isCallExpression(expression) &&
        typescript.isIdentifier(expression.expression) &&
        expression.expression.text === 'defineConfig' &&
        expression.arguments.length === 1
      ) {
        expression = expression.arguments[0];
        continue;
      }

      break;
    }

    return typescript.isObjectLiteralExpression(expression)
      ? { object: expression }
      : {
          reason: `${ConfigFormat.placeOf({ source: opts.source, node: exported })}: the default export is not an object literal (\`export default { ... }\`)`,
        };
  }

  static keyOf(opts: {
    typescript: TTypeScript;
    property: TObjectElement;
  }): string | { reason: string } {
    const { typescript, property } = opts;

    if (typescript.isSpreadAssignment(property)) {
      return {
        reason: `${ConfigFormat.placeOf({ source: property.getSourceFile(), node: property })}: the object has a spread: its keys are known only when the config runs`,
      };
    }

    const name = property.name;

    if (typescript.isComputedPropertyName(name)) {
      return {
        reason: `${ConfigFormat.placeOf({ source: property.getSourceFile(), node: property })}: the object has a computed key: its name is known only when the config runs`,
      };
    }

    return typescript.isIdentifier(name) ||
      typescript.isStringLiteral(name) ||
      typescript.isNumericLiteral(name) ||
      typescript.isNoSubstitutionTemplateLiteral(name)
      ? name.text
      : name.getText();
  }

  /** The readable keys of the `board` object, shared by the codemod and the formatter's shape check. */
  static boardKeysOf(opts: { typescript: TTypeScript; object: TObjectLiteral }): string[] {
    const property = opts.object.properties.find((entry) => {
      return (
        opts.typescript.isPropertyAssignment(entry) &&
        (opts.typescript.isIdentifier(entry.name) || opts.typescript.isStringLiteral(entry.name)) &&
        entry.name.text === 'board'
      );
    });

    if (
      property === undefined ||
      !opts.typescript.isPropertyAssignment(property) ||
      !opts.typescript.isObjectLiteralExpression(property.initializer)
    ) {
      return [];
    }

    return property.initializer.properties.flatMap((member) => {
      // A spread is not a key the conversion would move.
      const key = ConfigFormat.keyOf({ typescript: opts.typescript, property: member });

      return typeof key === 'string' ? [key] : [];
    });
  }

  /** The object's text cut into what stays (before the first key, after the last) and one segment per property. */
  static cut(opts: {
    typescript: TTypeScript;
    source: TSourceFile;
    object: TObjectLiteral;
    keys: string[];
  }): { prefix: string; segments: IPropertySegment[]; suffix: string } | { reason: string } {
    const { typescript, source, object } = opts;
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
      const comments = typescript.getTrailingCommentRanges(text, trailingStart) ?? [];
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
