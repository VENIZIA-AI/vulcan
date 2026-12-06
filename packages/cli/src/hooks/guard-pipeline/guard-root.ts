import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Where the package sits under a project; its `base/hooks` folder marks the folder as the project of a guard. */
const HOOKS_FOLDER = join('node_modules', '@venizia', 'vulcan', 'base', 'hooks');
/** The manifest `vulcan project sync` writes: only a project has one, wherever the package is installed (`agent.hooksFolder`). */
const MANIFEST = join('.agents', 'local', 'vulcan.manifest.json');

export class GuardRoot {
  /**
   * The project: `CLAUDE_PROJECT_DIR` when the agent sets it, else the nearest folder at or above `cwd` that holds the manifest, else the nearest
   * with the package installed, else `cwd`. The manifest comes first so a package installed under `agent.hooksFolder` is not mistaken for the project.
   */
  static of(opts: { env: Record<string, string | undefined>; cwd: string | undefined }): string {
    const fromEnv = opts.env['CLAUDE_PROJECT_DIR'];

    if (fromEnv !== undefined && fromEnv !== '') {
      return fromEnv;
    }

    const start = opts.cwd ?? process.cwd();

    return (
      GuardRoot.upFrom({ start, marker: MANIFEST }) ??
      GuardRoot.upFrom({ start, marker: HOOKS_FOLDER }) ??
      start
    );
  }

  private static upFrom(opts: { start: string; marker: string }): string | undefined {
    for (let directory = opts.start; ; directory = dirname(directory)) {
      if (existsSync(join(directory, opts.marker))) {
        return directory;
      }

      if (dirname(directory) === directory) {
        return undefined;
      }
    }
  }
}
