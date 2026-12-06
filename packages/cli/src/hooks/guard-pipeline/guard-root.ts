import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Where the package sits under a project; its `base/hooks` folder marks the folder as the project of a guard. */
const HOOKS_FOLDER = join('node_modules', '@venizia', 'vulcan', 'base', 'hooks');

export class GuardRoot {
  /** The project: `CLAUDE_PROJECT_DIR` when the agent sets it, else the nearest folder at or above `cwd` with the package installed, else `cwd`. */
  static of(opts: { env: Record<string, string | undefined>; cwd: string | undefined }): string {
    const fromEnv = opts.env['CLAUDE_PROJECT_DIR'];

    if (fromEnv !== undefined && fromEnv !== '') {
      return fromEnv;
    }

    const start = opts.cwd ?? process.cwd();

    for (let directory = start; ; directory = dirname(directory)) {
      if (existsSync(join(directory, HOOKS_FOLDER))) {
        return directory;
      }

      if (dirname(directory) === directory) {
        return start;
      }
    }
  }
}
