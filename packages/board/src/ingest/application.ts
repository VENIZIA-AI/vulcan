import 'reflect-metadata';
import { BaseApplication } from '@venizia/ignis';
import type { IApplicationInfo } from '@venizia/ignis';
import { LoggerFactory } from '@venizia/ignis-helpers';
import { BoardServe, VULCAN_VERSION } from '@venizia/vulcan/board';
import { IngestConstants } from './constants.ts';
import type { IngestHttp } from './http.ts';

const logger = LoggerFactory.getLogger(['ingest']);

/**
 * The http listener of an ingest server. It binds 127.0.0.1 and takes no host: a TLS proxy stands in front of it. Every
 * request is answered by `IngestHttp`, which reads the raw body.
 */
export class IngestApplication extends BaseApplication {
  private readonly http: IngestHttp;

  constructor(opts: { port: number; http: IngestHttp }) {
    super({
      scope: IngestApplication.name,
      config: {
        host: BoardServe.HOST,
        port: opts.port,
        path: { base: '/', isStrict: false },
        server: {
          maxRequestBodySize: IngestConstants.MAX_BODY_BYTES,
          shutdownTimeout: IngestConstants.STOP_MS,
        },
      },
    });
    this.http = opts.http;
  }

  getAppInfo(): IApplicationInfo {
    return {
      name: '@venizia/vulcan-board',
      version: VULCAN_VERSION,
      description: 'A VULCAN ingest server',
    };
  }

  staticConfigure(): void {}

  preConfigure(): void {}

  postConfigure(): void {}

  setupMiddlewares(): void {}

  /** The server takes every setting from its config file; the environment, which the framework checks, is not its own. */
  protected override validateEnvs(): void {
    logger.debug('the environment is not checked: an ingest server reads none of it');
  }

  /** Answered ahead of the framework's own middlewares: none of them may read a body or log a request. */
  protected override async registerDefaultMiddlewares(): Promise<void> {
    this.getServer().use(async (context) => {
      const answer = await this.http.answer({ request: context.req.raw });

      return answer;
    });
    await super.registerDefaultMiddlewares();
  }
}
