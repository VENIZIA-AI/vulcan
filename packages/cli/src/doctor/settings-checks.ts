import { statSync } from 'node:fs';
import { relative } from 'node:path';
import { BoardDispatch } from '../board/dispatch.ts';
import { ProjectLayout, TextValue } from '../common/index.ts';
import { ConfigGroups, ConfigLayers } from '../config/index.ts';
import { ConfigImports } from '../config/imports.ts';
import { ProjectKey } from '../events/project-key.ts';
import { EventLimitsConfig } from '../config/sections/events/limits.ts';
import { EventStoreConstants } from '../events/common/index.ts';
import { EventRetention } from '../events/retention.ts';
import { EventSettings } from '../events/settings.ts';
import { EventStoreError } from '../events/store-error.ts';
import { EventStore } from '../events/store.ts';
import { LocalFormat } from '../local/index.ts';
import { LocalSettings } from '../common/local-settings.ts';
import { DoctorChecks } from './common/index.ts';
import type { ICheckContext, IViolation } from './common/index.ts';
import { Violations } from './violations.ts';

/** The checks of the settings of the config: the event log, the board, the project key and the shipped layers. */
export class SettingsChecks {
  /** The modules of the config the guards cannot protect, one warning each. A warning. */
  static checkConfigModules(opts: ICheckContext): IViolation[] {
    return ConfigImports.scan({ root: opts.root }).problems.map((problem) => {
      return {
        check: DoctorChecks.CONFIG_MODULES,
        file: problem.file,
        message: problem.message,
      };
    });
  }

  /**
   * `board.serve.autoStart` with `events.hooks.use` off, or with no `@venizia/vulcan-board` the project can run: the
   * session start starts no board then. A note each.
   */
  static checkBoardAutoStart(opts: ICheckContext): IViolation[] {
    if (LocalSettings.read({ root: opts.root }).autoStart !== true) {
      return [];
    }

    const bin = BoardDispatch.binFor({ cwd: opts.root });

    return [
      ...(opts.config.events.hooks.use
        ? []
        : [
            'board.serve.autoStart is on in .agents/local/profile.json, but board.events.hooks.use is off, so the session start does not start the board: set board.events.hooks to { use: true }',
          ]),
      ...(typeof bin === 'string'
        ? [`board.serve.autoStart is on in .agents/local/profile.json, but ${bin}`]
        : []),
    ].map((message) => {
      return Violations.createViolation({
        check: DoctorChecks.BOARD_AUTOSTART,
        file: opts.configFile,
        message,
      });
    });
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
    return (opts.layers?.merge.unmatched ?? []).map((entry) => {
      return Violations.createViolation({
        check: DoctorChecks.CONFIG_REMOVE,
        file: opts.configFile,
        message: `remove: ${ConfigGroups.groupedEntryOf({ entry })} matches nothing, so it does nothing: delete it`,
      });
    });
  }

  /**
   * The event database holds more than twice `events.maxSize`, or its log file is over `WAL_WARN_BYTES`. Retention runs
   * with the automatic clean, once a day; `vulcan project clean --events --yes` runs it now. A warning.
   */
  static checkEventsSize(opts: ICheckContext): IViolation[] {
    const settings = EventSettings.fromConfig({
      events: {
        hooks: opts.config.events.hooks,
        ...EventLimitsConfig.settingsOf({ events: opts.config.events }),
      },
    });

    if (!EventRetention.isActive({ settings }) || !EventStore.exists(opts)) {
      return [];
    }

    const limits = EventRetention.limitsOf({ settings });
    const live = EventRetention.liveBytes(opts);
    const wal = statSync(`${EventStore.fileOf(opts)}-wal`, { throwIfNoEntry: false })?.size ?? 0;
    const file = relative(opts.root, EventStore.fileOf(opts));
    // Read only when the file is over: it takes a pass over every row.
    const kept = live > limits.maxBytes ? EventRetention.keptBytes(opts) : 0;
    const maxSize = LocalFormat.formatBytes({ bytes: limits.maxBytes });

    return [
      ...(kept > limits.maxBytes
        ? [
            Violations.createViolation({
              check: DoctorChecks.EVENTS_SIZE,
              file: opts.configFile,
              message: `${file} holds ${LocalFormat.formatBytes({ bytes: kept })} that retention never removes (where each flow is, the work order, moved ids), more than board.events.maxSize (${maxSize}): raise maxSize`,
            }),
          ]
        : []),
      ...(live - kept > 2 * limits.maxBytes
        ? [
            Violations.createViolation({
              check: DoctorChecks.EVENTS_SIZE,
              file: opts.configFile,
              message: `${file} holds ${LocalFormat.formatBytes({ bytes: live })}, more than twice board.events.maxSize (${maxSize}): run vulcan project clean --events --yes, or raise maxSize`,
            }),
          ]
        : []),
      ...(live > 0 && limits.maxBytes < EventStoreConstants.EMPTY_BYTES
        ? [
            Violations.createViolation({
              check: DoctorChecks.EVENTS_SIZE,
              file: opts.configFile,
              message: `board.events.maxSize (${maxSize}) is less than an empty event database takes (${LocalFormat.formatBytes({ bytes: EventStoreConstants.EMPTY_BYTES })}): no clean can reach it, and each removes more rows until only the kept ones are left; raise maxSize`,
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
    const found = ((): { text: string; isNewer: boolean } | undefined => {
      try {
        using store = EventStore.open({ root: opts.root, readonly: true });
        const problem = store.problem();

        return problem === undefined ? undefined : { text: problem, isNewer: false };
      } catch (error) {
        return {
          text: TextValue.messageOf({ error }),
          isNewer: error instanceof EventStoreError && error.isNewer,
        };
      }
    })();

    if (found === undefined) {
      return [];
    }

    return [
      Violations.createViolation({
        check: DoctorChecks.EVENTS_STORE,
        file,
        message: found.isNewer
          ? `the event database is not usable by this vulcan (${found.text}): upgrade @venizia/vulcan; the file is healthy, do not move it`
          : `the event database cannot be used (${found.text}): close every session of the project, then move ${file}, ${file}-wal and ${file}-shm aside together (for example into ${file}.broken/), the next event makes a new database; the events in them are not read again`,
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
