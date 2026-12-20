import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { EventConstants } from './common/index.ts';
import { EventText } from './text.ts';

const SESSION_FILE = /^[\w.-]+\.json$/;

const SESSION_ID_SHORT = 8;

const SOCKET_ADDRESS = /^uds:.*[\\/](\d+)\.sock$/;

/** A person has a handful of sessions; a folder with more is not the registry this expects. */
const MAX_SESSION_FILES = 500;

/** Who is writing: the session's name, the way other sessions address it. */
export class EventActor {
  /**
   * In order: `VULCAN_ACTOR` from the environment; the name Claude Code gave the session in its own
   * session registry (`<config dir>/sessions/<pid>.json`, matched by session id) when a person or a peer
   * gave it; `claude:` and the start of the session id; `unknown`. The registry is not a documented interface,
   * so a read that fails or finds no match falls through to the next answer.
   */
  static resolve(opts: { sessionId?: string; env: Record<string, string | undefined> }): string {
    const fromEnv = EventActor.clean({ text: opts.env[EventConstants.ACTOR_ENV] ?? '' });

    if (fromEnv !== '') {
      return fromEnv;
    }

    const { sessionId } = opts;

    if (sessionId === undefined || sessionId === '') {
      return EventConstants.UNKNOWN_ACTOR;
    }

    const named = EventActor.registryName({ sessionId, env: opts.env });

    return named ?? `${EventConstants.UNNAMED_PREFIX}${sessionId.slice(0, SESSION_ID_SHORT)}`;
  }

  /**
   * The name of the session a Claude Code socket address (`uds:<folder>/<pid>.sock`) reaches, from the registry file of
   * that process; `undefined` for any other address, or when the file has no name a person or a peer gave.
   */
  static nameOfSocket(opts: {
    address: string;
    env: Record<string, string | undefined>;
  }): string | undefined {
    const pid = SOCKET_ADDRESS.exec(opts.address)?.[1];

    if (pid === undefined) {
      return undefined;
    }

    const file = join(EventActor.registryOf({ env: opts.env }), `${pid}.json`);

    return EventActor.candidateIn({ file })?.name;
  }

  static clean(opts: { text: string }): string {
    return EventText.oneLine({ text: opts.text, max: EventConstants.ACTOR_MAX });
  }

  private static registryName(opts: {
    sessionId: string;
    env: Record<string, string | undefined>;
  }): string | undefined {
    const directory = EventActor.registryOf({ env: opts.env });

    const files = Fallback.of({
      read: () => {
        return readdirSync(directory)
          .filter((name) => {
            return SESSION_FILE.test(name);
          })
          .slice(0, MAX_SESSION_FILES);
      },
      orElse: undefined,
    });

    if (files === undefined) {
      return undefined;
    }

    const matches = files.flatMap((file) => {
      const found = EventActor.candidateIn({
        file: join(directory, file),
        sessionId: opts.sessionId,
      });

      return found === undefined ? [] : [found];
    });
    // Several files can hold one session id (a resumed session leaves its old file): a live process wins, then the newest.
    const live = matches.filter((match) => {
      return match.alive;
    });
    const best = [...(live.length > 0 ? live : matches)].sort((left, right) => {
      return right.updatedAt - left.updatedAt;
    })[0];

    return best?.name;
  }

  private static registryOf(opts: { env: Record<string, string | undefined> }): string {
    const config = opts.env[EventConstants.CONFIG_DIR_ENV] ?? join(homedir(), '.claude');

    return join(config, 'sessions');
  }

  /** The name, the process and the time of one registry file, when it is the session's if one is named; a file that cannot be read is no match. */
  private static candidateIn(opts: {
    file: string;
    sessionId?: string;
  }): { name: string; alive: boolean; updatedAt: number } | undefined {
    return Fallback.of({
      read: () => {
        const entry: unknown = JSON.parse(readFileSync(opts.file, 'utf8'));

        if (
          !RecordValue.isRecord(entry) ||
          (opts.sessionId !== undefined && entry.sessionId !== opts.sessionId)
        ) {
          return undefined;
        }

        const name = typeof entry.name === 'string' ? EventActor.clean({ text: entry.name }) : '';

        // A name with no readable source counts as given: hiding a real agent is the worse mistake.
        if (
          name === '' ||
          (typeof entry.nameSource === 'string' &&
            EventConstants.MADE_UP_NAME_SOURCES.has(entry.nameSource))
        ) {
          return undefined;
        }

        return {
          name,
          alive: typeof entry.pid === 'number' && EventActor.isAlive({ pid: entry.pid }),
          updatedAt:
            typeof entry.updatedAt === 'number'
              ? entry.updatedAt
              : Number(statSync(opts.file).mtimeMs),
        };
      },
      orElse: undefined,
    });
  }

  /** Whether a process with this id exists (signal 0 sends nothing); a process of another user exists too. */
  private static isAlive(opts: { pid: number }): boolean {
    try {
      process.kill(opts.pid, 0);

      return true;
    } catch (error) {
      return error instanceof Error && 'code' in error && error.code === 'EPERM';
    }
  }
}
