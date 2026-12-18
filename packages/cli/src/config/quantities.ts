import { TypeScriptCompiler } from '@venizia/vulcan-atlas';
import { CodemodConstants } from './common/index.ts';
import type { IFileChange, TCodemodResult } from './common/index.ts';
import { ConfigEventsUse } from './events-use.ts';
import type { TSourceFile, TTypeScript } from './format.ts';

type TNode = Parameters<TTypeScript['forEachChild']>[0];

/** What one file's pass needs: the compiler, the parsed file, where it is, and what it has collected. */
interface IPass {
  typescript: TTypeScript;
  source: TSourceFile;
  path: string;
  edits: { start: number; end: number; text: string }[];
  notes: string[];
}

/** The size units `board.events.maxSize` was written in, as the unit of `{ value, unit }`. */
const SIZE_UNITS: Record<string, string> = { KB: 'kilobyte', MB: 'megabyte', GB: 'gigabyte' };
const SIZE_TEXT = /^(\d+(?:\.\d+)?)\s?(KB|MB|GB)$/i;

/**
 * The codemod `quantities`: a quantity with a unit is `{ value, unit }`. In `board.events` it rewrites `maxSize: '50MB'` to
 * `maxSize: { value: 50, unit: 'megabyte' }`, `maxAgeDays: 7` to `maxAge: { value: 7, unit: 'day' }`, and in each transport
 * entry `timeoutMs: 10000` to `timeout: { value: 10, unit: 'second' }` (milliseconds when it is not a whole number of
 * seconds) and `rotate: { ms: 600000 }` to `rotate: { interval: { value: 10, unit: 'minute' } }`. A value that is not a literal is
 * refused with its line and nothing of the file is written. There is no `--reverse`.
 */
export class ConfigQuantities {
  static readonly NAME = 'quantities';

  static run(opts: { root: string; read: (path: string) => string | undefined }): TCodemodResult {
    const typescript = TypeScriptCompiler.load({ from: opts.root });
    const changes: IFileChange[] = [];
    const notes: string[] = [];

    const paths = ConfigEventsUse.configPaths({ typescript, read: opts.read });

    for (const path of paths) {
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
      const found = ConfigEventsUse.eventObjectsOf({
        typescript,
        source,
        path,
        isConfig: path === CodemodConstants.CONFIG_PATH,
        read: opts.read,
      });

      if ('reason' in found) {
        return { ok: false, reason: found.reason };
      }

      const pass: IPass = { typescript, source, path, edits: [], notes: [] };
      const refusal = ConfigQuantities.eventsOf({ pass, events: found.events });

      if (refusal !== undefined) {
        return { ok: false, reason: refusal };
      }

      if (pass.edits.length > 0) {
        changes.push({ path, text: ConfigQuantities.apply({ text, edits: pass.edits }) });
        notes.push(...pass.notes);
      }
    }

    return {
      ok: true,
      changes,
      notes: changes.length === 0 ? ['no quantity to rewrite: nothing to do'] : notes,
    };
  }

  private static apply(opts: { text: string; edits: IPass['edits'] }): string {
    return [...opts.edits]
      .sort((left, right) => {
        return right.start - left.start;
      })
      .reduce((result, edit) => {
        return `${result.slice(0, edit.start)}${edit.text}${result.slice(edit.end)}`;
      }, opts.text);
  }

  private static nameOf(opts: { pass: IPass; property: TNode }): string | undefined {
    const { typescript } = opts.pass;
    const { property } = opts;

    return typescript.isPropertyAssignment(property) &&
      (typescript.isIdentifier(property.name) || typescript.isStringLiteral(property.name))
      ? property.name.text
      : undefined;
  }

  private static numberOf(opts: { pass: IPass; property: TNode }): number | undefined {
    const { typescript } = opts.pass;
    const { property } = opts;

    return typescript.isPropertyAssignment(property) &&
      typescript.isNumericLiteral(property.initializer)
      ? Number(property.initializer.text)
      : undefined;
  }

  private static valueOf(opts: { pass: IPass; property: TNode }): TNode | undefined {
    return opts.pass.typescript.isPropertyAssignment(opts.property)
      ? opts.property.initializer
      : undefined;
  }

  private static lineOf(opts: { pass: IPass; node: TNode }): number {
    const { source } = opts.pass;

    return source.getLineAndCharacterOfPosition(opts.node.getStart(source)).line + 1;
  }

  private static refuse(opts: { pass: IPass; property: TNode; why: string }): string {
    const line = ConfigQuantities.lineOf({ pass: opts.pass, node: opts.property });

    return `${opts.pass.path}:${line}: ${opts.why}: write it by hand, then run this again, so nothing of the file is changed`;
  }

  private static replace(opts: {
    pass: IPass;
    property: TNode;
    written: string;
    note: string;
  }): void {
    const { pass, property } = opts;

    pass.edits.push({
      start: property.getStart(pass.source),
      end: property.getEnd(),
      text: opts.written,
    });
    pass.notes.push(
      `${pass.path}:${ConfigQuantities.lineOf({ pass, node: property })}: ${opts.note}`,
    );
  }

  private static duration(opts: { milliseconds: number; wholeUnit: number; unit: string }): string {
    return opts.milliseconds % opts.wholeUnit === 0
      ? `{ value: ${opts.milliseconds / opts.wholeUnit}, unit: '${opts.unit}' }`
      : `{ value: ${opts.milliseconds}, unit: 'millisecond' }`;
  }

  /** The refusal of the first value it cannot read, or `undefined` when every `events` object is read. */
  private static eventsOf(opts: { pass: IPass; events: TNode[] }): string | undefined {
    const { pass } = opts;
    const objects = opts.events.filter((events) => {
      return pass.typescript.isObjectLiteralExpression(events);
    });

    for (const events of objects) {
      const refusal = ConfigQuantities.propertiesOf({ pass, events });

      if (refusal !== undefined) {
        return refusal;
      }
    }

    return undefined;
  }

