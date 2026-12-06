import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Where the package sits under a project; its `base/hooks` folder marks the folder as the project of a guard. */
const HOOKS_FOLDER = join('node_modules', '@venizia', 'vulcan', 'base', 'hooks');
/** The manifest `vulcan project sync` writes: only a project has one, wherever the package is installed. */
const MANIFEST = join('.agents', 'local', 'vulcan.manifest.json');
/** The one folder a project may run its hooks from (`agent.hooksFolder`): its own package is the hooks', not the project's. */
const HOOKS_PROJECT_SUFFIX = join('.agents', 'guard');

export class GuardRoot {
  /**
   * The project: `CLAUDE_PROJECT_DIR` when the agent sets it, else the nearest folder at or above `cwd` that holds the manifest or has the package
   * installed (the package of the hooks folder `.agents/guard` does not count, so a project that installs VULCAN only there is found by its manifest),
   * else `cwd`. A folder with neither, inside another project, is that project.
   */
  static of(opts: { env: Record<string, string | undefined>; cwd: string | undefined }): string {
    const fromEnv = opts.env['CLAUDE_PROJECT_DIR'];

    if (fromEnv !== undefined && fromEnv !== '') {
      return fromEnv;
    }

    const start = opts.cwd ?? process.cwd();

    for (let directory = start; ; directory = dirname(directory)) {
      const isHooksFolder = directory.endsWith(HOOKS_PROJECT_SUFFIX);

      if (
        existsSync(join(directory, MANIFEST)) ||
        (!isHooksFolder && existsSync(join(directory, HOOKS_FOLDER)))
      ) {
        return directory;
      }

      if (dirname(directory) === directory) {
        return start;
      }
    }
  }
}
