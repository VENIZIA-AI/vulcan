import { Database } from 'bun:sqlite';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { EventConstants } from '../events/common/index.ts';
import { EventStore } from '../events/store.ts';
import { ActiveTransports } from '../transports/active.ts';
import { ShipperLock } from '../transports/lock.ts';
import { TransportResolver } from '../transports/resolver.ts';
import type { IResolvedTransport } from '../transports/resolver.ts';
import { TransportLevels, TransportLimits, TransportTypes } from '../transports/constants.ts';
import type { ITransportProblem, TTransportLevel } from '../transports/types.ts';
import { OwnerConstants, OwnerProfile } from '../owner/index.ts';
import { RecordValue } from '../common/record.ts';
import { Fallback } from '../common/fallback.ts';
import { DoctorChecks } from './common/index.ts';
import type { ICheckContext, IViolation } from './common/index.ts';
import { Violations } from './violations.ts';

/** The checks of the event log's transports: the tracked list joined with this machine's profile by name and type. */
export class TransportChecks {
  /** The three checks read the same files: the findings of a context are made once. */
  private static readonly found = new WeakMap<ICheckContext, ITransportProblem[]>();

  /** An active entry whose profile part does not match, a secret pinned to another host, a parent path that cannot work: an error. */
  static checkErrors(opts: ICheckContext): IViolation[] {
    return TransportChecks.of({ context: opts, level: TransportLevels.ERROR });
  }

  /** A profile name with no tracked entry, a parent inside this project, a secret file that is missing, a link or readable by others: a warning. */
  static checkWarnings(opts: ICheckContext): IViolation[] {
    return TransportChecks.of({ context: opts, level: TransportLevels.WARNING });
  }

  /** A tracked entry with no profile entry: a note, because it is the normal state of a fresh clone and of CI. */
  static checkNotes(opts: ICheckContext): IViolation[] {
    return TransportChecks.of({ context: opts, level: TransportLevels.NOTE });
  }

  private static of(opts: { context: ICheckContext; level: TTransportLevel }): IViolation[] {
    return TransportChecks.problemsOf({ context: opts.context })
      .filter((problem) => problem.level === opts.level)
      .map((problem) =>
        Violations.createViolation({
          check: DoctorChecks.TRANSPORTS,
          file: problem.name === '' ? OwnerConstants.PROFILE_FILE : `transports.${problem.name}`,
          message: problem.message,
        }),
      );
  }

  /** Every finding, whatever its level; empty while the tracked list is empty and the profile has no transports. */
  static problemsOf(opts: { context: ICheckContext }): ITransportProblem[] {
    const known = TransportChecks.found.get(opts.context);

    if (known !== undefined) {
      return known;
    }

    const tracked = opts.context.config.events.transports;
    const read = OwnerProfile.read({ root: opts.context.root });

    // A profile that cannot be read is the profile check's finding; here it means no entry is active.
    const profile = read.ok ? read.profile : undefined;
    const local: unknown = profile?.board?.events?.transports;
    const problems: ITransportProblem[] = [];

    if (tracked.length > 0 || RecordValue.isRecord(local)) {
      const resolved = TransportResolver.resolve({ tracked, local });
      const active = resolved.entries.filter((entry) => entry.isActive);

      problems.push(
        ...resolved.problems,
        ...TransportChecks.parentProblems({ root: opts.context.root, active }),
        ...active.flatMap((entry) =>
          TransportChecks.secretProblems({ root: opts.context.root, entry }),
        ),
      );
    }

    problems.push(...TransportChecks.lockProblems({ root: opts.context.root }));

    if (!ActiveTransports.read({ root: opts.context.root }).isReadable) {
      problems.push({
        level: TransportLevels.WARNING,
        name: '',
        message:
          'the events.transports list of .agents/local/vulcan.manifest.json cannot be read: until `vulcan project sync` rewrites it, no event is deleted past any cursor and no cursor is removed',
      });
    }

    TransportChecks.found.set(opts.context, problems);

    return problems;
  }

  /** A shipper that stopped beating while its process is still there: it is stalled (a hung parent or destination), and nothing starts another. */
  private static lockProblems(opts: { root: string }): ITransportProblem[] {
    return Fallback.of({
      read: () => {
        const file = EventStore.fileOf({ root: opts.root });
        const db = new Database(file, { readonly: true });

        try {
          const now = Date.now();

          return db
            .query<{ transport: string; pid: number; beatMs: number }, []>(
              'SELECT transport, pid, beat_ms AS beatMs FROM shipper_lock',
            )
            .all()
            .filter((row) => ShipperLock.isStalled({ pid: row.pid, beatMs: row.beatMs, now }))
            .map((row) => ({
              level: TransportLevels.WARNING,
              name: row.transport,
              message: `its shipper (process ${row.pid}) has not beaten for ${Math.round((now - row.beatMs) / 1000)} s but is still running: it is stalled on its destination; stop that process and the next event starts a new one`,
            }));
        } finally {
          db.close();
        }
      },
      orElse: [],
    });
  }

  /** The `meta.origin` of an event database, read without writing; `undefined` when it cannot be read. */
  private static originOf(opts: { file: string }): string | undefined {
    return Fallback.of({
      read: () => {
        const db = new Database(opts.file, { readonly: true });

        try {
          return db
            .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'origin'")
            .get()?.value;
        } finally {
          db.close();
        }
      },
      orElse: undefined,
    });
  }

