import { existsSync, realpathSync } from 'node:fs';
import { LocalConstants, LocalStates } from './constants.ts';
import { GitReader } from './git-reader.ts';
import { Directories } from './directories.ts';

interface IRegistered {
  /** `undefined` for a detached HEAD. */
  branch: string | undefined;
  /** The commit the worktree is at, as git last recorded it. */
  head: string | undefined;
  /** Set by `git worktree lock`, with a reason or without. */
  isLocked?: true;
}

/** What the history of a branch says about its own work. */
class BranchHistory {
  /**
   * Whether anything was ever committed on the branch: `false` when its reflog holds only its creation (a new
   * branch has the commit of the branch it came from, which is why `--merged` calls it merged), `undefined`
   * when there is no reflog to read (the branch is then judged by `--merged` alone).
   */
  static hasOwnCommits(opts: { root: string; branch: string }): boolean | undefined {
    const log = GitReader.run({
      cwd: opts.root,
      args: ['reflog', 'show', '--format=%gs', `refs/heads/${opts.branch}`, '--'],
    });
    const entries = (log ?? '').split('\n').filter((line) => {
      return line.trim() !== '';
    });

    return entries.length === 0
      ? undefined
      : entries.some((line) => {
          return !line.startsWith('branch: Created from');
        });
  }
}

/** Where a merged branch may have gone: the checked-out branch of the root, then develop, then the default branch of origin. */
const MERGE_TARGETS = [
  { label: 'the branch checked out at the project root', args: [] },
  { label: 'origin/develop', args: ['origin/develop'] },
  { label: 'the default branch of origin', args: ['origin/HEAD'] },
];

/** The worktrees git lists, and whether one under `.agents/local/worktrees/` may be removed. */
export class WorktreeReader {
  /** The registered worktrees of the repository at `root`; `undefined` when git cannot list them. */
  static registeredWorktrees(opts: { root: string }): Map<string, IRegistered> | undefined {
    const listed = GitReader.run({
      cwd: opts.root,
      args: ['worktree', 'list', '--porcelain', '-z'],
    });

    return listed === undefined ? undefined : WorktreeReader.parseWorktreeList({ output: listed });
  }

  /**
   * The output of `git worktree list --porcelain -z`: records end with an extra NUL and fields are NUL
   * separated, so a path with a line break or odd characters is read whole.
   */
  static parseWorktreeList(opts: { output: string }): Map<string, IRegistered> {
    const map = new Map<string, IRegistered>();

    const records = opts.output.split('\0\0');

    for (const record of records) {
      const fields = record.split('\0').filter((field) => {
        return field !== '';
      });
      const path = fields
        .find((field) => {
          return field.startsWith('worktree ');
        })
        ?.slice('worktree '.length);
      const branch = fields
        .find((field) => {
          return field.startsWith('branch refs/heads/');
        })
        ?.slice('branch refs/heads/'.length);
      const head = fields
        .find((field) => {
          return /^HEAD [0-9a-f]{7,64}$/.test(field);
        })
        ?.slice('HEAD '.length);

      if (path !== undefined) {
        const isLocked = fields.some((field) => {
          return field === 'locked' || field.startsWith('locked ');
        });

        map.set(existsSync(path) ? realpathSync(path) : path, {
          branch,
          head,
          ...(isLocked ? { isLocked: true } : {}),
        });
      }
    }

    return map;
  }

  /** The ignored entries git lists. A directory whose every file is ignored is named once, with a trailing slash. */
  private static ignoredFilesOf(opts: { real: string }): string[] | undefined {
    const listed = GitReader.run({
      cwd: opts.real,
      args: ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'],
    });

    return listed === undefined
      ? undefined
      : listed.split('\n').filter((line) => {
          return line !== '';
        });
  }

  /**
   * Whether every index entry is a plain cached file: `ls-files --stage -v` tags those `H`, writes another letter
   * for skip-worktree and a small one for assume-unchanged, and gives a submodule the mode 160000.
   */
  private static hasPlainIndex(opts: { real: string }): boolean {
    const listed = GitReader.run({ cwd: opts.real, args: ['ls-files', '--stage', '-v', '-z'] });

    return (
      listed !== undefined &&
      listed
        .split('\0')
        .filter((record) => {
          return record !== '';
        })
        .every((record) => {
          return record.startsWith('H ') && !record.startsWith('H 160000 ');
        })
    );
  }

