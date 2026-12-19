import 'reflect-metadata';
import { BaseApplication } from '@venizia/ignis';
import type { IApplicationInfo } from '@venizia/ignis';
import { HTTP, LoggerFactory } from '@venizia/ignis-helpers';
import { BoardServe, VULCAN_VERSION } from '@venizia/vulcan/board';
import { BoardController } from './board.controller.ts';
import { BoardGate } from './gate.ts';
import { BoardOpenFileService } from './open-file.service.ts';
import { BoardBindings } from './run.ts';
import type { IBoardRun } from './run.ts';
import { BoardWatchService } from './watch.service.ts';
import { DurationUnits } from '@venizia/ignis-helpers/common';

const logger = LoggerFactory.getLogger(['board']);

/** `vulcan board serve` as an application: one controller on 127.0.0.1, behind the board's gate. */
export class BoardApplication extends BaseApplication {
  private readonly run: IBoardRun;
  private readonly ended = Promise.withResolvers<void>();

  constructor(opts: { port: number; run: IBoardRun }) {
    super({
      scope: BoardApplication.name,
      config: {
        host: BoardServe.HOST,
        port: opts.port,
        path: { base: '/', isStrict: false },
        // A stream stays open while the page does; its heartbeat keeps it so, nothing here should cut it.
        server: {
          idleTimeout: { value: 0, unit: DurationUnits.SECOND },
          shutdownTimeout: { value: BoardServe.STOP_MS, unit: DurationUnits.MILLISECOND },
        },
      },
    });
    this.run = opts.run;
  }

  /** Resolved when a stop is done, whoever asked for it: a signal, `BoardServer.stop` or the stop route. */
  get closed(): Promise<void> {
    return this.ended.promise;
  }

  getAppInfo(): IApplicationInfo {
    return {
      name: '@venizia/vulcan-board',
      version: VULCAN_VERSION,
      description: 'The VULCAN board',
    };
  }

  staticConfigure(): void {}

  preConfigure(): void {
    this.bind({ key: BoardBindings.RUN }).toValue(this.run);
    this.bind({ key: BoardBindings.APPLICATION }).toValue(this);
    this.service(BoardWatchService);
    this.service(BoardOpenFileService);
    this.controller(BoardController);
  }

  /** The first read of the board happens before the port opens: a board that cannot be read is not served. */
  postConfigure(): void {
    this.get({ key: BoardWatchService.KEY }).start();
  }

  /** A route that throws is one logged line and an empty 500, never the framework's JSON error with its detail. */
  setupMiddlewares(): void {
    this.getServer().onError((error) => {
      logger.error(`a request failed: ${error.message}`);

      return new Response(null, { status: HTTP.ResultCodes.RS_5.InternalServerError });
    });
  }

  /** The page with the token for `url`, for the program that opens the browser; see `BoardOpenFileService`. */
  openFile(opts: { url: string }): string | undefined {
    return this.get({ key: BoardOpenFileService.KEY }).open(opts);
  }

  override async stop(): Promise<void> {
    try {
      await super.stop();
    } finally {
      this.ended.resolve();
    }
  }

  /** The board takes every setting from its arguments; the project's environment, which the framework checks, is not its own. */
  protected override validateEnvs(): void {
    logger.debug('the environment is not checked: the board reads none of it');
  }

  /**
   * The gate goes first: a refusal leaves before any answer or header of the framework's own, its favicon included. It
   * must stay synchronous and read no request context: it runs ahead of the framework's request frame.
   */
  protected override async registerDefaultMiddlewares(): Promise<void> {
    this.getServer().use(async (context, next) => {
      const refusal = BoardGate.refusalOf({
        request: context.req.raw,
        port: this.getServerPort(),
        token: this.run.token,
        hostname: this.run.hostname,
        root: this.run.root,
      });

      if (refusal !== undefined) {
        return refusal;
      }

      // A request with the token is the browser that was opened: the page that held the token is done.
      this.get({ key: BoardOpenFileService.KEY }).drop();
      await next();

      return undefined;
    });
    await super.registerDefaultMiddlewares();
  }
}