  /**
   * Whether the database at `file` holds a recent mark of a child of that origin: a project that stopped shipping here leaves its mark
   * behind, so one older than the age limit of the log is not a cycle.
   */
  private static hasChild(opts: { file: string; origin: string }): boolean {
    return Fallback.of({
      read: () => {
        const db = new Database(opts.file, { readonly: true });

        try {
          const mark = db
            .query<{ value: string }, [string]>('SELECT value FROM meta WHERE key = ?')
            .get(`child:${opts.origin}`);

          return (
            mark !== null &&
            Date.now() - Number(mark.value) <
              EventConstants.DEFAULT_MAX_AGE_DAYS * EventConstants.DAY_MS
          );
        } finally {
          db.close();
        }
      },
      orElse: false,
    });
  }

  /**
   * A parent's path: a regular file named `vulz.db`, which is not this project's own database (the same file by device and inode,
   * so a hard link counts, or the same `meta.origin`), and which no earlier active parent reaches. A parent that does not exist yet is
   * left to the shipper, which checks again when it starts.
   */
  private static parentProblems(opts: {
    root: string;
    active: IResolvedTransport[];
  }): ITransportProblem[] {
    const ownFile = join(opts.root, '.agents', 'local', TransportLimits.PARENT_DB);
    const own = Fallback.of({ read: () => statSync(ownFile), orElse: undefined });
    const ownOrigin = own === undefined ? undefined : TransportChecks.originOf({ file: ownFile });
    const seen = new Map<string, string>();
    const problems: ITransportProblem[] = [];

    const error = (name: string, message: string): void => {
      problems.push({ level: TransportLevels.ERROR, name, message });
    };

    for (const entry of opts.active.filter((one) => one.type === TransportTypes.PARENT)) {
      if (basename(entry.destination) !== TransportLimits.PARENT_DB) {
        error(
          entry.name,
          `the path must end in ${TransportLimits.PARENT_DB}, the one name of an event database`,
        );

        continue;
      }

      if (!relative(opts.root, entry.destination).startsWith('..')) {
        problems.push({
          level: TransportLevels.WARNING,
          name: entry.name,
          message: "the path is inside this project: a parent is another project's database",
        });
      }

      const stat = Fallback.of({ read: () => statSync(entry.destination), orElse: undefined });

      if (stat === undefined) {
        continue;
      }

      if (!stat.isFile()) {
        error(entry.name, 'the path is not a regular file');

        continue;
      }

      const id = `${stat.dev}:${stat.ino}`;
      const origin = TransportChecks.originOf({ file: entry.destination });

      if (
        (own !== undefined && id === `${own.dev}:${own.ino}`) ||
        (origin !== undefined && origin === ownOrigin)
      ) {
        error(
          entry.name,
          "the path is this project's own database: an event cannot be shipped to itself",
        );
      }

      if (origin !== undefined && TransportChecks.hasChild({ file: ownFile, origin })) {
        problems.push({
          level: TransportLevels.WARNING,
          name: entry.name,
          message:
            'that project also ships its events here, so each event goes back and forth once (the duplicate is ignored): remove one of the two parent entries',
        });
      }

      const first = seen.get(id);

      if (first !== undefined) {
        error(
          entry.name,
          `reaches the same file as "${first}" through another path; both names ship, so every event goes in twice and the parent stores it once`,
        );
      }

      seen.set(id, entry.name);
    }

    return problems;
  }

  /** The secret files of an entry: regular files (never links) inside the real .agents/local/secrets/ of this project, closed to other users. */
  private static secretProblems(opts: {
    root: string;
    entry: IResolvedTransport;
  }): ITransportProblem[] {
    const { entry } = opts;
    const { local } = entry;

    if (local === undefined || !local.use || local.type === TransportTypes.PARENT) {
      return [];
    }

    const refs: { file: string; isSecret: boolean }[] = [];

    const push = (ref: unknown, isSecret: boolean): void => {
      if (RecordValue.isRecord(ref) && typeof ref['file'] === 'string') {
        refs.push({ file: ref['file'], isSecret });
      }
    };

    if ('token' in local) {
      push('secret' in local.token ? local.token.secret : local.token, true);
    }

    if ('mtls' in local && local.mtls.use) {
      push(local.mtls.certificate, false);
      push(local.mtls.key, true);
    }

    const problems: ITransportProblem[] = [];

    const warn = (message: string): void => {
      problems.push({ level: TransportLevels.WARNING, name: entry.name, message });
    };

    // Judged by real paths: a folder that is a link, or a `.agents/local` that is one, must not let a file escape.
    const expected = Fallback.of({
      read: () => join(realpathSync(opts.root), TransportLimits.SECRETS_FOLDER),
      orElse: undefined,
    });
    const folder = Fallback.of({
      read: () => realpathSync(resolve(opts.root, TransportLimits.SECRETS_FOLDER)),
      orElse: undefined,
    });

    for (const ref of refs) {
      const path = isAbsolute(ref.file) ? ref.file : resolve(opts.root, ref.file);
      const directory = Fallback.of({ read: () => realpathSync(dirname(path)), orElse: undefined });
      const isInside =
        folder !== undefined &&
        folder === expected &&
        directory !== undefined &&
        (directory === folder || directory.startsWith(`${folder}${sep}`));

      if (ref.isSecret && !isInside) {
        warn(
          `${ref.file} is not inside ${TransportLimits.SECRETS_FOLDER}/ of this project (a link out of it counts as outside)`,
        );
      }

      const stat = Fallback.of({ read: () => lstatSync(path), orElse: undefined });

      if (stat === undefined) {
        warn(`${ref.file} does not exist`);
      } else if (!stat.isFile()) {
        warn(`${ref.file} is not a regular file (a link is refused)`);
      } else if (ref.isSecret && process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
        warn(`${ref.file} is readable by other users: chmod 600 it`);
      }
    }

    return problems;
  }
}
