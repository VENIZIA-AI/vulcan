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
  sweep: ReturnType<typeof setInterval>;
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
    const batches = new IngestBatches({ db, quotaBytes: config.quotaBytes });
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

    IngestServer.sweep({ store, config });

    const sweep = setInterval(
      () => IngestServer.sweep({ store, config }),
      IngestConstants.SWEEP_MS,
    );

    IngestServer.running = { app, store, sweep };

    return { url: `http://${BoardServe.HOST}:${app.getServerPort()}${config.http.base}` };
  }

  static async stop(): Promise<void> {
    const { running } = IngestServer;

    if (running === undefined) {
      return;
    }

    IngestServer.running = undefined;
    clearInterval(running.sweep);

    try {
      await running.app.stop();
    } finally {
      running.store.close();
    }
  }

  /** A run that fails is one logged line; the next one tries again. */
  private static sweep(opts: { store: EventStore; config: IIngestConfig }): void {
    const { days, bytes } = opts.config.retention;

    try {
      IngestRetention.run({
        store: opts.store,
        now: Date.now(),
        maxAgeDays: days,
        maxBytes: bytes,
      });
    } catch (error) {
      logger.error(`retention failed: ${TextValue.messageOf({ error })}`);
    }
  }
}
