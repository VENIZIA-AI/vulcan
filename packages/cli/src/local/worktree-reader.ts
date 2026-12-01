import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { LocalConstants, LocalStates } from './constants.ts';
import { GitReader } from './git-reader.ts';
import { DirectoryUtility } from './utilities/directory.utility.ts';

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
    const entries = (log ?? '').split('\n').filter((line) => line.trim() !== '');

    return entries.length === 0
      ? undefined
      : entries.some((line) => !line.startsWith('branch: Created from'));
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

    for (const record of opts.output.split('\0\0')) {
      const fields = record.split('\0').filter((field) => field !== '');
      const path = fields.find((field) => field.startsWith('worktree '))?.slice('worktree '.length);
      const branch = fields
        .find((field) => field.startsWith('branch refs/heads/'))
        ?.slice('branch refs/heads/'.length);
      const head = fields
        .find((field) => /^HEAD [0-9a-f]{7,64}$/.test(field))
        ?.slice('HEAD '.length);

      if (path !== undefined) {
        const isLocked = fields.some((field) => field === 'locked' || field.startsWith('locked '));

        map.set(existsSync(path) ? realpathSync(path) : path, {
          branch,
          head,
          ...(isLocked ? { isLocked: true } : {}),
        });
      }
    }

    return map;
  }

  /** Whether a path is something a build or an install makes again, judged by the names in it. */
  private static isRebuildable(opts: { path: string }): boolean {
    const parts = opts.path.replace(/\/$/, '').split('/');

    return (
      parts.some((part) => LocalConstants.REBUILDABLE_DIRECTORIES.includes(part)) ||
      LocalConstants.REBUILDABLE_SUFFIXES.some((suffix) => (parts.at(-1) ?? '').endsWith(suffix))
    );
  }

  /**
   * The files under an ignored directory that are not rebuildable. git lists a directory whose every file is ignored
   * as one entry (`packages/`), so it is walked here, and a rebuildable folder (`node_modules`) is not entered. A
   * link is a file and is not followed. A directory too large to walk is reported whole.
   */
  private static walkIgnored(opts: {
    real: string;
    directory: string;
    budget: { left: number };
  }): string[] {
    const found: string[] = [];
    let names: string[];

    try {
      names = readdirSync(join(opts.real, opts.directory));
    } catch {
      return [opts.directory];
    }

    for (const name of names) {
      const path = `${opts.directory}${name}`;

      opts.budget.left -= 1;

      if (opts.budget.left < 0) {
        return [opts.directory];
      }

      if (WorktreeReader.isRebuildable({ path })) {
        continue;
      }

      if (DirectoryUtility.isReal({ path: join(opts.real, path) })) {
        found.push(...WorktreeReader.walkIgnored({ ...opts, directory: `${path}/` }));
      } else {
        found.push(path);
      }
    }

    return found;
  }

  /** Ignored files a worktree holds that no build or install makes again: `.env`, a local database, a key. */
  private static unrebuildableIgnored(opts: { real: string }): string[] | undefined {
    const listed = GitReader.run({
      cwd: opts.real,
      args: ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'],
    });

    if (listed === undefined) {
      return undefined;
    }

    const budget = { left: LocalConstants.IGNORED_WALK_LIMIT };

    // git can list a file and the directory that holds it both: each path is named once.
    return [
      ...new Set(
        listed
          .split('\n')
          .filter((line) => line !== '' && !WorktreeReader.isRebuildable({ path: line }))
          .flatMap((line) =>
            line.endsWith('/')
              ? WorktreeReader.walkIgnored({ real: opts.real, directory: line, budget })
              : [line],
          ),
      ),
    ];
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
        .filter((record) => record !== '')
        .every((record) => record.startsWith('H ') && !record.startsWith('H 160000 '))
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
      const removable = DirectoryUtility.isEmptyOrLink({ path: opts.real });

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
    const target = MERGE_TARGETS.find((candidate) =>
      GitReader.run({
        cwd: opts.root,
        args: ['branch', '--format=%(refname:short)', '--merged', ...candidate.args],
      })
        ?.split('\n')
        .map((line) => line.trim())
        .includes(branch),
    );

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
   * index holds no submodule or hidden file, and it has no untracked file and no ignored file a build cannot remake.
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
    const kept = (why: string): IVerdict => ({
      state: LocalStates.DIRTY,
      removable: false,
      registered: true,
      note: `${verdict.note}, but ${why}`,
    });

    if (found?.isLocked === true) {
      return { ...kept('git holds it locked'), state: verdict.state };
    }

    const head = found?.head;
    const isUnchanged =
      head !== undefined &&
      [[], ['--cached']].every(
        (side) =>
          GitReader.run({
            cwd: opts.real,
            args: ['diff', '--no-ext-diff', ...side, '--quiet', head],
          }) !== undefined,
      );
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
    const ignored = WorktreeReader.unrebuildableIgnored({ real: opts.real });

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
            : `${verdict.note}, but it holds ignored files that are not rebuildable: ${shown}${more > 0 ? ` and ${more} more` : ''}`,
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
