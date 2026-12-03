import { OwnerProfile } from '../owner/profile.ts';
import { GitQueries } from '../hooks/git-queries.ts';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ProjectLayout, TextValue } from '../common/index.ts';
import { FallbackUtility } from '../common/utilities/fallback.utility.ts';
import { EventRetention } from '../events/retention.ts';
import { EventSettings } from '../events/settings.ts';
import { CleanScopes, LocalConstants, LocalStates } from './constants.ts';
import { LocalFormat } from './format.ts';
import { LocalScan } from './scan.ts';
import { WorktreeReader } from './worktree-reader.ts';
import type { ILocalEntry } from './common/index.ts';
import { DirectoryUtility } from './utilities/directory.utility.ts';

interface ICleanPlan {
  /** What the chosen scopes would remove. */
  remove: ILocalEntry[];
  /** In a chosen scope but not removable (an unmerged worktree, a worktree git could not read). */
  keep: ILocalEntry[];
}

const git = (opts: { cwd: string; args: string[] }): boolean =>
  spawnSync('git', opts.args, {
    cwd: opts.cwd,
    timeout: LocalConstants.GIT_TIMEOUT_MS,
    env: GitQueries.environment(),
  }).status === 0;

/**
 * Removes one day file of an event log kept outside the project. Only a plain file named `yyyy-mm-dd.jsonl`, directly
 * in the folder the project's settings name, is ever removed; anything else is refused.
 */
const removeSharedEvent = (opts: { root: string; entry: ILocalEntry }): string | undefined => {
  const { entry } = opts;

  try {
    if (
      entry.scope !== CleanScopes.EVENTS ||
      !EventRetention.isDayFile({ name: basename(entry.path) }) ||
      dirname(entry.path) !== EventSettings.dirOf({ root: opts.root }) ||
      !lstatSync(entry.path).isFile()
    ) {
      return 'refused: not a day file in the folder board.events.dir names';
    }

    unlinkSync(entry.path);

    return undefined;
  } catch (error) {
    return TextValue.messageOf({ error });
  }
};

/** Removes one entry. Only a path inside `.agents/local/` is touched, and a symlink is unlinked, never followed. */
const removeEntry = (opts: { root: string; entry: ILocalEntry }): string | undefined => {
  const { entry } = opts;

  if (entry.outside === true) {
    return removeSharedEvent({ root: opts.root, entry });
  }

  if (!LocalScan.isInside({ root: opts.root, path: entry.path })) {
    return 'refused: the path is not inside .agents/local/';
  }

  try {
    if (entry.isSymlink) {
      unlinkSync(entry.path);

      return undefined;
    }

    // The profile also holds this machine's keys: `clean --profile` resets the owner's answers like `vulcan profile reset`.
    if (entry.scope === CleanScopes.PROFILE) {
      OwnerProfile.reset({ root: opts.root });

      return undefined;
    }

    // A folder in worktrees/ that git does not list was found empty: removed only while it still is.
    if (entry.scope === CleanScopes.WORKTREES && !entry.registered) {
      rmdirSync(entry.path);

      return undefined;
    }

    // Git removes a registered worktree or nothing does: without `--force` it applies its own checks too.
    if (entry.registered) {
      return git({ cwd: opts.root, args: ['worktree', 'remove', entry.path] })
        ? undefined
        : 'git worktree remove failed';
    }

    if (existsSync(entry.path) && !lstatSync(entry.path).isSymbolicLink()) {
      rmSync(entry.path, { recursive: true, force: true });
    }

    return undefined;
  } catch (error) {
    return TextValue.messageOf({ error });
  }
};

/** Plans and runs the removal of old scratch files under `.agents/local`; used by `vulcan project clean` and the automatic clean. */
export class LocalClean {
  /**
   * Re-checks one entry's newest time and size after moving it aside. A writer that opened a path before the rename
   * can still write into what follows; closing that needs a lock shared with every writer, which VULCAN does not have.
   */
  private static recheckEntry(opts: {
    entry: ILocalEntry;
  }): { path: string; error?: undefined } | { path?: undefined; error: string } {
    const { entry } = opts;
    const moved = join(
      dirname(entry.path),
      `.${basename(entry.path)}${LocalConstants.REMOVING_SUFFIX}`,
    );

    if (FallbackUtility.of({ read: () => lstatSync(moved), otherwise: undefined }) !== undefined) {
      return { error: 'a .vulcan-removing leftover is in the way: kept' };
    }

    const restore = (error: string): { path?: undefined; error: string } => {
      const failed = FallbackUtility.of({
        read: () => {
          if (!existsSync(entry.path)) {
            renameSync(moved, entry.path);
          }

          return undefined;
        },
        otherwise: existsSync(moved)
          ? `the copy stayed at ${basename(moved)}: check it, then remove it by hand`
          : 'the item is gone',
      });

      return { error: failed === undefined ? error : `${error}; ${failed}` };
    };

    try {
      renameSync(entry.path, moved);
      const newestAt = LocalScan.newestModifiedAt({ path: moved });

      if (newestAt !== entry.newestAt || LocalScan.sizeOf({ path: moved }) !== entry.bytes) {
        return restore('changed since it was listed: kept');
      }
    } catch (error) {
      return restore(TextValue.messageOf({ error }));
    }

    return { path: moved };
  }

