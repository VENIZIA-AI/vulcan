import { existsSync, readdirSync, statSync, watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { join } from 'node:path';
import {
  BaseService,
  BindingKeys,
  BindingNamespaces,
  BindingScopes,
  CoreBindings,
  inject,
  service,
} from '@venizia/ignis';
import { LoggerFactory } from '@venizia/ignis-helpers';
import { BoardServe, EventStoreConstants, TextValue } from '@venizia/vulcan/board';
import type { IBoardData } from '@venizia/vulcan/board';
import { BoardBindings } from './run.ts';
import type { IBoardRun } from './run.ts';

const logger = LoggerFactory.getLogger(['board']);

/**
 * The board of this run as the stream sends it: read when the event log changes (and every `REFRESH_MS`, for the
 * code host), told to every subscribed stream. It stops when the application starts to stop.
 */
@service({ scope: BindingScopes.SINGLETON })
export class BoardWatchService extends BaseService {
  static readonly KEY = BindingKeys.build<BoardWatchService>({
    namespace: BindingNamespaces.SERVICE,
    key: BoardWatchService.name,
  });

  /** The latest snapshot as one SSE `data` value: its JSON, or `{"tooLarge":true}` over the cap. */
  latest = '';
  private readonly listeners = new Set<(data: string) => unknown>();

  constructor(
    @inject({ key: BoardBindings.RUN }) private readonly run: IBoardRun,
    @inject({ key: CoreBindings.APPLICATION_SHUTDOWN_SIGNAL })
    private readonly stopping: AbortSignal,
  ) {
    super({ scope: BoardWatchService.name });
  }

  /** Reads the board once, which throws when it cannot be read, then watches the log folder until the stop. */
  start(): void {
    this.latest = this.dataOf({ data: this.run.collect() });

    const stopWatch = BoardWatchService.watch({
      dir: this.run.dir,
      onChange: () => {
        return this.publish();
      },
    });
    const refresh = setInterval(() => {
      return this.publish();
    }, BoardServe.REFRESH_MS);

    this.stopping.addEventListener(
      'abort',
      () => {
        stopWatch();
        clearInterval(refresh);
        this.listeners.clear();
      },
      { once: true },
    );
  }

  /** The folded board, or `undefined` with one logged line when it cannot be read (a log file the user cannot open, say). */
  snapshot(): IBoardData | undefined {
    try {
      return this.run.collect();
    } catch (error) {
      logger.error(`cannot read the board: ${TextValue.messageOf({ error })}`);

      return undefined;
    }
  }

  /** `listener` gets every new snapshot until the function returned is called. */
  subscribe(listener: (data: string) => unknown): () => void {
    this.listeners.add(listener);

    return () => {
      return this.listeners.delete(listener);
    };
  }

  get streams(): number {
    return this.listeners.size;
  }

  private publish(): void {
    const data = this.snapshot();

    if (data === undefined) {
      return;
    }

    this.latest = this.dataOf({ data });

    for (const listener of this.listeners) {
      listener(this.latest);
    }
  }

  /** A JSON text has no raw line break, so it is one `data:` line. */
  private dataOf(opts: { data: IBoardData }): string {
    const json = JSON.stringify(opts.data);

    return Buffer.byteLength(json) > this.run.maxSnapshotBytes ? '{"tooLarge":true}' : json;
  }

  /** The sizes and times of the database and its write-ahead log as one string: it differs whenever an event was committed. */
  static signatureOf(opts: { dir: string }): string {
    if (!existsSync(opts.dir)) {
      return '';
    }

    try {
      return readdirSync(opts.dir)
        .filter((name) => {
          return name === EventStoreConstants.FILE || name === `${EventStoreConstants.FILE}-wal`;
        })
        .sort()
        .map((name) => {
          const { size, mtimeMs } = statSync(join(opts.dir, name));

          return `${name}:${size}:${mtimeMs}`;
        })
        .join('|');
    } catch (error) {
      logger.error(`cannot read ${opts.dir}: ${TextValue.messageOf({ error })}`);

      return '';
    }
  }

  /**
   * Calls `onChange` once for a burst of changes. `fs.watch` is the quick path and a poll of the signature is the net:
   * `fs.watch` is not reliable on every filesystem, and the folder may not exist yet. Returns the function that stops it.
   */
  private static watch(opts: { dir: string; onChange: () => void }): () => void {
    let last = BoardWatchService.signatureOf({ dir: opts.dir });
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let watcher: FSWatcher | undefined;

    const check = (): void => {
      const now = BoardWatchService.signatureOf({ dir: opts.dir });

      if (now !== last) {
        last = now;
        opts.onChange();
      }
    };

    const schedule = (): void => {
      clearTimeout(debounce);
      debounce = setTimeout(check, BoardServe.DEBOUNCE_MS);
    };

    const attach = (): void => {
      if (watcher !== undefined || !existsSync(opts.dir)) {
        return;
      }

      try {
        watcher = watch(opts.dir, schedule);
        watcher.on('error', (error) => {
          logger.warn(`the watch of ${opts.dir} stopped (${error.message}); polling only`);
          watcher?.close();
        });
      } catch (error) {
        logger.warn(`cannot watch ${opts.dir} (${TextValue.messageOf({ error })}); polling only`);
      }
    };

    attach();

    const poll = setInterval(() => {
      attach();
      schedule();
    }, BoardServe.POLL_MS);

    return () => {
      clearInterval(poll);
      clearTimeout(debounce);
      watcher?.close();
    };
  }
}
