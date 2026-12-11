import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { EventConstants } from './common/index.ts';
import { Fallback } from '../common/fallback.ts';
import { EventText } from './text.ts';

const GITDIR_LINE = /^gitdir:\s*(.+)$/m;
const HEAD_REF = /^ref:\s*refs\/heads\/(.+?)\s*$/m;
const HEAD_FULL_REF = /^ref:\s*(\S.*?)\s*$/m;
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const BRANCH_FLOW = new RegExp(`(?:^|/)(${EventConstants.FLOW_ID})(?=-|/|$)`);
/** Enough parents for a deep folder inside a project; the walk stops at the filesystem root anyway. */
const MAX_PARENTS = 40;

/** The flow a line of the log belongs to: `VULZ-<key>-<number>` (or the older `F-<number>`), from the writer, the first line of a message or the branch. */
export class EventFlow {
  static isValid(opts: { flow: string }): boolean {
    return EventConstants.FLOW_EXACT.test(opts.flow);
  }

  /** `Flow: <id>` in the first line of `text`. */
  static fromText(opts: { text: string }): string | undefined {
    const first = opts.text.split(/\r\n|\r|\n/).find((line) => line.trim() !== '') ?? '';

    return EventConstants.FLOW_LINE.exec(first)?.[1];
  }

  /** A flow id as a whole segment of a branch name: `feature/VULZ-ACME-12-events-log`. */
  static fromBranchName(opts: { branch: string }): string | undefined {
    return BRANCH_FLOW.exec(opts.branch)?.[1];
  }

  /**
   * The flow in the branch checked out at `cwd`. It reads `HEAD` itself, in the folder or in the folder a
   * linked worktree points to, because a hook cannot afford to start git. `undefined` when it cannot tell.
   */
  static fromBranch(opts: { cwd: string }): string | undefined {
    const branch = EventFlow.branchOf({ cwd: opts.cwd });

    return branch === undefined ? undefined : EventFlow.fromBranchName({ branch });
  }

  /** Whether a merge is in progress in the repository at `cwd` (`MERGE_HEAD` exists): a commit then concludes the merge and adds no new work. */
  static isMerging(opts: { cwd: string }): boolean {
    const gitdir = EventFlow.repositoryOf({ cwd: opts.cwd });

    return gitdir !== undefined && existsSync(join(gitdir, 'MERGE_HEAD'));
  }

  /**
   * The subject of the commit `sha` in the repository at `cwd`: the first line of its message, control characters taken out and
   * cut at `EventConstants.SUMMARY_MAX` with an ellipsis. The body and the trailers are never read. It reads the loose object
   * itself, as `commitOf` reads `HEAD`, because a hook cannot afford to start git; `undefined` when the commit is packed or unreadable.
   */
  static subjectOf(opts: { cwd: string; sha: string }): string | undefined {
    const gitdir = COMMIT_SHA.test(opts.sha)
      ? EventFlow.repositoryOf({ cwd: opts.cwd })
      : undefined;

    if (gitdir === undefined) {
      return undefined;
    }

    return Fallback.of({
      read: () => {
        const common = join(gitdir, 'commondir');
        const folders = existsSync(common)
          ? [gitdir, resolve(gitdir, readFileSync(common, 'utf8').trim())]
          : [gitdir];

        for (const folder of folders) {
          const file = join(folder, 'objects', opts.sha.slice(0, 2), opts.sha.slice(2));

          if (existsSync(file)) {
            // A loose object is a zlib stream: Bun inflates the deflate data behind its two header bytes.
            const object = new TextDecoder().decode(
              Bun.inflateSync(readFileSync(file).subarray(2)),
            );
            const body = object.indexOf('\n\n', object.indexOf('\0'));

            return object.startsWith('commit ') && body >= 0
              ? EventFlow.firstLineOf({ message: object.slice(body + 2) })
              : undefined;
          }
        }

        return undefined;
      },
      orElse: undefined,
    });
  }

