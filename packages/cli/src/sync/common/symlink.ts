import { existsSync, lstatSync, readdirSync } from 'node:fs';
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
    ].some((directory) => {
      return opts.destination.startsWith(`${directory}/`);
    });
  }

  /** The skill folders (a folder holding SKILL.md) of `directory`, sorted; none when the folder is missing, a file or not readable. */
  static skillDirectoriesIn(opts: { directory: string }): string[] {
    if (!existsSync(opts.directory)) {
      return [];
    }

    try {
      return (
        readdirSync(opts.directory, { withFileTypes: true })
          .filter((entry) => {
            return (
              entry.isDirectory() &&
              existsSync(join(opts.directory, entry.name, SyncConstants.SKILL_FILE))
            );
          })
          .map((entry) => {
            return join(opts.directory, entry.name);
          })
          // readdir order is the filesystem's: the plan lists skills by name, the same on every machine.
          .sort()
      );
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';

      // A skills folder that is a file or not readable has no skills to link; doctor reports the folder itself.
      if (code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM') {
        return [];
      }

      throw error;
    }
  }
}
