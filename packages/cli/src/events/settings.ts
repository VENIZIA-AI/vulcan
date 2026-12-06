import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { RecordValue } from '../common/record.ts';
import { ProjectKey } from './project-key.ts';
import { EventConstants } from './common/index.ts';
import type { IEventSettings } from './common/index.ts';
import { EventRetention } from './retention.ts';
import { Fallback } from '../common/fallback.ts';

/** Where the log is and whether the Claude Code hooks write it: the `events` block of the manifest `vulcan project sync` wrote. */
export class EventSettings {
  /** The settings of the manifest from the `board.events` of the config: the hooks switch is `log` there, and nothing else is carried over. */
  static fromConfig(opts: {
    events: {
      hooks: { use: boolean };
      dir?: string | undefined;
      maxSize?: string | undefined;
      maxFiles?: number | undefined;
      maxAgeDays?: number | undefined;
    };
  }): IEventSettings {
    const { hooks, dir, maxSize, maxFiles, maxAgeDays } = opts.events;

    return {
      log: hooks.use,
      ...(dir === undefined ? {} : { dir }),
      ...(maxSize === undefined ? {} : { maxSize }),
      ...(maxFiles === undefined ? {} : { maxFiles }),
      ...(maxAgeDays === undefined ? {} : { maxAgeDays }),
    };
  }

  /** Why `dir` cannot be the shared folder, or `undefined` when it can. */
  static dirError(opts: { dir: string }): string | undefined {
    if (opts.dir.includes('\0')) {
      return 'a folder path cannot contain a NUL character';
    }

    return isAbsolute(opts.dir)
      ? undefined
      : 'an absolute path, such as /home/<user>/work/.agents/local/events (~ and relative paths are not expanded)';
  }

  /**
   * What the manifest says, with the folder of this checkout's local file over it; the log is off, in the project's own folder, when the file, the block or a
   * value is missing or is not what sync writes. It never throws: a hook reads it on every event.
   */
  static read(opts: { root: string }): IEventSettings {
    const settings = EventSettings.readManifest({ root: opts.root });
    const own = EventSettings.localDir({ root: opts.root });

    // This checkout's own folder (`events.dir` of the profile) replaces the manifest's; a value that is not an
    // absolute path is not used, and the manifest's applies.
    return own === undefined ? settings : { ...settings, dir: own };
  }

  /**
   * The folder this checkout's profile (`.agents/local/profile.json`) names in `board.events.dir`, when it is a folder `dirError`
   * accepts, else the one the file of the releases before 0.5.0 names; `undefined` when neither does. Never throws: the event hook
   * reads it on every event.
   */
  static localDir(opts: { root: string }): string | undefined {
    for (const name of [EventConstants.LOCAL_FILE, EventConstants.LEGACY_LOCAL_FILE]) {
      const found = Fallback.of({
        read: () => {
          const file: unknown = JSON.parse(readFileSync(join(opts.root, name), 'utf8'));
          const board = RecordValue.isRecord(file) ? file.board : undefined;
          // The profile has it at `board.events`; the file of the releases before 0.5.0 at `events`.
          const block =
            name === EventConstants.LEGACY_LOCAL_FILE
              ? RecordValue.isRecord(file)
                ? file.events
                : undefined
              : RecordValue.isRecord(board)
                ? board.events
                : undefined;
          const dir = RecordValue.isRecord(block) ? block.dir : undefined;

          if (typeof dir === 'string' && EventSettings.dirError({ dir }) === undefined) {
            return dir;
          }

          return undefined;
        },
        orElse: undefined,
      });

      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  }

  private static readManifest(opts: { root: string }): IEventSettings {
    const file = join(opts.root, EventConstants.MANIFEST_FILE);

    if (!existsSync(file)) {
      return { log: false };
    }

    return Fallback.of({
      read: () => {
        const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'));
        const block = RecordValue.isRecord(manifest) ? manifest.events : undefined;

        if (!RecordValue.isRecord(block)) {
          return { log: false };
        }

        const { dir } = block;

        const { maxSize, maxFiles, maxAgeDays } = block;

        return {
          log: block.log === true,
          ...(typeof dir === 'string' && EventSettings.dirError({ dir }) === undefined
            ? { dir }
            : {}),
          ...(typeof maxSize === 'string' &&
          EventRetention.parseSize({ text: maxSize }) !== undefined
            ? { maxSize }
            : {}),
          ...(typeof maxFiles === 'number' && Number.isInteger(maxFiles) && maxFiles >= 1
            ? { maxFiles }
            : {}),
          ...(typeof maxAgeDays === 'number' && Number.isInteger(maxAgeDays) && maxAgeDays >= 1
            ? { maxAgeDays }
            : {}),
        };
      },
      orElse: { log: false },
    });
  }

  /** The project's flow key from the manifest, or `undefined` when it is missing or is not a key. Never throws. */
  static keyOf(opts: { root: string }): string | undefined {
    return Fallback.of({
      read: () => {
        const manifest: unknown = JSON.parse(
          readFileSync(join(opts.root, EventConstants.MANIFEST_FILE), 'utf8'),
        );
        const block = RecordValue.isRecord(manifest) ? manifest.project : undefined;
        const key = RecordValue.isRecord(block) ? block.key : undefined;

        return ProjectKey.parse({ value: key });
      },
      orElse: undefined,
    });
  }

  /**
   * The project folder a command run in `cwd` belongs to: the nearest folder above it (itself included) that
   * holds the manifest or `.git`, else `cwd`. A command run in a subfolder then reads the same `events` block
   * as one run at the top; a repository inside a project is a project of its own.
   */
  static rootOf(opts: { cwd: string }): string {
    const start = resolve(opts.cwd);

    for (let directory = start; ; directory = dirname(directory)) {
      if (
        existsSync(join(directory, EventConstants.MANIFEST_FILE)) ||
        existsSync(join(directory, '.git'))
      ) {
        return directory;
      }

      if (dirname(directory) === directory) {
        return start;
      }
    }
  }

  /** The folder the log lives in: the one asked for, else the manifest's `dir`, else the project's own. */
  static dirOf(opts: { root: string; dir?: string; settings?: IEventSettings }): string {
    const settings = opts.settings ?? EventSettings.read({ root: opts.root });

    return resolve(opts.root, opts.dir ?? settings.dir ?? EventConstants.DEFAULT_DIRECTORY);
  }
}