  private static firstLineOf(opts: { message: string }): string | undefined {
    const first = opts.message.split(/\r\n|\r|\n/).find((line) => line.trim() !== '');

    if (first === undefined) {
      return undefined;
    }

    const flat = EventText.stripControl({ text: first }).replace(/\s+/g, ' ').trim();
    const letters = Array.from(flat);

    if (letters.length <= EventConstants.SUMMARY_MAX) {
      return flat === '' ? undefined : flat;
    }

    return `${letters
      .slice(0, EventConstants.SUMMARY_MAX - 1)
      .join('')
      .trimEnd()}${EventConstants.ELLIPSIS}`;
  }

  /**
   * The commit `HEAD` points to in the repository at `cwd`, as the full sha, read from the files like `fromBranch` (a hook
   * cannot afford to start git). It follows a branch to its loose ref, then to `packed-refs`, and in a linked worktree to the
   * common folder where the refs live. `undefined` when it cannot tell, such as a branch with no commit yet.
   */
  static commitOf(opts: { cwd: string }): string | undefined {
    const gitdir = EventFlow.repositoryOf({ cwd: opts.cwd });

    if (gitdir === undefined) {
      return undefined;
    }

    return Fallback.of({
      read: () => {
        const head = readFileSync(join(gitdir, 'HEAD'), 'utf8').trim();

        if (COMMIT_SHA.test(head)) {
          return head;
        }

        const name = HEAD_FULL_REF.exec(head)?.[1];

        if (name === undefined) {
          return undefined;
        }

        const common = join(gitdir, 'commondir');
        const folders = existsSync(common)
          ? [gitdir, resolve(gitdir, readFileSync(common, 'utf8').trim())]
          : [gitdir];

        for (const folder of folders) {
          const loose = join(folder, name);

          if (existsSync(loose)) {
            const sha = readFileSync(loose, 'utf8').trim();

            return COMMIT_SHA.test(sha) ? sha : undefined;
          }

          const packed = join(folder, 'packed-refs');

          if (existsSync(packed)) {
            const line = readFileSync(packed, 'utf8')
              .split(/\r?\n/)
              .find((entry) => entry.endsWith(` ${name}`));
            const sha = line?.split(' ')[0];

            if (sha !== undefined && COMMIT_SHA.test(sha)) {
              return sha;
            }
          }
        }

        return undefined;
      },
      orElse: undefined,
    });
  }

  private static branchOf(opts: { cwd: string }): string | undefined {
    const gitdir = EventFlow.repositoryOf({ cwd: opts.cwd });

    return gitdir === undefined ? undefined : EventFlow.headOf({ gitdir });
  }

  /** The git folder of the repository `cwd` is in, found by walking up from it; `undefined` when there is none. */
  private static repositoryOf(opts: { cwd: string }): string | undefined {
    let directory = resolve(opts.cwd);

    for (let step = 0; step < MAX_PARENTS; step++) {
      const gitdir = EventFlow.gitDirOf({ directory });

      if (gitdir !== undefined) {
        return gitdir;
      }

      const parent = dirname(directory);

      if (parent === directory) {
        return undefined;
      }

      directory = parent;
    }

    return undefined;
  }

  private static gitDirOf(opts: { directory: string }): string | undefined {
    const path = join(opts.directory, '.git');

    if (!existsSync(path)) {
      return undefined;
    }

    return Fallback.of({
      read: () => {
        if (statSync(path).isDirectory()) {
          return path;
        }

        const target = GITDIR_LINE.exec(readFileSync(path, 'utf8'))?.[1]?.trim();

        return target === undefined
          ? undefined
          : isAbsolute(target)
            ? target
            : resolve(opts.directory, target);
      },
      orElse: undefined,
    });
  }

  private static headOf(opts: { gitdir: string }): string | undefined {
    return Fallback.of({
      read: () => HEAD_REF.exec(readFileSync(join(opts.gitdir, 'HEAD'), 'utf8'))?.[1],
      orElse: undefined,
    });
  }
}