  /**
   * What the chosen scopes hold: what `clean` would remove and what it keeps, with the reason. An item of a scope that
   * goes stale (`tmp`, `clones`) that is not stale yet may belong to a live session: it is kept unless `includeFresh`
   * is set. An item a live session always uses (`tmp/claude-*`) is kept whatever the flags.
   */
  static plan(opts: {
    root: string;
    scopes: string[];
    now?: number;
    includeFresh?: boolean;
  }): ICleanPlan {
    const known = new Map<string, boolean>();
    const inScope = LocalScan.scan({ root: opts.root, now: opts.now })
      .filter((entry) => opts.scopes.includes(entry.scope))
      .map((entry) => LocalClean.keepRepository({ entry, known }))
      .map((entry) =>
        entry.removable && opts.includeFresh !== true && LocalClean.isFresh({ entry })
          ? {
              ...entry,
              removable: false,
              note: `fresh (${LocalFormat.formatAge({ ageMs: entry.ageMs })}): may be in use; --include-fresh removes it`,
            }
          : entry,
      );

    return {
      remove: inScope.filter((entry) => entry.removable),
      keep: inScope.filter((entry) => !entry.removable),
    };
  }

  /** A scratch entry whose own folder is a repository, or that holds one, stays, whatever the flags. */
  private static keepRepository(opts: {
    entry: ILocalEntry;
    known: Map<string, boolean>;
  }): ILocalEntry {
    const { entry } = opts;

    if (
      (entry.scope !== CleanScopes.TMP && entry.scope !== CleanScopes.CLONES) ||
      !entry.removable
    ) {
      return entry;
    }

    const reason = DirectoryUtility.isInRepository({ path: entry.path, known: opts.known })
      ? 'its folder is a repository, or cannot be read'
      : DirectoryUtility.holdsRepository({ path: entry.path })
        ? 'holds a repository, or is too large or unreadable to check'
        : undefined;

    return reason === undefined
      ? entry
      : { ...entry, removable: false, note: `${reason}: check it, then remove it by hand` };
  }

  /** An item of a scope that has a stale age, not past it yet. */
  private static isFresh(opts: { entry: ILocalEntry }): boolean {
    const { entry } = opts;

    return (
      ProjectLayout.LOCAL_LAYOUT.some(
        (layout) => layout.name === entry.scope && 'staleAfterDays' in layout,
      ) && entry.state !== LocalStates.STALE
    );
  }

  /** Re-checks one entry right before removal, so a change since the plan keeps it. */
  private static recheck(opts: {
    root: string;
    entry: ILocalEntry;
    registered: ReturnType<typeof WorktreeReader.registeredWorktrees>;
  }): {
    entry: ILocalEntry;
    error?: string;
  } {
    const { entry } = opts;

    if (
      entry.outside === true ||
      entry.isSymlink ||
      entry.scope === CleanScopes.PROFILE ||
      !LocalScan.isInside({ root: opts.root, path: entry.path })
    ) {
      return { entry };
    }

    if (entry.registered) {
      const real = FallbackUtility.of({
        read: () => realpathSync(entry.path),
        otherwise: undefined,
      });

      if (real === undefined) {
        return { entry };
      }

      const verdict = WorktreeReader.classify({
        root: opts.root,
        real,
        registered: opts.registered,
      });

      return verdict.removable
        ? { entry }
        : { entry, error: verdict.note || 'changed since it was listed: kept' };
    }

    if (entry.scope === CleanScopes.WORKTREES) {
      return { entry };
    }

    const moved = LocalClean.recheckEntry({ entry });

    return moved.error === undefined
      ? { entry: { ...entry, path: moved.path } }
      : { entry, error: moved.error };
  }

  /** Removes the plan's entries. Returns what went and what failed. */
  static run(opts: { root: string; plan: ICleanPlan }): {
    removed: ILocalEntry[];
    failed: { entry: ILocalEntry; error: string }[];
  } {
    const removed: ILocalEntry[] = [];
    const failed: { entry: ILocalEntry; error: string }[] = [];
    const registered = WorktreeReader.registeredWorktrees({ root: opts.root });

    for (const entry of opts.plan.remove) {
      const rechecked = LocalClean.recheck({ root: opts.root, entry, registered });
      const error = rechecked.error ?? removeEntry({ root: opts.root, entry: rechecked.entry });

      if (error === undefined) {
        removed.push(entry);
      } else {
        failed.push({ entry, error });
      }
    }

    return { removed, failed };
  }
}
