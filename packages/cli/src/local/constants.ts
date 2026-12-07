import { ConstClass } from '../common/types.ts';

/** The state of one thing under `.agents/local/`, as `clean` and `doctor` read it. */
export class LocalStates {
  static readonly OK = 'ok';
  /** Older than its directory's `staleAfterDays`. */
  static readonly STALE = 'stale';
  /** A worktree whose branch is merged into the main checkout's branch. */
  static readonly MERGED = 'merged';
  /** A worktree whose branch no longer exists. */
  static readonly GONE = 'gone';
  /** A worktree whose branch is not merged: it is never removed by `clean`. */
  static readonly UNMERGED = 'unmerged';
  /** A folder in `worktrees/` that git does not list. */
  static readonly ORPHAN = 'orphan';
  /** A worktree on a merged branch kept for what it holds: changes, untracked or ignored files, or an index clean does not judge. */
  static readonly DIRTY = 'dirty';
  /** A release candidate whose version has been tagged: the release shipped, so it can go. */
  static readonly SHIPPED = 'shipped';
  /** git could not say (not a repository, or git is missing): left alone. */
  static readonly UNKNOWN = 'unknown';
}

/** What `vulcan project clean` can be told to clear. The default is `tmp`; `all` never reaches the kept ones. */
export class CleanScopes extends ConstClass {
  static readonly TMP = 'tmp';
  static readonly WORKTREES = 'worktrees';
  static readonly CLONES = 'clones';
  static readonly CACHE = 'cache';
  static readonly REPORTS = 'reports';
  static readonly PROTOTYPES = 'prototypes';
  static readonly PROFILE = 'profile';
  static readonly EVENTS = 'events';
  static readonly RELEASE_CANDIDATES = 'release-candidates';
  /** `--all`: what an agent creates and can recreate. Reports, prototypes, events, release candidates and the profile are named, never swept. */
  static readonly ALL = [this.TMP, this.WORKTREES, this.CLONES, this.CACHE];
}

export class LocalConstants {
  static readonly DAY_MS = 24 * 60 * 60 * 1000;
  /** A day file of an earlier release: vulcan removes nothing there, and reads it once, to seed the flow numbers. */
  static readonly EVENTS_ARCHIVE_NOTE =
    'a day file of an earlier release: vulcan does not remove it; after `vulcan project sync` has run on this version you may delete it by hand';

  /** The flow-number claims: written on every new flow, and an older guard reads them. */
  static readonly EVENTS_CLAIMS_NOTE =
    'the flow-number claims: keep this folder, new flows still write it';

  /** `doctor` prints the size of `.agents/local/` once it passes this. */
  static readonly NOTE_BYTES = 50 * 1024 * 1024;
  static readonly GIT_TIMEOUT_MS = 10_000;
  /** The most bytes of an answer read: the listing of a large index passes the 1 MiB default of `spawnSync`. */
  static readonly GIT_MAX_BYTES = 256 * 1024 * 1024;
  /** Files VULCAN itself writes directly under `.agents/local/`; anything else there that is not a layout folder is unknown. */
  static readonly KNOWN_FILES = new Set([
    'profile.json',
    'vulcan.manifest.json',
    'auto-clean.json',
    // The event store (SQLite in WAL mode keeps the two side files while it is open).
    'vulz.db',
    'vulz.db-wal',
    'vulz.db-journal',
    'vulz.db-shm',
    // The id of the database, which outlives it.
    'origin',
    '.gitkeep',
  ]);

  /**
   * Scratch folders a browser leaves directly under the temp folder it was given (`.agents/local` when it is
   * the folder that is short enough for Chrome's socket). They are tmp that sits one level too high.
   */
  static readonly STRAY_TEMP = [/^\.?com\.google\.Chrome\./, /^\.?org\.chromium\.Chromium\./];
  /** The name of a release candidate: a version, with an optional `v`. Any other name in `release-candidates/` is kept. */
  static readonly RELEASE_VERSION = /^v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
  /** How many ignored files a note names before it says "and N more". */
  static readonly NOTE_FILES = 5;
  /** The suffix of the aside name a re-check uses before removing an item. */
  static readonly REMOVING_SUFFIX = '.vulcan-removing';
  /** A stray folder may belong to a browser that is running; one this old does not. */
  static readonly STRAY_MIN_AGE_MS = 60 * 60 * 1000;
}

/** What `clean` and the automatic clean never take, because a live session is using it. */
export class LocalProtected {
  /** Claude Code's folder for the output of its background tasks: `tmp/claude-<uid>`. */
  static readonly CLAUDE_TASKS = /^claude-\d+$/;

  /** Why the item is never removed, or undefined when it may be. */
  static noteOf(opts: { scope: string; name: string }): string | undefined {
    if (opts.scope === CleanScopes.TMP && LocalProtected.CLAUDE_TASKS.test(opts.name)) {
      return "in use: Claude Code's background task output; never removed";
    }

    return undefined;
  }
}
