import { EventRetention } from '../events/retention.ts';
import { EventSettings } from '../events/settings.ts';
import { LocalAutoClean } from './auto-clean.ts';
import { LocalClean } from './clean.ts';
import { CleanScopes, LocalStates } from './constants.ts';
import { LocalScan } from './scan.ts';
import { EventLog } from '../events/log.ts';
import { DirectoryUtility } from './utilities/directory.utility.ts';
import { TrackedEntriesUtility } from './utilities/tracked-entries.utility.ts';

/**
 * What the automatic clean removes by itself: old tmp items, shipped release candidates and event files past the limits.
 * A tmp item or a release candidate that is or holds a file git tracks is kept, and so is one that might (`TrackedEntriesUtility`).
 */
export class AutoCleanRun {
  /**
   * Removes: `tmp/` entries past their days and browser leftovers an hour old (scope `tmp`, state stale), release
   * candidates whose version is tagged (state shipped), and event day files past the limits of `events`. A worktree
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
    const remove = scanned.filter(
      (entry) =>
        entry.removable &&
        (entry.state === LocalStates.STALE || entry.state === LocalStates.SHIPPED) &&
        !DirectoryUtility.isInRepository({ path: entry.path, known }) &&
        !DirectoryUtility.holdsRepository({ path: entry.path }) &&
        !TrackedEntriesUtility.mightBeTracked({ path: entry.path, known: tracked }),
    );
    const ran = LocalClean.run({ root: opts.root, plan: { remove, keep: [] } });
    let files = ran.removed.length;
    let bytes = ran.removed.reduce((sum, entry) => sum + entry.bytes, 0);
    const settings = EventSettings.read({ root: opts.root });

    if (EventRetention.isActive({ settings })) {
      const dir = EventSettings.dirOf({ root: opts.root, settings });

      if (LocalScan.isLocalEventsDir({ root: opts.root, dir })) {
        const plan = EventRetention.plan({
          dir,
          limits: EventRetention.limitsOf({ settings }),
          now,
        });
        const events = EventRetention.apply({ dir, plan });

        files += events.files;
        bytes += events.bytes;
      }
    }

    const previous = LocalAutoClean.readStamp({ root: opts.root });

    LocalAutoClean.writeStamp({
      root: opts.root,
      stamp: {
        day: previous?.day ?? EventLog.dayOf({ time: now }),
        startedAt: previous?.startedAt ?? new Date(now).toISOString(),
        removedFiles: files,
        removedBytes: bytes,
        reported: false,
      },
    });

    return { files, bytes };
  }
}
