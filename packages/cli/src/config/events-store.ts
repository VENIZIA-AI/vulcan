import {
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isStringLiteral,
} from 'typescript/ast';
import type { SourceFile } from 'typescript/ast';
import { EventConstants } from '../events/common/constants.ts';
import { CodemodConstants } from './common/index.ts';
import type { IFileChange, TCodemodResult } from './common/index.ts';
import { ConfigEventsUse } from './events-use.ts';
import { ConfigFormat } from './format.ts';

/**
 * The codemod `events-store`: `board.events.maxFiles` is gone, because the event log is one database whose rows go by age
 * and size; the codemod deletes the key from the config and from the modules of a split config. The files are read as text
 * and never run. It refuses a file as `events-use` does (an `events` not written out in the file, a spread, a computed key)
 * and writes nothing of it, and refuses a `board.events.dir` the same way: the folder is gone and its events are not moved. There is no `--reverse`: the value of a deleted key is not known.
 */
export class ConfigEventsStore {
  static readonly NAME = 'events-store';

  static async run(opts: {
    root: string;
    /** The text of a file by path relative to `root`, or `undefined` when it is not there. */
    read: (path: string) => string | undefined;
  }): Promise<TCodemodResult> {
    const changes: IFileChange[] = [];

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
          return ConfigEventsStore.rangesOf({ source, path, text, read: opts.read });
        },
      });

      if ('reason' in found) {
        return { ok: false, reason: found.reason };
      }

      const { ranges } = found;

      if (ranges.length === 0) {
        continue;
      }

      changes.push({
        path,
        text: [...ranges]
          .sort((left, right) => {
            return right.start - left.start;
          })
          .reduce((result, range) => {
            return `${result.slice(0, range.start)}${result.slice(range.end)}`;
          }, text),
      });
    }

    return {
      ok: true,
      changes,
      notes:
        changes.length === 0
          ? ['no board.events.maxFiles to delete: nothing to do']
          : changes.map(({ path }) => {
              return `${path}: board.events.maxFiles is deleted`;
            }),
    };
  }

  /** The ranges of the `maxFiles` keys of a file, or the refusal of a file it cannot change. */
  private static rangesOf(opts: {
    source: SourceFile;
    path: string;
    text: string;
    read: (path: string) => string | undefined;
  }): { ranges: { start: number; end: number }[] } | { reason: string } {
    const { source, path, text } = opts;
    const found = ConfigEventsUse.eventObjectsOf({
      source,
      path,
      isConfig: path === CodemodConstants.CONFIG_PATH,
      read: opts.read,
    });

    if ('reason' in found) {
      return { reason: found.reason };
    }

    for (const events of found.events) {
      const named = (name: string) => {
        return isObjectLiteralExpression(events)
          ? events.properties.find((property) => {
              return (
                (isPropertyAssignment(property) || isShorthandPropertyAssignment(property)) &&
                (isIdentifier(property.name) || isStringLiteral(property.name)) &&
                property.name.text === name
              );
            })
          : undefined;
      };

      const dir = named('dir');
      const shorthand = named('maxFiles');

      const line = (position: number): number => {
        return source.getLineAndCharacterOfPosition(position).line + 1;
      };

      if (dir !== undefined) {
        return {
          reason: `${path}:${line(dir.getStart(source))}: board.events.dir is gone (${EventConstants.DIR_GONE}): copy \`<dir>/.flow-ids\` into .agents/local/events/ so the flow numbers go on, delete the key by hand, then run this again; the events of that folder are not moved, so nothing of the file is changed`,
        };
      }

      if (shorthand !== undefined && isShorthandPropertyAssignment(shorthand)) {
        return {
          reason: `${path}:${line(shorthand.getStart(source))}: maxFiles is a shorthand for a value written elsewhere: delete it by hand, then run this again, so nothing of the file is changed`,
        };
      }
    }

    const ranges = found.events.flatMap((events) => {
      return isObjectLiteralExpression(events)
        ? events.properties
            .filter((property) => {
              return (
                isPropertyAssignment(property) &&
                (isIdentifier(property.name) || isStringLiteral(property.name)) &&
                property.name.text === 'maxFiles'
              );
            })
            .map((property) => {
              return ConfigEventsStore.rangeOf({
                text,
                start: property.getStart(source),
                end: property.getEnd(),
              });
            })
        : [];
    });

    return { ranges };
  }

  /** The key, its comma and, when it stands alone on its line, the line. */
  private static rangeOf(opts: { text: string; start: number; end: number }): {
    start: number;
    end: number;
  } {
    const { text } = opts;
    let { start, end } = opts;

    if (text[end] === ',') {
      end += 1;
    }

    const lineStart = text.lastIndexOf('\n', start - 1) + 1;
    const lineEnd = text.indexOf('\n', end);
    const isAlone =
      text.slice(lineStart, start).trim() === '' &&
      lineEnd !== -1 &&
      text.slice(end, lineEnd).trim() === '';

    if (isAlone) {
      start = lineStart;
      end = lineEnd + 1;
    } else if (text[end] === ' ' && text[start - 1] === ' ') {
      end += 1;
    }

    return { start, end };
  }
}
