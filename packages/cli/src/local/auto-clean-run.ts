import { EventRetention } from '../events/retention.ts';
import { EventSettings } from '../events/settings.ts';
import { LocalAutoClean } from './auto-clean.ts';
import { LocalClean } from './clean.ts';
import { CleanScopes, LocalStates } from './constants.ts';
import { LocalScan } from './scan.ts';
import { Directories } from './directories.ts';
import { TrackedEntries } from './tracked-entries.ts';

/**
 * What the automatic clean removes by itself: old tmp items, shipped release candidates and event rows past the limits.
 * A tmp item or a release candidate that is or holds a file git tracks is kept, and so is one that might (`TrackedEntries`).
 */
export class AutoCleanRun {
  /**
   * Removes: `tmp/` entries past their days and browser leftovers an hour old (scope `tmp`, state stale), release
   * candidates whose version is tagged (state shipped), and event rows past the limits of `events` (a run that removed rows counts as one file). A worktree
   * or a clone in `clones/` is never scanned, let alone removed: those stay with `vulcan project clean --yes` and the warnings of `vulcan project doctor`.
   * Writes the stamp with what went, for the next session to say once.
   */
  static run(opts: { root: string; now?: number }): { files: number; bytes: number } {
    const now = opts.now ?? Date.now();
    const scanned = LocalScan.scan({
      root: opts.root,
      now,
      only: [CleanScopes.TMP, CleanScopes.RELEASE_CANDIDATES],
    });
    // An entry whose own folder is a repository, or that holds one (a clone, a worktree, a bare one), stays.
    const known = new Map<string, boolean>();
    const tracked = new Map<string, ReadonlySet<string> | null>();
    const remove = scanned.filter((entry) => {
      return (
        entry.removable &&
        (entry.state === LocalStates.STALE || entry.state === LocalStates.SHIPPED) &&
        !Directories.isInRepository({ path: entry.path, known }) &&
        !Directories.holdsRepository({ path: entry.path }) &&
        !TrackedEntries.mightBeTracked({ path: entry.path, known: tracked })
      );
    });
    const ran = LocalClean.run({ root: opts.root, plan: { remove, keep: [] } });
    let files = ran.removed.length;
    let bytes = ran.removed.reduce((sum, entry) => {
      return sum + entry.bytes;
    }, 0);
    const settings = EventSettings.read({ root: opts.root });

    if (EventRetention.isActive({ settings })) {
      const events = EventRetention.run({
        root: opts.root,
        limits: EventRetention.limitsOf({ settings }),
        now,
      });

      files += events.rows > 0 ? 1 : 0;
      bytes += events.bytes;
    }

    const previous = LocalAutoClean.readStamp({ root: opts.root });

    LocalAutoClean.writeStamp({
      root: opts.root,
      stamp: {
        day: previous?.day ?? LocalAutoClean.dayOf({ time: now }),
        startedAt: previous?.startedAt ?? new Date(now).toISOString(),
        removedFiles: files,
        removedBytes: bytes,
        reported: false,
      },
    });

    return { files, bytes };
  }
}
