import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { StderrLogger } from '@venizia/vulcan-okf';
import { LocalSettings } from '../common/local-settings.ts';
import { EventSettings } from '../events/settings.ts';
import { ProjectTmp } from '../hooks/project-tmp.ts';
import { VULCAN_VERSION } from '../common/paths.ts';
import {
  AutoStartOutcomes,
  BoardFlags,
  BoardPortStates,
  BoardServe,
  BoardStopReplies,
} from './common/index.ts';
import type { TAutoStart, TBoardPortState, TBoardStopReply } from './common/index.ts';
import { Fallback } from '../common/fallback.ts';
import { BoardDispatch } from './dispatch.ts';

/** The states `waitFree` stops on before its time is up. */
const SETTLED = new Set<TBoardPortState>([
  BoardPortStates.FREE,
  BoardPortStates.BOARD,
  BoardPortStates.OCCUPIED,
]);

/** What answers on the port, read from the identity headers. */
interface IProbe {
  state: TBoardPortState;
  /** The version and project root (as `encodeURI` writes it) the answering board reports, when it is a VULCAN board. */
  version?: string;
  root?: string;
}

/** The variables a started board keeps: where programs are, who runs them and the language; no session id, actor or key. */
const KEPT_ENV = new Set(['PATH', 'HOME', 'TMPDIR', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'LANG']);

