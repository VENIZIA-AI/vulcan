import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { request } from 'node:http';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { StderrLogger } from '@venizia/vulcan-okf';
import { LocalSettings } from '../common/local-settings.ts';
import { EventSettings } from '../events/settings.ts';
import { ProjectTmp } from '../hooks/project-tmp.ts';
import { VULCAN_VERSION } from '../common/paths.ts';
import { BoardFlags, BoardServe } from './common/index.ts';
import type { TAutoStart } from './common/index.ts';
import { Fallback } from '../common/fallback.ts';

/** What answers on the port: a VULCAN board, another program, or nothing. */
type TPortState = 'board' | 'stale' | 'occupied' | 'other' | 'free';

/** What answers on the port, read from the identity headers. */
interface IProbe {
  state: TPortState;
  /** The version and project root the answering board reports, when it is a VULCAN board. */
  version?: string;
  root?: string;
}

/** The variables a started board keeps: where programs are, who runs them and the language; no session id, actor or key. */
const KEPT_ENV = new Set(['PATH', 'HOME', 'TMPDIR', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'LANG']);

/**
 * `board.serve.autoStart` (in the person's own `.agents/local/profile.json`) at the start of a session: with the event log on
 * and nothing answering on the board's port, `vulcan board serve --port <port>` is started as a detached process of the
 * project's own install (never a lookup on `PATH`) with a trimmed environment, its output going to
 * `.agents/tmp/board-serve.log`. An explicit `--port` makes a busy port an error, so a second start (two sessions at
 * once) exits and leaves no board on another port. Another program on the port is not touched: one line says so. It never
 * waits for the board and never throws.
 */
export class BoardAutoStart {
  /** Whether this machine asks for it (`board.serve.autoStart` of the local file) and the manifest has the event log on. Never throws. */
  static isOn(opts: { root: string }): boolean {
    return (
      LocalSettings.read({ root: opts.root }).autoStart === true &&
      EventSettings.read({ root: opts.root }).log
    );
  }

  /** What answers on the board's port: a refused connection is `free`; a VULCAN board names its version and project. */
  static probe(opts: { port: number }): Promise<IProbe> {
    return new Promise((done) => {
      const call = request(
        { host: BoardServe.HOST, port: opts.port, path: BoardServe.PAGE_PATH, method: 'GET' },
        (response) => {
          response.resume();

          const version = response.headers[BoardServe.IDENTITY_HEADER];
          const root = response.headers[BoardServe.ROOT_HEADER];

          if (typeof version !== 'string' || typeof root !== 'string') {
            done({ state: 'other' });

            return;
          }

          done({
            state:
              version === VULCAN_VERSION
                ? 'board'
                : root === BoardAutoStart.root
                  ? 'stale'
                  : 'occupied',
            version,
            root,
          });
        },
      );

      call.setTimeout(BoardServe.PROBE_MS, () => {
        call.destroy();
        done({ state: 'other' });
      });
      call.on('error', (error: NodeJS.ErrnoException) =>
        done({ state: error.code === 'ECONNREFUSED' ? 'free' : 'other' }),
      );
      call.end();
    });
  }

  /** Asks the board on `port` to stop; `stopped` on 200, `absent` on 404 (an older VULCAN has no stop endpoint), else `refused`. */
  static stop(opts: { port: number }): Promise<'stopped' | 'absent' | 'refused'> {
    return new Promise((done) => {
      const call = request(
        {
          host: BoardServe.HOST,
          port: opts.port,
          path: BoardServe.STOP_PATH,
          method: 'POST',
          headers: { [BoardServe.STOP_HEADER]: '1' },
        },
        (response) => {
          response.resume();
          done(
            response.statusCode === 200
              ? 'stopped'
              : response.statusCode === 404
                ? 'absent'
                : 'refused',
          );
        },
      );

      call.setTimeout(BoardServe.PROBE_MS, () => {
        call.destroy();
        done('refused');
      });
      call.on('error', () => done('refused'));
      call.end();
    });
  }

  /** Waits for the port to free, or answers `false` when something still holds it after `BoardServe.STOP_MS`. */
  static async waitFree(opts: { port: number }): Promise<boolean> {
    const began = Date.now();

    while (Date.now() - began < BoardServe.STOP_MS) {
      const probe = await BoardAutoStart.probe({ port: opts.port });

      if (probe.state === 'free') {
        return true;
      }

      if (probe.state === 'board') {
        // Another session's start won the race: its board serves this project at the new version.
        return true;
      }

      await Bun.sleep(100);
    }

    return false;
  }

  /** The real path of the project root, set by `tick` before anything probes: the root header is compared against it. */
  private static root = '';

  static async tick(opts: { root: string; port?: number }): Promise<TAutoStart> {
    if (!BoardAutoStart.isOn({ root: opts.root })) {
      return 'off';
    }

    BoardAutoStart.root = realpathSync(opts.root);

    const port = opts.port ?? BoardServe.DEFAULT_PORT;
    const folder = ProjectTmp.projectOf({ root: opts.root });
    const probe = await BoardAutoStart.probe({ port });

    if (probe.state === 'board') {
      return 'running';
    }

    if (probe.state === 'occupied') {
      return 'running';
    }

    if (probe.state === 'stale') {
      const stopped = await BoardAutoStart.stop({ port });

      if (stopped !== 'stopped') {
        const note =
          stopped === 'absent'
            ? `vulcan: [session-start] port ${port} holds a VULCAN board of version ${probe.version}; this session runs ${VULCAN_VERSION}: stop the old board by hand, and the next session starts its own`
            : `vulcan: [session-start] port ${port} holds a VULCAN board of version ${probe.version} that did not answer a stop: stop it by hand`;

        return Fallback.of({
          read: () => {
            mkdirSync(folder, { recursive: true });
            appendFileSync(join(folder, BoardServe.AUTO_LOG), `${note}\n`, { mode: 0o600 });
            StderrLogger.note(note);

            return 'stale';
          },
          orElse: 'stale',
        });
      }

      // The winner of a race with another session's start serves the same project at the new version.
      const freed = await BoardAutoStart.waitFree({ port });

      if (!freed) {
        return 'stale';
      }

      const again = await BoardAutoStart.probe({ port });

      if (again.state === 'board') {
        return 'running';
      }
    }

    return Fallback.of({
      read: () => {
        mkdirSync(folder, { recursive: true });

        if (probe.state === 'other') {
          const note = `vulcan: [session-start] port ${port} is held by something that is not a VULCAN board, so no board was started`;

          appendFileSync(join(folder, BoardServe.AUTO_LOG), `${note}\n`, { mode: 0o600 });
          StderrLogger.note(note);

          return 'foreign';
        }

        const log = openSync(join(folder, BoardServe.AUTO_LOG), 'a', 0o600);
        const env = Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) => KEPT_ENV.has(name) || name.startsWith('LC_'),
          ),
        );
        const child = spawn(
          process.execPath,
          [
            '--no-env-file',
            '--config=/dev/null',
            join(opts.root, 'node_modules/.bin/vulcan'),
            'board',
            BoardServe.COMMAND,
            BoardFlags.PORT,
            String(port),
          ],
          { cwd: opts.root, detached: true, stdio: ['ignore', log, log], env },
        );

        child.on('error', () => undefined);
        child.unref();
        closeSync(log);

        return 'started';
      },
      orElse: 'failed',
    });
  }
}