  private static classifyBranch(opts: {
    root: string;
    real: string;
    registered: Map<string, IRegistered> | undefined;
  }): IVerdict {
    if (opts.registered === undefined) {
      return {
        state: LocalStates.UNKNOWN,
        removable: false,
        registered: false,
        note: 'git could not list worktrees',
      };
    }

    const found = opts.registered.get(opts.real);

    if (found === undefined) {
      const removable = Directories.isEmptyOrLink({ path: opts.real });

      return {
        state: LocalStates.ORPHAN,
        removable,
        registered: false,
        note: removable
          ? 'not a registered worktree'
          : 'not a registered worktree, and not an empty folder: check it, then remove it by hand',
      };
    }

    const { branch } = found;

    if (branch === undefined) {
      return {
        state: LocalStates.UNMERGED,
        removable: false,
        registered: true,
        note: 'detached HEAD',
      };
    }

    if (
      GitReader.run({
        cwd: opts.root,
        args: ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
      }) === undefined
    ) {
      return {
        state: LocalStates.GONE,
        removable: false,
        registered: true,
        note: `branch ${branch} is gone: git cannot tell whether it holds work found nowhere else; check it, then remove it by hand`,
      };
    }

    // Merged into the branch checked out at the root, or into develop or the default branch of origin.
    const target = MERGE_TARGETS.find((candidate) => {
      return GitReader.run({
        cwd: opts.root,
        args: ['branch', '--format=%(refname:short)', '--merged', ...candidate.args],
      })
        ?.split('\n')
        .map((line) => {
          return line.trim();
        })
        .includes(branch);
    });

    if (
      target !== undefined &&
      BranchHistory.hasOwnCommits({ root: opts.root, branch }) === false
    ) {
      return {
        state: LocalStates.UNMERGED,
        removable: false,
        registered: true,
        note: `branch ${branch} has no commits of its own yet`,
      };
    }

    if (target !== undefined) {
      return {
        state: LocalStates.MERGED,
        removable: true,
        registered: true,
        note: `branch ${branch} is merged into ${target.label}`,
      };
    }

    return {
      state: LocalStates.UNMERGED,
      removable: false,
      registered: true,
      note: `branch ${branch} is not merged`,
    };
  }

  /**
   * A merged worktree is removable only when it is not locked, its files and its index equal the recorded commit, its
   * index holds no submodule or hidden file, and it has no untracked file and no ignored file.
   */
  static classify(opts: {
    root: string;
    real: string;
    registered: Map<string, IRegistered> | undefined;
  }): IVerdict {
    const verdict = WorktreeReader.classifyBranch(opts);

    if (!verdict.registered || !verdict.removable) {
      return verdict;
    }

    const found = opts.registered?.get(opts.real);

    const kept = (why: string): IVerdict => {
      return {
        state: LocalStates.DIRTY,
        removable: false,
        registered: true,
        note: `${verdict.note}, but ${why}`,
      };
    };

    if (found?.isLocked === true) {
      return { ...kept('git holds it locked'), state: verdict.state };
    }

    const head = found?.head;
    const isUnchanged =
      head !== undefined &&
      [[], ['--cached']].every((side) => {
        return (
          GitReader.run({
            cwd: opts.real,
            args: ['diff', '--no-ext-diff', ...side, '--quiet', head],
          }) !== undefined
        );
      });
    const untracked = GitReader.run({
      cwd: opts.real,
      args: ['ls-files', '--others', '--exclude-standard'],
    });

    // Compared as git wrote it: a file name can be spaces only.
    if (!isUnchanged || untracked !== '') {
      return kept('it has uncommitted or untracked files');
    }

    if (!WorktreeReader.hasPlainIndex({ real: opts.real })) {
      return kept(
        'its index cannot be listed, or holds a submodule or a file git is told not to look at',
      );
    }

    // `git worktree remove` deletes ignored files too: a `.env` or a local database would go with it.
    const ignored = WorktreeReader.ignoredFilesOf({ real: opts.real });

    if (ignored === undefined || ignored.length > 0) {
      const shown = (ignored ?? []).slice(0, LocalConstants.NOTE_FILES).join(', ');
      const more = Math.max(0, (ignored ?? []).length - LocalConstants.NOTE_FILES);

      return {
        state: LocalStates.DIRTY,
        removable: false,
        registered: true,
        note:
          ignored === undefined
            ? `${verdict.note}, but git could not list its ignored files`
            : `${verdict.note}, but it holds ignored files: ${shown}${more > 0 ? ` and ${more} more` : ''}; remove it by hand once checked`,
      };
    }

    return verdict;
  }
}

interface IVerdict {
  state: string;
  removable: boolean;
  registered: boolean;
  note: string;
}
