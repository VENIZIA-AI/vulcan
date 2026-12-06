import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { RecordValue } from '../common/record.ts';
import { ProjectKey } from './project-key.ts';
import { EventConstants } from './common/index.ts';
import type { IEventSettings } from './common/index.ts';
import { EventRetention } from './retention.ts';
import { Fallback } from '../common/fallback.ts';

/** A folder at or under a checkout the project itself keeps under `.agents/local`: its `.git` is not a project of its own. */
const OWN_CHECKOUT = /[\\/]\.agents[\\/]local[\\/](?:worktrees|clones)(?:[\\/]|$)/;

/** Where the log is and whether the Claude Code hooks write it: the `events` block of the manifest `vulcan project sync` wrote. */
export class EventSettings {
  /** The settings of the manifest from the `board.events` of the config: the hooks switch is `log` there, and nothing else is carried over. */
  static fromConfig(opts: {
    events: {
      hooks: { use: boolean };
      maxSize?: string | undefined;
      maxAgeDays?: number | undefined;
    };
  }): IEventSettings {
    const { hooks, maxSize, maxAgeDays } = opts.events;

    return {
      log: hooks.use,
      ...(maxSize === undefined ? {} : { maxSize }),
      ...(maxAgeDays === undefined ? {} : { maxAgeDays }),
    };
  }

  /** What the manifest says; the log is off when the file, the block or a value is missing or is not what sync writes. It never throws: a hook reads it on every event. */
  static read(opts: { root: string }): IEventSettings {
    return EventSettings.readManifest({ root: opts.root });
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

        const { maxSize, maxAgeDays } = block;

        return {
          log: block.log === true,
          ...(typeof maxSize === 'string' &&
          EventRetention.parseSize({ text: maxSize }) !== undefined
            ? { maxSize }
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
   * as one run at the top; a repository inside a project is a project of its own. `cwd` is taken with its links
   * followed (from its nearest existing folder when it is gone), so a link into another repository is that
   * repository and a `..` is the folder it names. A `.git` under `.agents/local/worktrees/` or `.agents/local/clones/` is the project's own
   * (a worktree of it, a clone it made for a task), so a commit there still reaches the project's log.
   */
  static rootOf(opts: { cwd: string }): string {
    const start = EventSettings.realOf({ path: resolve(opts.cwd) });

    for (let directory = start; ; directory = dirname(directory)) {
      if (
        existsSync(join(directory, EventConstants.MANIFEST_FILE)) ||
        (existsSync(join(directory, '.git')) && !OWN_CHECKOUT.test(directory))
      ) {
        return directory;
      }

      if (dirname(directory) === directory) {
        return start;
      }
    }
  }

  /**
   * The project a hook writes to. The session's project is `fallback` (the project the agent named: `CLAUDE_PROJECT_DIR`, the folder above an Antigravity
   * hooks file, or the process folder) through `rootOf`. The payload `cwd` (a string that is not empty) through `rootOf`, the rule the CLI uses, counts only
   * when it is that project or a folder below it, by the real path: a `cwd` that leads anywhere else, a link out of the project included, is the session's
   * project, so a hook never writes to the log of another project (on Antigravity a `Cwd` is chosen by the model). A session opened in a parent folder that
   * works in a repository below it still writes to that repository.
   */
  static hookRootOf(opts: { input: unknown; fallback: string }): string {
    const session = EventSettings.rootOf({ cwd: opts.fallback });
    const cwd = RecordValue.isRecord(opts.input) ? opts.input.cwd : undefined;

    if (typeof cwd !== 'string' || cwd === '') {
      return session;
    }

    const root = EventSettings.rootOf({ cwd });
    const prefix = session.endsWith(sep) ? session : `${session}${sep}`;

    return root === session || root.startsWith(prefix) ? root : session;
  }

  /** The path with its links followed, from the nearest folder that exists; what does not exist is kept as text. */
  private static realOf(opts: { path: string }): string {
    for (let directory = opts.path; ; directory = dirname(directory)) {
      const real = Fallback.of({ read: () => realpathSync(directory), orElse: undefined });

      if (real !== undefined) {
        return join(real, opts.path.slice(directory.length));
      }

      if (dirname(directory) === directory) {
        return opts.path;
      }
    }
  }
}
