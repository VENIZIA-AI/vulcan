import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { ProjectLayout, TextValue } from '../common/index.ts';
import { ConfigGroups, ConfigLayers } from '../config/index.ts';
import { ProjectKey } from '../events/project-key.ts';
import { AgentConstants } from '../agents/common/index.ts';
import { EventConstants, EventStoreConstants } from '../events/common/index.ts';
import { EventRetention } from '../events/retention.ts';
import { EventSettings } from '../events/settings.ts';
import { EventStore } from '../events/store.ts';
import { LocalFormat } from '../local/index.ts';
import { LocalSettings } from '../common/local-settings.ts';
import { DoctorChecks } from './common/index.ts';
import type { ICheckContext, IViolation } from './common/index.ts';
import { Violations } from './violations.ts';
import { Fallback } from '../common/fallback.ts';

/** The checks of the settings of the config: the event log, the board, the project key and the shipped layers. */
export class SettingsChecks {
  /**
   * `events.dir` names a folder outside the project: it must exist and be writable by this user, or the
   * event hooks lose every line without a word (they fail open). A folder inside the project is made
   * on the first write and is not checked. A warning: the folder belongs to the machine, not to the repository.
   */
  static checkEventsDir(opts: ICheckContext): IViolation[] {
    // The folder of this checkout's local file replaces the committed config's; a problem with it is reported against that file.
    const own = EventSettings.localDir({ root: opts.root });
    const isOwn = own !== undefined;
    const dir = own ?? opts.config.events.dir;

    if (dir === undefined) {
      return [];
    }

    const away = relative(opts.root, dir);

    if (away !== '' && !away.startsWith('..') && !isAbsolute(away)) {
      return [];
    }

    const problem = ((): string | undefined => {
      if (!existsSync(dir)) {
        return `does not exist - create it (mkdir -p ${dir})`;
      }

      if (!statSync(dir).isDirectory()) {
        return 'is not a folder';
      }

      return Fallback.of({
        read: () => {
          accessSync(dir, constants.W_OK);

          return undefined;
        },
        orElse: 'is not writable by this user',
      });
    })();

    return problem === undefined
      ? []
      : [
          Violations.createViolation({
            check: DoctorChecks.EVENTS_DIR,
            file: isOwn ? AgentConstants.LOCAL_FILE : opts.configFile,
            message: `board.events.dir ${dir} ${problem}, so the event log hooks cannot write there`,
          }),
        ];
  }

  /** `board.serve.autoStart` with `events.hooks.use` off: the session start starts no board then. A note. */
  static checkBoardAutoStart(opts: ICheckContext): IViolation[] {
    return LocalSettings.read({ root: opts.root }).autoStart === true &&
      !opts.config.events.hooks.use
      ? [
          Violations.createViolation({
            check: DoctorChecks.BOARD_AUTOSTART,
            file: opts.configFile,
            message:
              'board.serve.autoStart is on in .agents/local/profile.json, but board.events.hooks.use is off, so the session start does not start the board: set board.events.hooks to { use: true }',
          }),
        ]
      : [];
  }

  /** Lines of the config that repeat what the shipped layers give: how many, and the command that lists them. A note. */
  static checkConfigDefaults(opts: ICheckContext): IViolation[] {
    if (opts.layers === undefined) {
      return [];
    }

    const same = ConfigLayers.redundant({ project: opts.layers.project, below: opts.layers.below });

    return same.length === 0
      ? []
      : [
          Violations.createViolation({
            check: DoctorChecks.CONFIG_DEFAULTS,
            file: opts.configFile,
            message: `${same.length} value(s) of this config repeat what VULCAN ships: run \`${ProjectLayout.VULCAN_COMMAND} config diff\` to list them, then delete them`,
          }),
        ];
  }

  /** A `remove` entry that takes out nothing (the item is not in the merged array, or the array is not one a layer fills): a stale opt-out. A warning. */
  static checkStaleRemove(opts: ICheckContext): IViolation[] {
    return (opts.layers?.merge.unmatched ?? []).map((entry) =>
      Violations.createViolation({
        check: DoctorChecks.CONFIG_REMOVE,
        file: opts.configFile,
        message: `remove: ${ConfigGroups.groupedEntryOf({ entry })} matches nothing, so it does nothing: delete it`,
      }),
    );
  }

  /**
   * The event database holds more than twice `events.maxSize`, or its log file is over `WAL_WARN_BYTES`. Retention runs
   * with the automatic clean, once a day; `vulcan project clean --events --yes` runs it now. A warning.
   */
  static checkEventsSize(opts: ICheckContext): IViolation[] {
    const settings = EventSettings.fromConfig({ events: opts.config.events });

    if (!EventRetention.isActive({ settings }) || !EventStore.exists(opts)) {
      return [];
    }

    const limits = EventRetention.limitsOf({ settings });
    const plan = EventRetention.plan({ root: opts.root, limits, now: Date.now() });
    const wal = statSync(`${EventStore.fileOf(opts)}-wal`, { throwIfNoEntry: false })?.size ?? 0;
    const file = relative(opts.root, EventStore.fileOf(opts));

    return [
      ...(plan.isCapped
        ? [
            Violations.createViolation({
              check: DoctorChecks.EVENTS_SIZE,
              file: opts.configFile,
              message: `${file} holds ${LocalFormat.formatBytes({ bytes: plan.liveBytes })}, more than twice board.events.maxSize (${settings.maxSize ?? EventConstants.DEFAULT_MAX_SIZE}): run vulcan project clean --events --yes, or raise maxSize`,
            }),
          ]
        : []),
      ...(wal > EventStoreConstants.WAL_WARN_BYTES
        ? [
            Violations.createViolation({
              check: DoctorChecks.EVENTS_SIZE,
              file: opts.configFile,
              message: `the log of ${file} is ${LocalFormat.formatBytes({ bytes: wal })}: a process holds it open, so it cannot be folded into the file; close the sessions that use it`,
            }),
          ]
        : []),
    ];
  }

  /**
   * The event database cannot be used: it was written by a newer vulcan, is not a SQLite file, or fails SQLite's own check.
   * Nothing writes to it then, and every hook loses its line; the file is moved aside by hand and the next event makes a new one.
   */
  static checkEventsStore(opts: ICheckContext): IViolation[] {
    if (!EventStore.exists(opts)) {
      return [];
    }

    const file = relative(opts.root, EventStore.fileOf(opts));
    const found = ((): string | undefined => {
      try {
        using store = EventStore.open({ root: opts.root, readonly: true });

        return store.problem();
      } catch (error) {
        return TextValue.messageOf({ error });
      }
    })();

    return found === undefined
      ? []
      : [
          Violations.createViolation({
            check: DoctorChecks.EVENTS_STORE,
            file,
            message: `the event database cannot be used (${found}): move it aside (mv ${file} ${file}.broken), the next event makes a new one; the events in it are not read again`,
          }),
        ];
  }

  /**
   * The event log is on and the project has no `project.key`: flows cannot be created, because a flow is named
   * `VULZ-<key>-<number>`. A warning: the log still takes lines of flows made before.
   */
  static checkProjectKey(opts: ICheckContext): IViolation[] {
    return opts.config.events.hooks.use && opts.config.project === undefined
      ? [
          Violations.createViolation({
            check: DoctorChecks.PROJECT_KEY,
            file: opts.configFile,
            message: `the event log is on and project.key is not set, so no flow can be created: add project: { key: 'KEY' } (${ProjectKey.MESSAGE}), then run vulcan project sync`,
          }),
        ]
      : [];
  }
}
