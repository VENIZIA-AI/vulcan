import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** Where the package sits under a project; its `base/hooks` folder marks the folder as the project of a guard. */
const HOOKS_FOLDER = join('node_modules', '@venizia', 'vulcan', 'base', 'hooks');
/** The manifest `vulcan project sync` writes: only a project has one, wherever the package is installed. */
const MANIFEST = join('.agents', 'local', 'vulcan.manifest.json');

/** The one folder a project may run its hooks from (`agent.hooksFolder`, `.agents/guard`): its own package is the hooks', not the project's. */
const isHooksProject = (opts: { directory: string }): boolean =>
  basename(opts.directory) === 'guard' && basename(dirname(opts.directory)) === '.agents';

export class GuardRoot {
  /**
   * The project: `CLAUDE_PROJECT_DIR` when the agent sets it, else the nearest folder at or above `cwd` that holds the manifest; only when no folder up the
   * tree does, the nearest that has the package installed (never the hooks folder `.agents/guard`), else `cwd`. The manifest comes first so a package
   * installed in a sub-folder never moves the root off the project whose policy applies. A folder with neither, inside another project, is that project.
   */
  static of(opts: { env: Record<string, string | undefined>; cwd: string | undefined }): string {
    const fromEnv = opts.env['CLAUDE_PROJECT_DIR'];

    if (fromEnv !== undefined && fromEnv !== '') {
      return fromEnv;
    }

    const start = GuardRoot.realOf({ path: opts.cwd ?? process.cwd() });

    return (
      GuardRoot.walk({ start, isMarked: (directory) => existsSync(join(directory, MANIFEST)) }) ??
      GuardRoot.walk({
        start,
        isMarked: (directory) =>
          !isHooksProject({ directory }) && existsSync(join(directory, HOOKS_FOLDER)),
      }) ??
      start
    );
  }

  /**
   * The folder with its links followed: the walk up climbs a link's own path while the manifest check follows the link, so a `cwd` that is a link
   * into another project would find the wrong one. A folder that is gone is its nearest existing ancestor, so the walk still starts inside the tree.
   */
  private static realOf(opts: { path: string }): string {
    for (let directory = opts.path; ; directory = dirname(directory)) {
      if (existsSync(directory)) {
        return join(realpathSync(directory), opts.path.slice(directory.length));
      }

      if (dirname(directory) === directory) {
        return opts.path;
      }
    }
  }

  private static walk(opts: {
    start: string;
    isMarked: (directory: string) => boolean;
  }): string | undefined {
    for (let directory = opts.start; ; directory = dirname(directory)) {
      if (opts.isMarked(directory)) {
        return directory;
      }

      if (dirname(directory) === directory) {
        return undefined;
      }
    }
  }
}