/**
 * `board.serve.autoStart` (in the person's own `.agents/local/profile.json`) at the start of a session: with the event log on
 * and a VULCAN board of this project at the running version answering on the port, nothing is started. A board of this
 * project at another version is asked to stop over the header-guarded stop endpoint, and a new `vulcan board serve --port
 * <port>` (a detached process of the project's own install, never a lookup on `PATH`, a trimmed environment, its output in
 * `.agents/tmp/board-serve.log`) starts when the port frees; the hook waits up to a few seconds for that. A board of
 * another project, a board from before the root header (never asked to stop), a board that does not stop, and another program
 * on the port are left as they are: one line says so. It never throws.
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
            done({ state: BoardPortStates.OTHER });

            return;
          }

          const root = response.headers[BoardServe.ROOT_HEADER];

          // A board of the releases before the root header: stale, and with no root, so it is never asked to stop.
          if (typeof root !== 'string') {
            done({ state: BoardPortStates.STALE, version });

            return;
          }

          // The project comes first: several projects share a port, and another project's board is never touched.
          if (root !== encodeURI(opts.root)) {
            done({ state: BoardPortStates.OCCUPIED, version, root });

            return;
          }

          done({
            state: version === opts.version ? BoardPortStates.BOARD : BoardPortStates.STALE,
            version,
            root,
          });
        },
      );

      call.setTimeout(BoardServe.PROBE_MS, () => {
        call.destroy();
        done({ state: BoardPortStates.OTHER });
      });
      call.on('error', (error: NodeJS.ErrnoException) => {
        return done({
          state: error.code === 'ECONNREFUSED' ? BoardPortStates.FREE : BoardPortStates.OTHER,
        });
      });
      call.end();
    });
  }

  /** Asks the board on `port` to stop; `stopped` on 200, `refused` on any other answer or a connection that fails. */
  static stop(opts: { port: number }): Promise<TBoardStopReply> {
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
          done(response.statusCode === 200 ? BoardStopReplies.STOPPED : BoardStopReplies.REFUSED);
        },
      );

      call.setTimeout(BoardServe.PROBE_MS, () => {
        call.destroy();
        done(BoardStopReplies.REFUSED);
      });
      call.on('error', () => {
        return done(BoardStopReplies.REFUSED);
      });
      call.end();
    });
  }

  /**
   * Waits for the port to free after a stop. It ends early when a board of this project at the running version (another
   * session's start won the race) or a board of another project answers; else it gives the last probe after `BoardServe.STOP_MS`.
   */
  static async waitFree(opts: { port: number; root: string; version: string }): Promise<IProbe> {
    const began = Date.now();

    for (;;) {
      const probe = await BoardAutoStart.probe(opts);

      if (SETTLED.has(probe.state) || Date.now() - began >= BoardServe.STOP_MS) {
        return probe;
      }

      await Bun.sleep(100);
    }
  }

  static async tick(opts: { root: string; port?: number }): Promise<TAutoStart> {
    if (!BoardAutoStart.isOn({ root: opts.root })) {
      return AutoStartOutcomes.OFF;
    }

    const root = realpathSync(opts.root);
    const port = opts.port ?? BoardServe.DEFAULT_PORT;
    const folder = ProjectTmp.projectOf({ root: opts.root });
    const target = { port, root, version: VULCAN_VERSION };
    const probe = await BoardAutoStart.probe(target);
    const prefix = `vulcan: [session-start] port ${port}`;
    const foreign = `${prefix} is held by something that is not a VULCAN board, so no board was started`;

    const occupied = (occupant: { probe: IProbe }): string => {
      return `${prefix} holds a VULCAN board of version ${occupant.probe.version} of another project (${occupant.probe.root}), so no board was started`;
    };

    if (probe.state === BoardPortStates.BOARD) {
      return AutoStartOutcomes.RUNNING;
    }

    // A board this session could not run is said once, before any port is probed again or a board is stopped.
    const bin = BoardDispatch.binFor({ cwd: opts.root });

    if (typeof bin === 'string') {
      return BoardAutoStart.report({
        folder,
        line: `vulcan: [session-start] no board was started: ${bin}`,
        outcome: AutoStartOutcomes.FAILED,
      });
    }

    if (probe.state === BoardPortStates.OCCUPIED) {
      return BoardAutoStart.report({
        folder,
        line: occupied({ probe }),
        outcome: AutoStartOutcomes.OCCUPIED,
      });
    }

    if (probe.state === BoardPortStates.OTHER) {
      return BoardAutoStart.report({ folder, line: foreign, outcome: AutoStartOutcomes.FOREIGN });
    }

    // A board that names no project cannot tell whose it is: it is never asked to stop.
    if (probe.state === BoardPortStates.STALE && probe.root === undefined) {
      return BoardAutoStart.report({
        folder,
        line: `vulcan: [session-start] a VULCAN board from before ${BoardServe.STOP_SINCE} holds port ${port}; stop it with Ctrl+C where it runs, or end its vulcan board serve process; this session runs ${VULCAN_VERSION}`,
        outcome: AutoStartOutcomes.STALE,
      });
    }

    if (probe.state === BoardPortStates.STALE) {
      const stopped = await BoardAutoStart.stop({ port });
      // A refused or reset stop may mean another session's start already won, or a board that cannot be stopped:
      // probe once more before reporting.
      const after = await (stopped === BoardStopReplies.STOPPED
        ? BoardAutoStart.waitFree(target)
        : BoardAutoStart.probe(target));

      if (after.state === BoardPortStates.BOARD) {
        return AutoStartOutcomes.RUNNING;
      }

      if (after.state === BoardPortStates.OCCUPIED) {
        return BoardAutoStart.report({
          folder,
          line: occupied({ probe: after }),
          outcome: AutoStartOutcomes.OCCUPIED,
        });
      }

      if (after.state === BoardPortStates.OTHER && stopped === BoardStopReplies.STOPPED) {
        return BoardAutoStart.report({ folder, line: foreign, outcome: AutoStartOutcomes.FOREIGN });
      }

      if (after.state !== BoardPortStates.FREE) {
        const line =
          stopped === BoardStopReplies.STOPPED
            ? `${prefix} still holds a VULCAN board of version ${probe.version} after a stop: stop it by hand`
            : after.state === BoardPortStates.STALE
              ? `${prefix} holds a VULCAN board of version ${after.version}; this session runs ${VULCAN_VERSION}: stop that board by hand (its process is the one running vulcan board serve), and the next session starts its own`
              : `${prefix} holds a VULCAN board of version ${probe.version} that did not answer a stop: stop it by hand`;

        return BoardAutoStart.report({ folder, line, outcome: AutoStartOutcomes.STALE });
      }
    }

    const spawned: TAutoStart = Fallback.of({
      read: () => {
        mkdirSync(folder, { recursive: true });

        const log = openSync(join(folder, BoardServe.AUTO_LOG), 'a', 0o600);
        const env = Object.fromEntries(
          Object.entries(process.env).filter(([name]) => {
            return KEPT_ENV.has(name) || name.startsWith('LC_');
          }),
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

        child.on('error', () => {
          return undefined;
        });
        child.unref();
        closeSync(log);

        return AutoStartOutcomes.STARTED;
      },
      orElse: AutoStartOutcomes.FAILED,
    });

    if (spawned !== AutoStartOutcomes.STARTED) {
      return spawned;
    }

    // Another session's board may have taken the port since the probe: this child then loses on EADDRINUSE and exits.
    const after = await BoardAutoStart.probe(target);

    return after.state === BoardPortStates.BOARD
      ? AutoStartOutcomes.RUNNING
      : AutoStartOutcomes.STARTED;
  }

  /** One line in the auto-start log and on stderr, and the outcome; a log that cannot be written changes nothing. */
  private static report(opts: { folder: string; line: string; outcome: TAutoStart }): TAutoStart {
    return Fallback.of({
      read: () => {
        mkdirSync(opts.folder, { recursive: true });
        appendFileSync(join(opts.folder, BoardServe.AUTO_LOG), `${opts.line}\n`, { mode: 0o600 });
        StderrLogger.note(opts.line);

        return opts.outcome;
      },
      orElse: opts.outcome,
    });
  }
}
