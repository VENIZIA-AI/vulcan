import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { request } from 'node:http';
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
 * and a VULCAN board of this project at the running version answering on the port, nothing is started. A board of this
 * project at an older version is asked to stop over the header-guarded stop endpoint, and a new `vulcan board serve --port
 * <port>` (a detached process of the project's own install, never a lookup on `PATH`, a trimmed environment, its output in
 * `.agents/tmp/board-serve.log`) starts when the port frees; the hook waits up to a few seconds for that. A board of
 * another project, an old board that cannot be stopped, and another program on the port are left as they are: one line
 * says so. It never throws.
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
  static probe(opts: { port: number; root: string; version: string }): Promise<IProbe> {
    return new Promise((done) => {
      const call = request(
        { host: BoardServe.HOST, port: opts.port, path: BoardServe.PAGE_PATH, method: 'GET' },
        (response) => {
          response.resume();

          const version = response.headers[BoardServe.IDENTITY_HEADER];

          if (typeof version !== 'string') {
            done({ state: 'other' });

            return;
          }

          const root = response.headers[BoardServe.ROOT_HEADER];

          // A board of the releases before the root header is a VULCAN board this session cannot stop or keep: stale.
          if (typeof root !== 'string') {
            done({ state: 'stale', version });

            return;
          }

          // The project comes first: several projects share a port, and another project's board is never touched.
          if (root !== opts.root) {
            done({ state: 'occupied', version, root });

            return;
          }

          done({
            state: version === opts.version ? 'board' : 'stale',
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

  /** Asks the board on `port` to stop; `stopped` on 200, `refused` on any other answer or a connection that fails. */
  static stop(opts: { port: number }): Promise<'stopped' | 'refused'> {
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
          done(response.statusCode === 200 ? 'stopped' : 'refused');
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

  /**
   * Waits for the port to free, or for a board of this project at the running version (another session's start won the
   * race) to answer. `false` when anything else still holds it after `BoardServe.STOP_MS`.
   */
  static async waitFree(opts: { port: number; root: string; version: string }): Promise<boolean> {
    const began = Date.now();

    while (Date.now() - began < BoardServe.STOP_MS) {
      const probe = await BoardAutoStart.probe(opts);

      if (probe.state === 'free' || probe.state === 'board') {
        return true;
      }

      await Bun.sleep(100);
    }

    return false;
  }

  static async tick(opts: { root: string; port?: number }): Promise<TAutoStart> {
    if (!BoardAutoStart.isOn({ root: opts.root })) {
      return 'off';
    }

    const root = realpathSync(opts.root);
    const port = opts.port ?? BoardServe.DEFAULT_PORT;
    const folder = ProjectTmp.projectOf({ root: opts.root });
    const probe = await BoardAutoStart.probe({ port, root, version: VULCAN_VERSION });

    if (probe.state === 'board') {
      return 'running';
    }

    if (probe.state === 'occupied') {
      const note = `vulcan: [session-start] port ${port} holds a VULCAN board of version ${probe.version} of another project (${probe.root}), so no board was started`;

      return Fallback.of({
        read: () => {
          mkdirSync(folder, { recursive: true });
          appendFileSync(join(folder, BoardServe.AUTO_LOG), `${note}\n`, { mode: 0o600 });
          StderrLogger.note(note);

          return 'occupied';
        },
        orElse: 'occupied',
      });
    }

    if (probe.state === 'stale') {
      const stopped = await BoardAutoStart.stop({ port });

      // A refused or reset stop may mean another session's start already won, or an old board that cannot be stopped:
      // probe once more before reporting.
      if (stopped !== 'stopped') {
        const again = await BoardAutoStart.probe({ port, root, version: VULCAN_VERSION });

        if (again.state === 'free') {
          // Fall through to the start below.
        } else if (again.state === 'board') {
          return 'running';
        } else {
          const note =
            again.state === 'stale'
              ? `vulcan: [session-start] port ${port} holds a VULCAN board of version ${again.version}; this session runs ${VULCAN_VERSION}: stop the old board by hand (its process is the one running vulcan board serve), and the next session starts its own`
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
      } else {
        const freed = await BoardAutoStart.waitFree({ port, root, version: VULCAN_VERSION });

        if (!freed) {
          const note = `vulcan: [session-start] port ${port} still holds a VULCAN board of version ${probe.version} after a stop: stop it by hand`;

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

        const again = await BoardAutoStart.probe({ port, root, version: VULCAN_VERSION });

        if (again.state === 'board') {
          return 'running';
        }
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
