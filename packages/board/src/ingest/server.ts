import { LoggerFactory, LogLevels } from '@venizia/ignis-helpers';
import { BoardServe, TextValue } from '@venizia/vulcan/board';
import type { EventStore } from '@venizia/vulcan/ingest';
import { IngestApplication } from './application.ts';
import { IngestBatches } from './batches.ts';
import { IngestConstants } from './constants.ts';
import { IngestDatabase } from './database.ts';
import { IngestHttp } from './http.ts';
import { IngestRetention } from './retention.ts';
import type { IIngestConfig } from './types.ts';

const logger = LoggerFactory.getLogger(['ingest']);

interface IRunning {
  app: IngestApplication;
  store: EventStore;
  timer: ReturnType<typeof setInterval>;
  /** The run of retention in flight: one at a time, and the database stays open until it ends. */
  sweeping: Promise<void> | undefined;
}

/** One ingest server in this process: its database, its listener and its retention. */
export class IngestServer {
  private static running: IRunning | undefined;

  /** `url` is where a proxy sends to; the `url` of a client ends with the same path. */
  static async start(opts: { config: IIngestConfig }): Promise<{ url: string }> {
    const { config } = opts;

    await IngestServer.stop();

    // The framework logs its start at `info` on stdout, where the server prints only its address.
    LoggerFactory.use({ level: LogLevels.WARN });

    const store = IngestDatabase.open({ folder: config.data });
    const db = store.database();
    const batches = new IngestBatches({
      db,
      quotaBytes: config.quotaBytes,
      // With retention off nothing is too old to store.
      maxAgeDays: config.retention.use ? config.retention.maxAgeDays : Number.POSITIVE_INFINITY,
    });
    const app = new IngestApplication({
      port: config.http.port,
      http: new IngestHttp({ db, batches, base: config.http.base }),
    });

    try {
      app.init();
      await app.start();
    } catch (error) {
      store.close();

      throw error;
    }

    const running: IRunning = {
      app,
      store,
      sweeping: undefined,
      timer: setInterval(() => IngestServer.kick({ running, config }), IngestConstants.SWEEP_MS),
    };

    IngestServer.running = running;
    IngestServer.kick({ running, config });
    await running.sweeping;

    return { url: `http://${BoardServe.HOST}:${app.getServerPort()}${config.http.base}` };
  }

  static async stop(): Promise<void> {
    const { running } = IngestServer;

    if (running === undefined) {
      return;
    }

    IngestServer.running = undefined;
    clearInterval(running.timer);

    try {
      await running.app.stop();
      await running.sweeping;
    } finally {
      running.store.close();
    }
  }

  /** Starts a run of retention unless it is off or one is still going. */
  private static kick(opts: { running: IRunning; config: IIngestConfig }): void {
    const { running, config } = opts;

    if (config.retention.use && running.sweeping === undefined) {
      running.sweeping = IngestServer.sweep({ running, limits: config.retention });
    }
  }

  /** A run that fails is one logged line; the next one tries again. */
  private static async sweep(opts: {
    running: IRunning;
    limits: { maxAgeDays: number; maxBytes: number };
  }): Promise<void> {
    const { running, limits } = opts;
    const { maxAgeDays, maxBytes } = limits;

    try {
      await IngestRetention.run({ store: running.store, now: Date.now(), maxAgeDays, maxBytes });

      const warning = IngestRetention.warningOf({ fileBytes: running.store.liveBytes(), maxBytes });

      if (warning !== undefined) {
        logger.warn(warning);
      }
    } catch (error) {
      logger.error(`retention failed: ${TextValue.messageOf({ error })}`);
    } finally {
      running.sweeping = undefined;
    }
  }
}
