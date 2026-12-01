import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** The tarball one run of `bun pm pack --quiet` wrote. */
export class PackedTarball {
  /**
   * The path of the last `.tgz` name in `output`, read from `directory`; `undefined` when the output names none, the file
   * is not there or it is not directly in `directory` (a caller deletes it). Never chosen from the folder's listing: an
   * earlier run's tarball may be left in it.
   */
  static of(opts: { directory: string; output: string }): string | undefined {
    const name = opts.output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.endsWith('.tgz'))
      .at(-1);

    if (name === undefined) {
      return undefined;
    }

    const path = resolve(opts.directory, name);

    return dirname(path) === resolve(opts.directory) && existsSync(path) ? path : undefined;
  }
}
