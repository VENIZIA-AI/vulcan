import { LoggerFactory, LogLevels } from '@venizia/ignis-helpers';
import { BoardServe } from '@venizia/vulcan/board';
import type { EventStore } from '@venizia/vulcan/ingest';
import { IngestApplication } from './application.ts';
import { IngestBatches } from './batches.ts';
import { IngestConstants } from './constants.ts';
import { IngestDatabase } from './database.ts';
import { IngestHTTP } from './http.ts';
import { IngestRetention } from './retention.ts';
import { IngestSweeper } from './sweeper.ts';
import { IngestTcp } from './tcp.ts';
import type { IIngestConfig } from './types.ts';
import { IngestUdp } from './udp.ts';

const logger = LoggerFactory.getLogger(['ingest']);

/** The one ingest server of this process. */
export class IngestServer {
  private static app: IngestApplication | undefined;

  /**
   * `url` is where a proxy sends to; the `url` of a client ends with the same path. `undefined` when a stop came before the
   * port opened. `prepare` gets the application before it starts, to hear the signals that stop it.
   */
  static async start(opts: {
    config: IIngestConfig;
    prepare?: (app: IngestApplication) => void;
  }): Promise<{ url: string; tcp?: string; udp?: string; closed: Promise<void> } | undefined> {
    const { config } = opts;

    await IngestServer.stop();

    // The framework logs its start at `info` on stdout, where the server prints only its address.
    LoggerFactory.use({ level: LogLevels.WARN });

    const app = IngestServer.applicationOf({ config });

    IngestServer.app = app;
    opts.prepare?.(app);

    try {
      app.init();
      await app.start();

      // A stop that came while the other listeners opened: there is no port to say.
      if (app.isStopping) {
        await app.closed;

        return undefined;
      }
    } catch (error) {
      if (app.isStopping) {
        await app.closed;

        return undefined;
      }

      await app.stop();

      throw error;
    }

    const path = config.http.base;

    return {
      url: `http://${BoardServe.HOST}:${app.getServerPort()}${path}`,
      ...(config.tcp === undefined
        ? {}
        : { tcp: `tcp://${IngestServer.hostOf(config.tcp)}:${app.tcpPort}` }),
      ...(config.udp === undefined
        ? {}
        : { udp: `udp://${IngestServer.hostOf(config.udp)}:${app.udpPort}` }),
      closed: app.closed,
    };
  }

  /** An IPv6 address stands in brackets in a URL. */
  private static hostOf(opts: { host: string }): string {
    return opts.host.includes(':') ? `[${opts.host}]` : opts.host;
  }

  static async stop(): Promise<void> {
    const { app } = IngestServer;

    IngestServer.app = undefined;
    await app?.stop();
  }

  private static applicationOf(opts: { config: IIngestConfig }): IngestApplication {
    const { config } = opts;
    const { retention } = config;
    const store = IngestDatabase.open({ folder: config.data });
    const db = store.database();
    const batches = new IngestBatches({
      db,
      quotaBytes: config.quotaBytes,
      // With retention off nothing is too old to store.
      maxAgeDays: retention.use ? retention.maxAgeDays : Number.POSITIVE_INFINITY,
    });

    return new IngestApplication({
      port: config.http.port,
      base: config.http.base,
      http: new IngestHTTP({ db, batches }),
      store,
      ...(config.tcp === undefined
        ? {}
        : { tcp: new IngestTcp({ config: config.tcp, db, batches }) }),
      ...(config.udp === undefined
        ? {}
        : { udp: new IngestUdp({ config: config.udp, db, batches }) }),
      ...(retention.use
        ? {
            sweeper: new IngestSweeper({
              everyMs: IngestConstants.SWEEP_MS,
              run: (signal) => {
                return IngestServer.sweep({ store, signal, limits: retention });
              },
            }),
          }
        : {}),
    });
  }

  private static async sweep(opts: {
    store: EventStore;
    signal: AbortSignal;
    limits: { maxAgeDays: number; maxBytes: number };
  }): Promise<void> {
    const { store, signal } = opts;
    const { maxAgeDays, maxBytes } = opts.limits;

    await IngestRetention.run({ store, signal, now: Date.now(), maxAgeDays, maxBytes });

    if (signal.aborted) {
      return;
    }

    const warning = IngestRetention.warningOf({ fileBytes: store.liveBytes(), maxBytes });

    if (warning !== undefined) {
      logger.warn(warning);
    }
  }
}
