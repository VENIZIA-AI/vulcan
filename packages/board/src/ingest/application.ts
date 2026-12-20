import 'reflect-metadata';
import { BaseApplication } from '@venizia/ignis';
import type { IApplicationInfo } from '@venizia/ignis';
import { LoggerFactory } from '@venizia/ignis-helpers';
import { DurationUnits, SizeUnits } from '@venizia/ignis-helpers/common';
import { BoardServe, VULCAN_VERSION } from '@venizia/vulcan/board';
import type { EventStore } from '@venizia/vulcan/ingest';
import { IngestBindings } from './bindings.ts';
import { IngestConstants, IngestStatuses } from './constants.ts';
import { IngestController } from './controller.ts';
import { IngestHTTP } from './http.ts';
import type { IngestSweeper } from './sweeper.ts';
import type { IngestTcp } from './tcp.ts';
import type { IngestUdp } from './udp.ts';

const logger = LoggerFactory.getLogger(['ingest']);

/**
 * One ingest server: the http listener, its retention and its database. It binds 127.0.0.1 and takes no host: a TLS proxy
 * stands in front of it. Retention runs once before the port opens. A stop, whoever asks for it, closes the database after
 * the retention run in flight has ended.
 */
export class IngestApplication extends BaseApplication {
  private readonly http: IngestHTTP;
  private readonly store: EventStore;
  private readonly sweeper: IngestSweeper | undefined;
  private readonly tcp: IngestTcp | undefined;
  private tcpListening: number | undefined;
  private readonly udp: IngestUdp | undefined;
  private udpListening: number | undefined;
  private readonly ended = Promise.withResolvers<void>();
  private releasing: Promise<void> | undefined;
  private isAskedToStop = false;

  constructor(opts: {
    port: number;
    base: string;
    http: IngestHTTP;
    store: EventStore;
    /** `undefined` when retention is off. */
    sweeper?: IngestSweeper;
    /** `undefined` when the config has no `tcp`. */
    tcp?: IngestTcp;
    /** `undefined` when the config has no `udp`. */
    udp?: IngestUdp;
  }) {
    super({
      scope: IngestApplication.name,
      config: {
        host: BoardServe.HOST,
        port: opts.port,
        path: { base: opts.base, isStrict: false },
        server: {
          idleTimeout: { value: IngestConstants.IDLE_S, unit: DurationUnits.SECOND },
          maxRequestBodySize: { value: IngestConstants.MAX_BODY_BYTES, unit: SizeUnits.BYTE },
          shutdownTimeout: { value: IngestConstants.STOP_MS, unit: DurationUnits.MILLISECOND },
        },
      },
    });
    this.http = opts.http;
    this.store = opts.store;
    this.sweeper = opts.sweeper;
    this.tcp = opts.tcp;
    this.udp = opts.udp;
  }

  /** The port of the tcp listener, once it listens. */
  get tcpPort(): number | undefined {
    return this.tcpListening;
  }

  /** The port of the udp listener, once it listens. */
  get udpPort(): number | undefined {
    return this.udpListening;
  }

  /** Resolved when a stop is done. */
  get closed(): Promise<void> {
    return this.ended.promise;
  }

  /** Whether a stop was asked for: a start that fails then is no failure. */
  get isStopping(): boolean {
    return this.isAskedToStop;
  }

  getAppInfo(): IApplicationInfo {
    return {
      name: '@venizia/vulcan-board',
      version: VULCAN_VERSION,
      description: 'A VULCAN ingest server',
    };
  }

  staticConfigure(): void {}

  preConfigure(): void {
    this.bind({ key: IngestBindings.HTTP }).toValue(this.http);
    this.controller(IngestController);
  }

  /**
   * None of the framework's: its request log reads a JSON body sent to a path that is no route, before the 404 and with no
   * token judged, and its favicon answers a path that is no route. A server writes no access log: its proxy does.
   */
  protected override registerDefaultMiddlewares(): Promise<void> {
    return Promise.resolve();
  }

  /** The framework opens the port after this: no request meets a database that the first retention run still holds. */
  async postConfigure(): Promise<void> {
    await this.sweeper?.start();
  }

  /** The tcp and udp listeners open after the http one, so retention has run by then too. */
  override async start(): Promise<void> {
    await super.start();
    const result = await this.tcp?.listen();
    this.tcpListening = result;
    const udpPort = await this.udp?.listen();
    this.udpListening = udpPort;
  }

  /** A path that is no route and a route that throws answer as the server does: the version and the status, nothing else. */
  setupMiddlewares(): void {
    const server = this.getServer();

    server.notFound(() => {
      return IngestHTTP.said({ status: IngestStatuses.NOT_FOUND });
    });
    server.onError((error) => {
      logger.error(`a request failed: ${error.message}`);

      return IngestHTTP.said({ status: IngestStatuses.FAILED });
    });
  }

  override async stop(): Promise<void> {
    this.isAskedToStop = true;

    try {
      await super.stop();
    } finally {
      this.releasing ??= this.release();
      await this.releasing;
    }
  }

  /** The server takes every setting from its config file; the environment, which the framework checks, is not its own. */
  protected override validateEnvs(): void {
    logger.debug('the environment is not checked: an ingest server reads none of it');
  }

  /** A request still being read answers 503 from here on; the database closes when retention has let it go. */
  private async release(): Promise<void> {
    try {
      this.http.close();
      this.udp?.close();
      await this.tcp?.close();
      await this.sweeper?.stop();
    } finally {
      this.store.close();
      this.ended.resolve();
    }
  }
}
