import { randomBytes } from 'node:crypto';
import { BoardServe, TextValue } from '@venizia/vulcan/board';
import type { IBoardData, IThemeTokens } from '@venizia/vulcan/board';
import { LoggerFactory, LogLevels } from '@venizia/ignis-helpers';
import { BoardApplication } from './application.ts';
import type { IBoardRun } from './run.ts';

const logger = LoggerFactory.getLogger(['board']);

interface IBoardServerOptions {
  port: number;
  /** The real path of the project root the board serves, named on every refusal. */
  root: string;
  /** With an explicit `--port`, a busy port is an error and not a fallback to another one. */
  strictPort?: boolean;
  /** The name of the address; default `BoardServe.DEFAULT_HOSTNAME`. The server still listens on 127.0.0.1 only. */
  hostname?: string;
  /** The folder that holds the event database (`vulz.db` and its log files) to watch; a read of the board happens when it changes. */
  dir: string;
  /** The folded board, as `vulcan board show` makes it. */
  collect: () => IBoardData;
  /** The design tokens of the page; default the default preset. */
  tokens?: IThemeTokens;
  maxSnapshotBytes?: number;
  /** The folder for the page `openFile` writes: the project's tmp folder. */
  openFolder?: string;
  /** How long that page stays when nothing reads the board; default `BoardServe.OPEN_FILE_TTL_MS`. */
  openFileTtlMs?: number;
}

/**
 * `vulcan board serve`: the board on 127.0.0.1, and a stream that sends the next snapshot when the event log changes.
 * It writes nothing of the project; every request must carry this run's token and a local Host and Origin.
 */
export class BoardServer {
  private static app: { instance: BoardApplication; url: string } | undefined;

  /** Starts the server on `port`; when it is busy, on a free one, unless `strictPort` (an explicit `--port`) makes that an error. */
  static async start(
    opts: IBoardServerOptions,
  ): Promise<{ url: string; fallback: string; note?: string; closed: Promise<void> }> {
    await BoardServer.stop();

    // The framework logs its start at `info` on stdout, where the board prints only its address.
    LoggerFactory.use({ level: LogLevels.WARN });

    const token = randomBytes(BoardServe.TOKEN_BYTES).toString('hex');
    const hostname = opts.hostname ?? BoardServe.DEFAULT_HOSTNAME;
    const run: IBoardRun = {
      token,
      root: opts.root,
      hostname,
      dir: opts.dir,
      collect: opts.collect,
      ...(opts.tokens === undefined ? {} : { tokens: opts.tokens }),
      maxSnapshotBytes: opts.maxSnapshotBytes ?? BoardServe.MAX_SNAPSHOT_BYTES,
      ...(opts.openFolder === undefined ? {} : { openFolder: opts.openFolder }),
      openFileTtlMs: opts.openFileTtlMs ?? BoardServe.OPEN_FILE_TTL_MS,
    };

    let note: string | undefined;
    let app = new BoardApplication({ port: opts.port, run });

    try {
      await BoardServer.listen({ app });
    } catch (error) {
      if (
        opts.port === 0 ||
        opts.strictPort === true ||
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'EADDRINUSE'
      ) {
        throw error;
      }

      app = new BoardApplication({ port: 0, run });
      await BoardServer.listen({ app });
      note = `port ${opts.port} is busy: using ${app.getServerPort()}`;
    }

    const port = app.getServerPort();
    const path = `${BoardServe.PAGE_PATH}?${BoardServe.TOKEN_PARAM}=${token}`;
    const url = `http://${hostname}:${port}${path}`;

    BoardServer.app = { instance: app, url };

    return {
      url,
      fallback: `http://${BoardServe.HOST}:${port}${path}`,
      ...(note === undefined ? {} : { note }),
      closed: app.closed,
    };
  }

  /** The page for the program that opens the browser; `undefined` when no server runs or the file cannot be written. */
  static openFile(): string | undefined {
    return BoardServer.app?.instance.openFile({ url: BoardServer.app.url });
  }

  /** Stops the server, which ends the watch, every open stream and the page `openFile` wrote. */
  static async stop(): Promise<void> {
    const { app } = BoardServer;

    BoardServer.app = undefined;
    await app?.instance.stop();
  }

  /** A start that fails stops what it booted, so nothing of it lives on beside the next try. */
  private static async listen(opts: { app: BoardApplication }): Promise<void> {
    try {
      opts.app.init();
      await opts.app.start();
    } catch (error) {
      try {
        await opts.app.stop();
      } catch (stopError) {
        logger.warn(
          `a start that failed did not stop: ${TextValue.messageOf({ error: stopError })}`,
        );
      }

      throw error;
    }
  }
}
