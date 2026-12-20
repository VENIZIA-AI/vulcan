import { LoggerFactory } from '@venizia/ignis-helpers';
import { TextValue } from '@venizia/vulcan/board';

const logger = LoggerFactory.getLogger(['ingest']);

/**
 * A task run now and then every `everyMs`, never two at once. A run that fails is one logged line, and the next one tries
 * again. `stop` tells the run in flight to end and waits for it, so what it writes to can be closed after.
 */
export class IngestSweeper {
  private running: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly ending = new AbortController();

  constructor(
    private readonly opts: { run: (signal: AbortSignal) => Promise<void>; everyMs: number },
  ) {}

  /** Resolves when the first run is over. */
  start(): Promise<void> {
    if (this.ending.signal.aborted) {
      return Promise.resolve();
    }

    this.timer = setInterval(() => {
      return this.kick();
    }, this.opts.everyMs);

    return this.kick();
  }

  async stop(): Promise<void> {
    this.ending.abort();
    clearInterval(this.timer);
    await this.running;
  }

  private kick(): Promise<void> {
    this.running ??= this.once();

    return this.running;
  }

  private async once(): Promise<void> {
    try {
      await this.opts.run(this.ending.signal);
    } catch (error) {
      logger.error(`retention failed: ${TextValue.messageOf({ error })}`);
    } finally {
      this.running = undefined;
    }
  }
}
