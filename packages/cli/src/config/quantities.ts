import { DurationUnits, SizeUnits } from '@venizia/vulcan-okf';
import {
  isArrayLiteralExpression,
  isIdentifier,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  isStringLiteralLikeNode,
} from 'typescript/ast';
import type { Node, SourceFile } from 'typescript/ast';
import { CodemodConstants } from './common/index.ts';
import type { IFileChange, TCodemodResult } from './common/index.ts';
import { ConfigEventsUse } from './events-use.ts';
import { ConfigFormat } from './format.ts';

/** What one file's pass needs: the parsed file, where it is, and what it has collected. */
interface IPass {
  source: SourceFile;
  path: string;
  edits: { start: number; end: number; text: string }[];
  notes: string[];
}

/** The size units `board.events.maxSize` was written in, as the unit of `{ value, unit }`. */
const SIZE_UNITS: Record<string, string> = {
  KB: SizeUnits.KILOBYTE,
  MB: SizeUnits.MEGABYTE,
  GB: SizeUnits.GIGABYTE,
};

const SIZE_TEXT = /^(\d+(?:\.\d+)?)\s?(KB|MB|GB)$/i;

/**
 * The codemod `quantities`: a quantity with a unit is `{ value, unit }`. In `board.events` it rewrites `maxSize: '50MB'` to
 * `maxSize: { value: 50, unit: 'megabyte' }`, `maxAgeDays: 7` to `maxAge: { value: 7, unit: 'day' }`, and in each transport
 * entry `timeoutMs: 10000` to `timeout: { value: 10, unit: 'second' }` (milliseconds when it is not a whole number of
 * seconds) and `rotate: { ms: 600000 }` to `rotate: { interval: { value: 10, unit: 'minute' } }`. A form it cannot read (a value that is not a
 * literal, a shorthand or a spread, an imported list) is said with its line and left for the user to write by hand; the
 * rest is still rewritten. There is no `--reverse`.
 */
export class ConfigQuantities {
  static readonly NAME = 'quantities';

  static async run(opts: {
    root: string;
    read: (path: string) => string | undefined;
  }): Promise<TCodemodResult> {
    const changes: IFileChange[] = [];
    const notes: string[] = [];

    const paths = await ConfigEventsUse.configPaths({ read: opts.read });

    for (const path of paths) {
      const text = opts.read(path);

      if (text === undefined) {
        continue;
      }

      const found = await ConfigFormat.parse({
        path,
        text,
        use: (source) => {
          return ConfigQuantities.passOf({ source, path, text, read: opts.read });
        },
      });

      if ('reason' in found) {
        return { ok: false, reason: found.reason };
      }

      notes.push(...found.notes);

      if (found.text !== undefined) {
        changes.push({ path, text: found.text });
      }
    }

    return {
      ok: true,
      changes,
      notes: notes.length === 0 ? ['no quantity to rewrite: nothing to do'] : notes,
    };
  }

