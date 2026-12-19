import { isAbsolute, resolve } from 'node:path';
import { HOOKS_FOLDER } from '../../agents/hooks-folder.ts';
import { OutsidePaths } from '../outside-paths.ts';

const FLAGS =
  '( (--frozen-lockfile|--production|-p|--no-save|--ignore-scripts|--force|--verbose|--silent))*';

/** The commands that pass while the install is missing or out of step: they are how it is repaired (`bun install`, `vulcan project sync`). */
const SYNC = 'bun node_modules\\/\\.bin\\/vulcan project sync( --?[a-z][a-z-]*( [\\w./@-]+)?)*';

/** A path with its links followed; what does not exist is kept as text. */
const realOf = (path: string): string => {
  return OutsidePaths.realOf({ path }) ?? path;
};

export class GuardRepair {
  /**
   * The folder the hooks run from (`agent.hooksFolder`, `.agents/guard`) when the package at `installedAt` sits under its `node_modules` in `root`, whether installed flat or isolated, else `undefined`.
   * It reads where the guard runs from, never the manifest, which may be what is broken.
   */
  static folderOf(opts: { root: string; installedAt: string }): string | undefined {
    const folder = realOf(resolve(opts.root, HOOKS_FOLDER));

    return realOf(resolve(opts.installedAt)).startsWith(`${folder}/node_modules/`)
      ? HOOKS_FOLDER
      : undefined;
  }

  /**
   * Whether `command` is exactly a repair line and nothing else (no second command, no substitution). `bun install --cwd .agents/guard` is one only
   * where the guard runs from that folder under `root`, with the flags of the plain form.
   */
  static isRepair(opts: {
    command: string | undefined;
    root?: string | undefined;
    installedAt?: string | undefined;
    /** The folder the shell call runs in: `--cwd .agents/guard` is relative to it, so the line passes only when it is `root`. */
    cwd?: string | undefined;
  }): boolean {
    if (opts.command === undefined) {
      return false;
    }

    const isInRoot =
      opts.root !== undefined &&
      opts.cwd !== undefined &&
      isAbsolute(opts.cwd) &&
      realOf(opts.cwd) === realOf(resolve(opts.root));
    const folder =
      opts.root === undefined || !isInRoot
        ? undefined
        : GuardRepair.folderOf({
            root: opts.root,
            installedAt: opts.installedAt ?? import.meta.dir,
          });
    const cwd = folder === undefined ? '' : `( --cwd ${folder.replace(/[.]/g, '[.]')})?`;

    return new RegExp(`^\\s*(bun (install|i)${cwd}${FLAGS}|${SYNC})\\s*$`).test(opts.command);
  }
}
