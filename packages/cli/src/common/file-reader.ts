import { StderrLogger } from '@venizia/vulcan-okf';
import { existsSync, readFileSync } from 'node:fs';
import { RecordValue } from './record.ts';
import { FallbackUtility } from './utilities/fallback.utility.ts';
import { TextValue } from './text.ts';

export class ProjectFileReader {
  /** The text of a file, empty when there is none. */
  static text(opts: { file: string }): string {
    return existsSync(opts.file) ? readFileSync(opts.file, 'utf8') : '';
  }

  /** The object a JSON file holds; undefined, silently, when it cannot be read or holds anything else. */
  static jsonObject(opts: { file: string }): Record<string, unknown> | undefined {
    return FallbackUtility.of({
      read: () => {
        const value: unknown = JSON.parse(readFileSync(opts.file, 'utf8'));

        return RecordValue.isRecord(value) ? value : undefined;
      },
      otherwise: undefined,
    });
  }

  /**
   * What a JSON file holds, its shape not checked; undefined when there is no file, and when it cannot be
   * parsed, which is also noted on stderr, with `note` after the file name.
   */
  static loggedJson<TValue = Record<string, unknown>>(opts: {
    file: string;
    note?: string;
  }): TValue | undefined {
    if (!existsSync(opts.file)) {
      return undefined;
    }

    try {
      const value: TValue = JSON.parse(readFileSync(opts.file, 'utf8'));

      return value;
    } catch (error) {
      const note = opts.note === undefined ? '' : ` ${opts.note}`;

      StderrLogger.note(
        `[ProjectFileReader.loggedJson] ${opts.file}${note} | ${TextValue.messageOf({ error })}`,
      );

      return undefined;
    }
  }
}