  /** The notes of one file and its rewritten text (`undefined` when nothing changes), or the refusal of a file it cannot read. */
  private static passOf(opts: {
    source: SourceFile;
    path: string;
    text: string;
    read: (path: string) => string | undefined;
  }): { notes: string[]; text: string | undefined } | { reason: string } {
    const { source, path } = opts;
    const found = ConfigEventsUse.eventObjectsOf({
      source,
      path,
      isConfig: path === CodemodConstants.CONFIG_PATH,
      read: opts.read,
    });

    if ('reason' in found) {
      return found;
    }

    const pass: IPass = { source, path, edits: [], notes: [] };

    ConfigQuantities.eventsOf({ pass, events: found.events });

    return {
      notes: pass.notes,
      text:
        pass.edits.length > 0
          ? ConfigQuantities.apply({ text: opts.text, edits: pass.edits })
          : undefined,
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

  private static nameOf(opts: { pass: IPass; property: Node }): string | undefined {
    const { property } = opts;

    return isPropertyAssignment(property) &&
      (isIdentifier(property.name) || isStringLiteral(property.name))
      ? property.name.text
      : undefined;
  }

  private static numberOf(opts: { pass: IPass; property: Node }): number | undefined {
    const { property } = opts;

    return isPropertyAssignment(property) && isNumericLiteral(property.initializer)
      ? Number(property.initializer.text)
      : undefined;
  }

  private static valueOf(opts: { pass: IPass; property: Node }): Node | undefined {
    return isPropertyAssignment(opts.property) ? opts.property.initializer : undefined;
  }

  private static lineOf(opts: { pass: IPass; node: Node }): number {
    const { source } = opts.pass;

    return source.getLineAndCharacterOfPosition(opts.node.getStart(source)).line + 1;
  }

  /** A form the codemod cannot rewrite: said with its line, never skipped in silence; the rest of the file is still rewritten. */
  private static skip(opts: { pass: IPass; node: Node; why: string }): void {
    const { pass, node } = opts;

    pass.notes.push(
      `${pass.path}:${ConfigQuantities.lineOf({ pass, node })}: ${opts.why}: not rewritten, write it by hand`,
    );
  }

  private static replace(opts: {
    pass: IPass;
    property: Node;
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
      : `{ value: ${opts.milliseconds}, unit: '${DurationUnits.MILLISECOND}' }`;
  }

  /** The key of a property written as a name, whatever its form: `a: 1`, a shorthand `a`, a spread `...a` has none. */
  private static anyNameOf(opts: { pass: IPass; property: Node }): string | undefined {
    const { property } = opts;

    return (isPropertyAssignment(property) || isShorthandPropertyAssignment(property)) &&
      (isIdentifier(property.name) || isStringLiteral(property.name))
      ? property.name.text
      : undefined;
  }

  /** True for a key of `names` whose value is not written out (a shorthand), said once with its line. */
  private static isUnreadable(opts: { pass: IPass; property: Node; names: string[] }): boolean {
    const { pass, property } = opts;
    const name = ConfigQuantities.anyNameOf({ pass, property });

    if (isSpreadAssignment(property)) {
      ConfigQuantities.skip({
        pass,
        node: property,
        why: `a spread may hold ${opts.names.join(', ')}`,
      });

      return true;
    }

    if (
      name !== undefined &&
      opts.names.includes(name) &&
      isShorthandPropertyAssignment(property)
    ) {
      ConfigQuantities.skip({
        pass,
        node: property,
        why: `${name} is a shorthand for a value written elsewhere`,
      });

      return true;
    }

    return false;
  }

  private static eventsOf(opts: { pass: IPass; events: Node[] }): void {
    const { pass } = opts;

    for (const events of opts.events) {
      if (isObjectLiteralExpression(events)) {
        ConfigQuantities.propertiesOf({ pass, events });
      }
    }
  }

  private static propertiesOf(opts: { pass: IPass; events: Node }): void {
    const { pass, events } = opts;

    if (!isObjectLiteralExpression(events)) {
      return;
    }

    for (const property of events.properties) {
      if (
        ConfigQuantities.isUnreadable({
          pass,
          property,
          names: ['maxSize', 'maxAgeDays', 'transports'],
        })
      ) {
        continue;
      }

      const name = ConfigQuantities.nameOf({ pass, property });

      if (name === 'maxSize') {
        ConfigQuantities.sizeOf({ pass, property });
      } else if (name === 'maxAgeDays') {
        ConfigQuantities.ageOf({ pass, property });
      } else if (name === 'transports') {
        ConfigQuantities.transportsOf({ pass, property });
      }
    }
  }

  private static sizeOf(opts: { pass: IPass; property: Node }): void {
    const { pass, property } = opts;
    const value = ConfigQuantities.valueOf({ pass, property });

    if (value === undefined || isObjectLiteralExpression(value)) {
      return;
    }

    const match = isStringLiteralLikeNode(value) ? SIZE_TEXT.exec(value.text.trim()) : null;

    if (match === null) {
      ConfigQuantities.skip({
        pass,
        node: property,
        why: 'maxSize is not a text such as 50MB written out',
      });

      return;
    }

    const written = `{ value: ${Number(match[1])}, unit: '${SIZE_UNITS[match[2].toUpperCase()]}' }`;

    ConfigQuantities.replace({
      pass,
      property,
      written: `maxSize: ${written}`,
      note: `maxSize ${value.getText(pass.source)} is ${written}`,
    });
  }

  private static ageOf(opts: { pass: IPass; property: Node }): void {
    const { pass, property } = opts;
    const days = ConfigQuantities.numberOf({ pass, property });

    if (days === undefined) {
      ConfigQuantities.skip({
        pass,
        node: property,
        why: 'maxAgeDays is not a number written out',
      });

      return;
    }

    const written = `{ value: ${days}, unit: '${DurationUnits.DAY}' }`;

    ConfigQuantities.replace({
      pass,
      property,
      written: `maxAge: ${written}`,
      note: `maxAgeDays ${days} is maxAge ${written}`,
    });
  }

  private static transportsOf(opts: { pass: IPass; property: Node }): void {
    const { pass, property } = opts;
    const list = ConfigQuantities.valueOf({ pass, property });

    if (list === undefined || !isArrayLiteralExpression(list)) {
      ConfigQuantities.skip({
        pass,
        node: property,
        why: 'transports is not a list written out (a list with no timeoutMs and no rotate.ms needs nothing)',
      });

      return;
    }

    for (const entry of list.elements) {
      if (isObjectLiteralExpression(entry)) {
        ConfigQuantities.entryOf({ pass, entry });
      } else {
        ConfigQuantities.skip({
          pass,
          node: entry,
          why: 'a transports entry is not an object written out',
        });
      }
    }
  }

  private static entryOf(opts: { pass: IPass; entry: Node }): void {
    const { pass, entry } = opts;

    if (!isObjectLiteralExpression(entry)) {
      return;
    }

    for (const property of entry.properties) {
      if (ConfigQuantities.isUnreadable({ pass, property, names: ['timeoutMs', 'rotate'] })) {
        continue;
      }

      const name = ConfigQuantities.nameOf({ pass, property });

      if (name === 'timeoutMs') {
        ConfigQuantities.timeoutOf({ pass, property });
      } else if (name === 'rotate') {
        ConfigQuantities.rotateOf({ pass, property });
      }
    }
  }

  private static timeoutOf(opts: { pass: IPass; property: Node }): void {
    const { pass, property } = opts;
    const milliseconds = ConfigQuantities.numberOf({ pass, property });

    if (milliseconds === undefined) {
      ConfigQuantities.skip({ pass, node: property, why: 'timeoutMs is not a number written out' });

      return;
    }

    ConfigQuantities.replace({
      pass,
      property,
      written: `timeout: ${ConfigQuantities.duration({ milliseconds, wholeUnit: 1000, unit: DurationUnits.SECOND })}`,
      note: `timeoutMs ${milliseconds} is timeout`,
    });
  }

  private static rotateOf(opts: { pass: IPass; property: Node }): void {
    const { pass, property } = opts;
    const value = ConfigQuantities.valueOf({ pass, property });

    if (value === undefined || !isObjectLiteralExpression(value)) {
      ConfigQuantities.skip({
        pass,
        node: property,
        why: 'rotate is not an object written out (it needs nothing when it has no ms)',
      });

      return;
    }

    for (const inner of value.properties) {
      if (ConfigQuantities.isUnreadable({ pass, property: inner, names: ['ms'] })) {
        continue;
      }

      if (ConfigQuantities.nameOf({ pass, property: inner }) === 'ms') {
        ConfigQuantities.rotateMsOf({ pass, property: inner });
      }
    }
  }

  private static rotateMsOf(opts: { pass: IPass; property: Node }): void {
    const { pass, property } = opts;
    const milliseconds = ConfigQuantities.numberOf({ pass, property });

    if (milliseconds === undefined) {
      ConfigQuantities.skip({ pass, node: property, why: 'rotate.ms is not a number written out' });

      return;
    }

    ConfigQuantities.replace({
      pass,
      property,
      written: `interval: ${ConfigQuantities.duration({ milliseconds, wholeUnit: 60_000, unit: DurationUnits.MINUTE })}`,
      note: `rotate.ms ${milliseconds} is rotate.interval`,
    });
  }
}
