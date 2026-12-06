import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY, BaseDirectory } from '../../common/paths.ts';
import { SyncConstants } from './constants.ts';

/** Reading a path without following it: the link itself is what sync keeps or replaces. */
export class SyncLinks {
  /** Whether `path` is a symlink, a dangling one included; a missing path is not. */
  static isSymlink(opts: { path: string }): boolean {
    return lstatSync(opts.path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  }

  /**
   * Whether a link destination lies in the shipped skills (the stable copy under node_modules, or the package's own):
   * the links sync made, which it takes back when the skill is gone.
   */
  static isShippedSkillTarget(opts: { root: string; destination: string }): boolean {
    return [
      join(BaseDirectory.stableOf(opts), SyncConstants.SKILLS_DIRECTORY),
      join(BASE_DIRECTORY, SyncConstants.SKILLS_DIRECTORY),
    ].some((directory) => opts.destination.startsWith(`${directory}/`));
  }
}
