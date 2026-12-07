import 'reflect-metadata';
import { BaseApplication } from '@venizia/ignis';
import type { IApplicationInfo } from '@venizia/ignis';
import { BoardServe, VULCAN_VERSION } from '@venizia/vulcan/board';
import { BoardController } from './board.controller.ts';
import { BoardBindings } from './routes.ts';
import type { IBoardRoutes } from './routes.ts';

/** `vulcan board serve` as an application: one controller on 127.0.0.1, behind the board's gate. */
export class BoardApplication extends BaseApplication {
  private readonly routes: IBoardRoutes;

  constructor(opts: { port: number; routes: IBoardRoutes }) {
    super({
      scope: BoardApplication.name,
      config: {
        host: BoardServe.HOST,
        port: opts.port,
        path: { base: '/', isStrict: false },
        // A stream stays open while the page does; the heartbeat keeps proxies awake, nothing here should cut it.
        server: { idleTimeout: 0, shutdownTimeout: BoardServe.STOP_MS },
      },
    });
    this.routes = opts.routes;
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
    this.bind({ key: BoardBindings.ROUTES }).toValue(this.routes);
    this.controller(BoardController);
  }

  postConfigure(): void {}

  /** A route that throws is one line on stderr and an empty 500, never the framework's JSON error with its detail. */
  setupMiddlewares(): void {
    this.getServer().onError((error) => {
      process.stderr.write(`board: a request failed: ${error.message}\n`);

      return new Response(null, { status: 500 });
    });
  }

  /** The gate goes first: a refusal leaves before any answer or header of the framework's own, its favicon included. */
  protected override async registerDefaultMiddlewares(): Promise<void> {
    this.getServer().use(async (context, next) => {
      const refusal = this.routes.gate({ request: context.req.raw, port: this.getServerPort() });

      if (refusal !== undefined) {
        return refusal;
      }

      await next();

      return undefined;
    });
    await super.registerDefaultMiddlewares();
  }
}
