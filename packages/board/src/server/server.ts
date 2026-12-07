import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BoardRoutes, BoardServe, TextValue, VULCAN_VERSION } from '@venizia/vulcan/board';
import type { IBoardData, IThemeTokens, TBoardRoute } from '@venizia/vulcan/board';
import { LoggerFactory, LogLevels } from '@venizia/ignis-helpers';
import { BoardApplication } from './application.ts';
import type { IBoardRoutes } from './routes.ts';
import { BoardOpenFile } from './open-file.ts';
import { BoardPage } from '../page/page.ts';
import { BoardWatch } from './watch.ts';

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

interface IBoardServerRun {
  /** Unset until the application listens. */
  app?: BoardApplication;
  /** Resolved when `stop` has closed the server, by a signal or by the stop route: `serve` waits on it so its process ends. */
  closed: Promise<void>;
  close: () => void;
  /** The real path of the project root the board serves. */
  root: string;
  token: string;
  clients: Set<ReadableStreamDefaultController<Uint8Array>>;
  latest: string;
  max: number;
  stopWatch: () => void;
  timers: ReturnType<typeof setInterval>[];
  /** The address with the token, as printed. */
  url: string;
  openFolder?: string;
  openFileTtlMs: number;
  /** The page `openFile` wrote, if it is still there. */
  openFile?: { path: string; directory: string; timer: ReturnType<typeof setTimeout> };
}

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy':
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};
const STREAM_HEADERS = {
  'content-type': 'text/event-stream',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

const encoder = new TextEncoder();

/**
 * `vulcan board serve`: the board on 127.0.0.1, and a stream that sends the next snapshot when the event log changes.
 * It writes nothing of the project; every request must carry this run's token and a local Host and Origin.
 */
export class BoardServer {
  private static run: IBoardServerRun | undefined;

  /** Whether a request may be answered, and which route it asks for. Pure: no socket, so every refusal is tested alone. */
  static check(opts: {
    method: string;
    url: string;
    host: string | null;
    origin: string | null;
    port: number;
    token: string;
    hostname: string;
    /** Whether the request carries `x-vulcan-board-stop: 1`; only a stop request reads it. */
    stopHeader?: boolean;
  }): { status: number; route?: TBoardRoute } {
    const names = [
      `127.0.0.1:${opts.port}`,
      `localhost:${opts.port}`,
      `${opts.hostname.toLowerCase()}:${opts.port}`,
    ];
    const host = opts.host?.toLowerCase() ?? null;
    const origin = opts.origin?.toLowerCase() ?? null;

    if (host === null || !names.includes(host)) {
      return { status: 403 };
    }

    if (origin !== null && !names.some((name) => origin === `http://${name}`)) {
      return { status: 403 };
    }

    const url = new URL(opts.url);

    if (url.pathname === BoardServe.STOP_PATH) {
      return opts.method === 'POST' && opts.stopHeader === true
        ? { status: 200, route: BoardRoutes.STOP }
        : { status: 403 };
    }

    const given = url.searchParams.get(BoardServe.TOKEN_PARAM);

    if (given === null || !BoardServer.isToken({ given, token: opts.token })) {
      return { status: 403 };
    }

    if (opts.method !== 'GET') {
      return { status: 405 };
    }

    if (url.pathname === BoardServe.PAGE_PATH) {
      return { status: 200, route: BoardRoutes.PAGE };
    }

    return url.pathname === BoardServe.STREAM_PATH
      ? { status: 200, route: BoardRoutes.STREAM }
      : { status: 404 };
  }

  /** Starts the server on `port`; when it is busy, on a free one, unless `strictPort` (an explicit `--port`) makes that an error. */
  static async start(
    opts: IBoardServerOptions,
  ): Promise<{ url: string; fallback: string; note?: string; closed: Promise<void> }> {
    await BoardServer.stop();

    // The framework logs its start at `info` on stdout, where the board prints only its address.
    LoggerFactory.use({ level: LogLevels.WARN });

    const token = randomBytes(BoardServe.TOKEN_BYTES).toString('hex');
    const max = opts.maxSnapshotBytes ?? BoardServe.MAX_SNAPSHOT_BYTES;
    const hostname = opts.hostname ?? BoardServe.DEFAULT_HOSTNAME;
    const ended = Promise.withResolvers<void>();
    const run: IBoardServerRun = {
      root: opts.root,
      closed: ended.promise,
      close: ended.resolve,
      token,
      clients: new Set(),
      latest: BoardServer.frameOf({ data: opts.collect(), max }),
      max,
      stopWatch: () => undefined,
      timers: [],
      url: '',
      ...(opts.openFolder === undefined ? {} : { openFolder: opts.openFolder }),
      openFileTtlMs: opts.openFileTtlMs ?? BoardServe.OPEN_FILE_TTL_MS,
    };
    const routes = BoardServer.routesOf({
      run,
      hostname,
      collect: opts.collect,
      ...(opts.tokens === undefined ? {} : { tokens: opts.tokens }),
    });

    const listen = async (port: number): Promise<BoardApplication> => {
      const app = new BoardApplication({ port, routes });

      app.init();
      await app.start();

      return app;
    };

    let note: string | undefined;

    try {
      const result = await listen(opts.port);
      run.app = result;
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

      const result2 = await listen(0);
      run.app = result2;
      note = `port ${opts.port} is busy: using ${run.app.getServerPort()}`;
    }

    const port = run.app.getServerPort();

    const publish = (): void => {
      const data = BoardServer.snapshotOf({ collect: opts.collect });

      if (data === undefined) {
        return;
      }

      run.latest = BoardServer.frameOf({ data, max });

      for (const client of run.clients) {
        BoardServer.send({ clients: run.clients, client, text: run.latest });
      }
    };

    BoardServer.run = run;
    run.stopWatch = BoardWatch.start({ dir: opts.dir, onChange: publish });
    run.timers.push(
      setInterval(publish, BoardServe.REFRESH_MS),
      setInterval(() => {
        for (const client of run.clients) {
          BoardServer.send({ clients: run.clients, client, text: ': ping\n\n' });
        }
      }, BoardServe.HEARTBEAT_MS),
    );

    const path = BoardServer.pathWithToken({ path: BoardServe.PAGE_PATH, token });

    run.url = `http://${hostname}:${port}${path}`;

    return {
      url: run.url,
      fallback: `http://${BoardServe.HOST}:${port}${path}`,
      ...(note === undefined ? {} : { note }),
      closed: run.closed,
    };
  }

  /**
   * The page for the program that opens the browser: a file in a folder only its owner can enter, made in `openFolder`, that sends the
   * browser to the address with the token. The path is not a secret, so it may be in an argument list. The file is
   * removed by the first request that carries the token, after `openFileTtlMs` and when the server stops; a new call
   * removes the one before it. `undefined` when no server runs or the file cannot be written.
   */
  static openFile(): string | undefined {
    const { run } = BoardServer;

    if (run === undefined || run.openFolder === undefined) {
      return undefined;
    }

    BoardServer.dropOpenFile();

    try {
      const { path, directory } = BoardOpenFile.write({ folder: run.openFolder, url: run.url });
      const timer = setTimeout(() => BoardServer.dropOpenFile(), run.openFileTtlMs);

      timer.unref();
      run.openFile = { path, directory, timer };

      return path;
    } catch (error) {
      process.stderr.write(
        `board: cannot write the page that opens the browser: ${TextValue.messageOf({ error })}\n`,
      );

      return undefined;
    }
  }

  private static dropOpenFile(): void {
    const file = BoardServer.run?.openFile;

    if (BoardServer.run === undefined || file === undefined) {
      return;
    }

    BoardServer.run.openFile = undefined;
    clearTimeout(file.timer);

    try {
      BoardOpenFile.remove({ directory: file.directory });
    } catch (error) {
      process.stderr.write(
        `board: cannot remove ${file.directory}: ${TextValue.messageOf({ error })}\n`,
      );
    }
  }

  /** Stops the server, the watch and the timers, and ends every open stream. */
  static async stop(): Promise<void> {
    const { run } = BoardServer;

    if (run === undefined) {
      return;
    }

    BoardServer.dropOpenFile();
    BoardServer.run = undefined;
    run.stopWatch();

    for (const timer of run.timers) {
      clearInterval(timer);
    }

    for (const client of run.clients) {
      client.close();
    }

    try {
      await run.app?.stop();
    } finally {
      run.close();
    }
  }

  /** Both sides are hashed, so the comparison is over 32 bytes each whatever the token text is, multibyte included. */
  private static isToken(opts: { given: string; token: string }): boolean {
    const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

    return timingSafeEqual(digest(opts.given), digest(opts.token));
  }

  private static pathWithToken(opts: { path: string; token: string }): string {
    return `${opts.path}?${BoardServe.TOKEN_PARAM}=${opts.token}`;
  }

  /** The folded board, or `undefined` with one line on stderr when it cannot be read (a log file the user cannot open, say). */
  private static snapshotOf(opts: { collect: () => IBoardData }): IBoardData | undefined {
    try {
      return opts.collect();
    } catch (error) {
      process.stderr.write(`board: cannot read the board: ${TextValue.messageOf({ error })}\n`);

      return undefined;
    }
  }

  /** One SSE message: the snapshot, or a notice that it is over the cap in bytes. A JSON text has no raw line break, so it is one `data:` line. */
  private static frameOf(opts: { data: IBoardData; max: number }): string {
    const json = JSON.stringify(opts.data);

    return Buffer.byteLength(json) > opts.max ? 'data: {"tooLarge":true}\n\n' : `data: ${json}\n\n`;
  }

  /** A client whose stream errored is dropped; one that has not read what it was sent (a full queue) skips this message instead of piling up. */
  static send(opts: {
    clients: Set<ReadableStreamDefaultController<Uint8Array>>;
    client: ReadableStreamDefaultController<Uint8Array>;
    text: string;
  }): void {
    const { desiredSize } = opts.client;

    if (desiredSize === null) {
      opts.clients.delete(opts.client);

      return;
    }

    if (desiredSize > 0) {
      opts.client.enqueue(encoder.encode(opts.text));
    }
  }

  /** What the application answers: the gate, then the three routes, all over this run. */
  private static routesOf(opts: {
    run: IBoardServerRun;
    hostname: string;
    collect: () => IBoardData;
    tokens?: IThemeTokens;
  }): IBoardRoutes {
    const { run } = opts;

    return {
      gate: ({ request, port }) => {
        const verdict = BoardServer.check({
          method: request.method,
          url: request.url,
          host: request.headers.get('host'),
          origin: request.headers.get('origin'),
          port,
          token: run.token,
          hostname: opts.hostname,
          stopHeader: request.headers.get(BoardServe.STOP_HEADER) === '1',
        });

        if (verdict.route !== undefined) {
          BoardServer.dropOpenFile();

          return undefined;
        }

        return new Response(null, {
          status: verdict.status,
          headers: {
            [BoardServe.IDENTITY_HEADER]: VULCAN_VERSION,
            [BoardServe.ROOT_HEADER]: encodeURI(run.root),
          },
        });
      },
      page: () => {
        const data = BoardServer.snapshotOf({ collect: opts.collect });

        if (data === undefined) {
          return new Response(null, { status: 503 });
        }

        const live = {
          stream: BoardServer.pathWithToken({ path: BoardServe.STREAM_PATH, token: run.token }),
        };

        return new Response(BoardPage.render({ data: { ...data, live }, tokens: opts.tokens }), {
          headers: PAGE_HEADERS,
        });
      },
      stream: () => BoardServer.openStream({ run }),
      stop: () => {
        // The 200 goes out before the server closes: a stop that closes first resets the caller's connection.
        setTimeout(() => {
          BoardServer.stop().catch((error: unknown) => {
            process.stderr.write(
              `board: a stop request failed: ${TextValue.messageOf({ error })}\n`,
            );
          });
        }, 0);

        return new Response(null, { status: 200 });
      },
    };
  }

  private static openStream(opts: { run: IBoardServerRun }): Response {
    const { run } = opts;

    if (BoardServer.run !== run || run.clients.size >= BoardServe.MAX_STREAMS) {
      return new Response(null, { status: 503 });
    }

    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>(
      {
        start: (started) => {
          controller = started;
          run.clients.add(started);
          BoardServer.send({
            clients: run.clients,
            client: started,
            text: `retry: 3000\n\n${run.latest}`,
          });
        },
        cancel: () => {
          if (controller !== undefined) {
            run.clients.delete(controller);
          }
        },
      },
      new ByteLengthQueuingStrategy({ highWaterMark: 2 * run.max }),
    );

    return new Response(body, { headers: STREAM_HEADERS });
  }
}