  private static propertiesOf(opts: { pass: IPass; events: TNode }): string | undefined {
    const { pass, events } = opts;

    if (!pass.typescript.isObjectLiteralExpression(events)) {
      return undefined;
    }

    for (const property of events.properties) {
      const name = ConfigQuantities.nameOf({ pass, property });
      const refusal =
        name === 'maxSize'
          ? ConfigQuantities.sizeOf({ pass, property })
          : name === 'maxAgeDays'
            ? ConfigQuantities.ageOf({ pass, property })
            : name === 'transports'
              ? ConfigQuantities.transportsOf({ pass, property })
              : undefined;

      if (refusal !== undefined) {
        return refusal;
      }
    }

    return undefined;
  }

  private static sizeOf(opts: { pass: IPass; property: TNode }): string | undefined {
    const { pass, property } = opts;
    const value = ConfigQuantities.valueOf({ pass, property });

    if (value === undefined || pass.typescript.isObjectLiteralExpression(value)) {
      return undefined;
    }

    const match = pass.typescript.isStringLiteralLike(value)
      ? SIZE_TEXT.exec(value.text.trim())
      : null;

    if (match === null) {
      return ConfigQuantities.refuse({
        pass,
        property,
        why: 'maxSize is not a text such as 50MB written out',
      });
    }

    const written = `{ value: ${Number(match[1])}, unit: '${SIZE_UNITS[match[2].toUpperCase()]}' }`;

    ConfigQuantities.replace({
      pass,
      property,
      written: `maxSize: ${written}`,
      note: `maxSize ${value.getText(pass.source)} is ${written}`,
    });

    return undefined;
  }

  private static ageOf(opts: { pass: IPass; property: TNode }): string | undefined {
    const { pass, property } = opts;
    const days = ConfigQuantities.numberOf({ pass, property });

    if (days === undefined) {
      return ConfigQuantities.refuse({
        pass,
        property,
        why: 'maxAgeDays is not a number written out',
      });
    }

    ConfigQuantities.replace({
      pass,
      property,
      written: `maxAge: { value: ${days}, unit: 'day' }`,
      note: `maxAgeDays ${days} is maxAge { value: ${days}, unit: 'day' }`,
    });

    return undefined;
  }

  private static transportsOf(opts: { pass: IPass; property: TNode }): string | undefined {
    const { pass, property } = opts;
    const list = ConfigQuantities.valueOf({ pass, property });

    if (list === undefined || !pass.typescript.isArrayLiteralExpression(list)) {
      return ConfigQuantities.refuse({
        pass,
        property,
        why: 'transports is not a list written out',
      });
    }

    for (const entry of list.elements) {
      const refusal = pass.typescript.isObjectLiteralExpression(entry)
        ? ConfigQuantities.entryOf({ pass, entry })
        : ConfigQuantities.refuse({
            pass,
            property,
            why: 'a transports entry is not an object written out',
          });

      if (refusal !== undefined) {
        return refusal;
      }
    }

    return undefined;
  }

  private static entryOf(opts: { pass: IPass; entry: TNode }): string | undefined {
    const { pass, entry } = opts;

    if (!pass.typescript.isObjectLiteralExpression(entry)) {
      return undefined;
    }

    for (const property of entry.properties) {
      const name = ConfigQuantities.nameOf({ pass, property });
      const refusal =
        name === 'timeoutMs'
          ? ConfigQuantities.timeoutOf({ pass, property })
          : name === 'rotate'
            ? ConfigQuantities.rotateOf({ pass, property })
            : undefined;

      if (refusal !== undefined) {
        return refusal;
      }
    }

    return undefined;
  }

  private static timeoutOf(opts: { pass: IPass; property: TNode }): string | undefined {
    const { pass, property } = opts;
    const milliseconds = ConfigQuantities.numberOf({ pass, property });

    if (milliseconds === undefined) {
      return ConfigQuantities.refuse({
        pass,
        property,
        why: 'timeoutMs is not a number written out',
      });
    }

    ConfigQuantities.replace({
      pass,
      property,
      written: `timeout: ${ConfigQuantities.duration({ milliseconds, wholeUnit: 1000, unit: 'second' })}`,
      note: `timeoutMs ${milliseconds} is timeout`,
    });

    return undefined;
  }

  private static rotateOf(opts: { pass: IPass; property: TNode }): string | undefined {
    const { pass, property } = opts;
    const value = ConfigQuantities.valueOf({ pass, property });

    if (value === undefined || !pass.typescript.isObjectLiteralExpression(value)) {
      return undefined;
    }

    for (const inner of value.properties) {
      const refusal =
        ConfigQuantities.nameOf({ pass, property: inner }) === 'ms'
          ? ConfigQuantities.rotateMsOf({ pass, property: inner })
          : undefined;

      if (refusal !== undefined) {
        return refusal;
      }
    }

    return undefined;
  }

  private static rotateMsOf(opts: { pass: IPass; property: TNode }): string | undefined {
    const { pass, property } = opts;
    const milliseconds = ConfigQuantities.numberOf({ pass, property });

    if (milliseconds === undefined) {
      return ConfigQuantities.refuse({
        pass,
        property,
        why: 'rotate.ms is not a number written out',
      });
    }

    ConfigQuantities.replace({
      pass,
      property,
      written: `interval: ${ConfigQuantities.duration({ milliseconds, wholeUnit: 60_000, unit: 'minute' })}`,
      note: `rotate.ms ${milliseconds} is rotate.interval`,
    });

    return undefined;
  }
}
