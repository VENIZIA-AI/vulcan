import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { FallbackUtility } from '../../common/utilities/fallback.utility.ts';
import { GitQueries } from '../../hooks/git-queries.ts';
import { LocalConstants } from '../constants.ts';

/** Which items of a folder git tracks, for a removal that must never take a tracked file. Every doubt answers "keep". */
export class TrackedEntriesUtility {
  /**
   * Whether git lists `path` or a file under it, or might. The repository asked is the one of the nearest `.git` entry at or
   * above the real folder of `path`, and only when git, asked in that folder, names the entry's folder as the top. With no
   * `.git` entry up to the top, nothing can be tracked only when git names no repository either. A repository that lists
   * nothing keeps everything. `known` holds the answers of one run, one for each folder. `lookUp` throws as `lstat` does
   * when an entry cannot be found or read.
   *
   * Not seen: a work tree whose git folder is set elsewhere with no `.git` entry; files an outer repository tracks below a
   * repository nested in it; a damaged `.git` folder under an outer repository whose `core.worktree` names that very
   * folder; a bind mount inside an entry; a few rare forms of a letter that a file system takes as one.
   */
  static mightBeTracked(opts: {
    path: string;
    /** For each folder asked: the names git tracks something under; `null` when anything there might be tracked. */
    known: Map<string, ReadonlySet<string> | null>;
    lookUp?: (path: string) => void;
  }): boolean {
    const folder = dirname(opts.path);
    let names = opts.known.get(folder);

    if (names === undefined) {
      names = FallbackUtility.of({
        read: () => TrackedEntriesUtility.namesIn({ folder, lookUp: opts.lookUp ?? lstatSync }),
        otherwise: null,
      });
      opts.known.set(folder, names);
    }

    return (
      names === null || names.has(TrackedEntriesUtility.comparable({ path: basename(opts.path) }))
    );
  }

  private static namesIn(opts: {
    folder: string;
    lookUp: (path: string) => void;
  }): ReadonlySet<string> | null {
    const real = realpathSync(opts.folder);
    const top = TrackedEntriesUtility.nearestWithGit({ folder: real, lookUp: opts.lookUp });
    // Asked from the folder itself: a repository can sit on the way with no `.git` entry (its files directly in a folder).
    const named = GitQueries.run({ cwd: real, args: ['rev-parse', '--show-toplevel'], raw: true });

    if (top === undefined) {
      return named === undefined ? new Set() : null;
    }

    // A damaged `.git`, `core.bare` or `core.worktree` make git answer for another folder, or not at all.
    const answer = named?.replace(/\n$/, '');

    if (answer === undefined || !isAbsolute(answer) || realpathSync(answer) !== realpathSync(top)) {
      return null;
    }

    // The whole index, with no path filter: git matches a path letter for letter, a file system may not.
    const listed = GitQueries.run({
      cwd: top,
      args: ['ls-files', '-z'],
      raw: true,
      maxBuffer: LocalConstants.GIT_MAX_BYTES,
    });

    // An empty list is no answer either: git succeeds with nothing listed when its index is gone.
    if (listed === undefined || !listed.endsWith('\0')) {
      return null;
    }

    const inside = TrackedEntriesUtility.comparable({
      path: relative(top, real).split(sep).join('/'),
    });
    const prefix = inside === '' ? '' : `${inside}/`;

    return new Set(
      listed
        .split('\0')
        .map((path) => TrackedEntriesUtility.comparable({ path }))
        .filter((path) => path !== '' && path.startsWith(prefix))
        .map((path) => path.slice(prefix.length).split('/')[0]),
    );
  }

  /** The nearest folder at or above `folder` that has a `.git` entry. A look-up that fails other than "not there" throws. */
  private static nearestWithGit(opts: {
    folder: string;
    lookUp: (path: string) => void;
  }): string | undefined {
    for (let current = opts.folder; ; current = dirname(current)) {
      try {
        opts.lookUp(join(current, '.git'));

        return current;
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
          throw error;
        }
      }

      if (dirname(current) === current) {
        return undefined;
      }
    }
  }

  /** A file system may ignore letter case or the Unicode form of a name: paths that differ only so are taken as one. */
  private static comparable(opts: { path: string }): string {
    return opts.path.normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC');
  }
}
