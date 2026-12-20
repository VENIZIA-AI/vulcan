import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { OutsidePaths } from '../outside-paths.ts';

/** Where the package sits under a project; its `base/hooks` folder marks the folder as the project of a guard. */
const HOOKS_FOLDER = join('node_modules', '@venizia', 'vulcan', 'base', 'hooks');

/** The manifest `vulcan project sync` writes: only a project has one, wherever the package is installed. */
const MANIFEST = join('.agents', 'local', 'vulcan.manifest.json');

/** The one folder a project may run its hooks from (`agent.hooksFolder`, `.agents/guard`): its own package is the hooks', not the project's. */
const isHooksProject = (opts: { directory: string }): boolean => {
  return basename(opts.directory) === 'guard' && basename(dirname(opts.directory)) === '.agents';
};

export class GuardRoot {
  /**
   * The project: `CLAUDE_PROJECT_DIR` when the agent sets it, else the nearest folder at or above `cwd` that holds the manifest; only when no folder up the
   * tree does, the nearest that has the package installed (never the hooks folder `.agents/guard`), else `cwd`. The manifest comes first so a package
   * installed in a sub-folder never moves the root off the project whose policy applies. The literal path is walked before the real one (links followed), so the project the session
   * sits in governs and a link out of it never drops its policy; a path that sits in no project but links into one uses that project.
   */
  static of(opts: { env: Record<string, string | undefined>; cwd: string | undefined }): string {
    const fromEnv = opts.env['CLAUDE_PROJECT_DIR'];

    if (fromEnv !== undefined && fromEnv !== '') {
      return fromEnv;
    }

    const literal = opts.cwd ?? process.cwd();
    const real = OutsidePaths.realOf({ path: literal }) ?? literal;

    const hasManifest = (directory: string): boolean => {
      return existsSync(join(directory, MANIFEST));
    };

    const hasPackage = (directory: string): boolean => {
      return !isHooksProject({ directory }) && existsSync(join(directory, HOOKS_FOLDER));
    };

    // The manifest first, over the literal path then the real one, so the session's own project governs and a link never loosens it; the package marker only after both.
    return (
      GuardRoot.walk({ start: literal, isMarked: hasManifest }) ??
      GuardRoot.walk({ start: real, isMarked: hasManifest }) ??
      GuardRoot.walk({ start: literal, isMarked: hasPackage }) ??
      GuardRoot.walk({ start: real, isMarked: hasPackage }) ??
      literal
    );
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
