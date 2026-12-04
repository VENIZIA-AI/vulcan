import { lstatSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Fallback } from '../../common/fallback.ts';

/** The entries git keeps at the top of a repository that has no work tree, whatever its folder is called. */
const BARE_REPOSITORY_ENTRIES = ['HEAD', 'objects', 'refs'];

/** Questions about a folder on the disk. */
export class DirectoryUtility {
  /** How many entries are looked at before a tree counts as holding a repository. */
  static readonly LOOK_LIMIT = 20_000;

  /** Whether the names at the top of one folder are a repository's: a `.git` entry, or a bare one's three. */
  private static isRepository(opts: { names: string[] }): boolean {
    return (
      opts.names.includes('.git') ||
      BARE_REPOSITORY_ENTRIES.every((entry) => opts.names.includes(entry))
    );
  }

  /**
   * Whether the folder `path` sits in looks like a repository itself; one that cannot be read counts as one. `known`
   * holds the answers of one plan or run, so each folder is listed once; an older answer could miss a new repository.
   */
  static isInRepository(opts: { path: string; known: Map<string, boolean> }): boolean {
    const folder = dirname(opts.path);
    const answer =
      opts.known.get(folder) ??
      Fallback.of({
        read: () => DirectoryUtility.isRepository({ names: readdirSync(folder) }),
        orElse: true,
      });

    opts.known.set(folder, answer);

    return answer;
  }

  /**
   * Whether the folder `path`, or one under it outside `node_modules`, looks like a repository. A link is not
   * followed. A tree over the limit, or one that cannot be read, counts as holding one.
   */
  static holdsRepository(opts: { path: string; budget?: { left: number } }): boolean {
    const budget = opts.budget ?? { left: DirectoryUtility.LOOK_LIMIT };

    // What cannot be read cannot be judged: it stays. A read can fail for more than a missing entry (EACCES, ENOTDIR).
    return Fallback.of({
      read: () => {
        if (!lstatSync(opts.path).isDirectory()) {
          return false;
        }

        const names = readdirSync(opts.path);

        if (DirectoryUtility.isRepository({ names })) {
          return true;
        }

        for (const name of names) {
          budget.left -= 1;

          if (budget.left < 0) {
            return true;
          }

          if (
            name !== 'node_modules' &&
            DirectoryUtility.holdsRepository({ path: join(opts.path, name), budget })
          ) {
            return true;
          }
        }

        return false;
      },
      orElse: true,
    });
  }

  /** An empty folder or a link. One that cannot be read is neither. */
  static isEmptyOrLink(opts: { path: string }): boolean {
    const stat = lstatSync(opts.path, { throwIfNoEntry: false });

    if (stat?.isSymbolicLink() === true) {
      return true;
    }

    if (stat?.isDirectory() !== true) {
      return false;
    }

    return Fallback.of({ read: () => readdirSync(opts.path).length === 0, orElse: false });
  }

  /** A directory that is really one: not a link, not a file. */
  static isReal(opts: { path: string }): boolean {
    return Fallback.of({
      read: () => {
        const stat = lstatSync(opts.path);

        return stat.isDirectory() && !stat.isSymbolicLink();
      },
      orElse: false,
    });
  }
}
