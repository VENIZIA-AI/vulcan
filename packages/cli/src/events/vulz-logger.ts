import type { TLogLevel } from '@venizia/vulcan-okf';
import { createRequire } from 'node:module';
import type * as Winston from 'winston';
import { ActiveTransports } from '../transports/active.ts';
import { ShipperSpawner } from '../transports/spawner.ts';
import { EventConstants } from './common/index.ts';
import type { IEvent, TEventSource } from './common/index.ts';
import { FlowId } from './flow-id.ts';
import { EventLog } from './log.ts';
import { EventStoreError } from './store-error.ts';
import { EventStore } from './store.ts';
import type { IUsageCursor } from './store.ts';

/** The operator line: nothing, or a line on stderr for every event at or above `level`. */
export type TConsoleLine = { use: false } | { use: true; level: TLogLevel };

export interface IVulzLoggerOptions {
  root: string;
  source: TEventSource;
  console: TConsoleLine;
}

/** What `event` takes: everything `EventLog.build` takes, but the source, which the logger owns, and the `mark`, which is no longer written. */
export type TVulzEventInput = Omit<Parameters<typeof EventLog.build>[0], 'source' | 'mark'>;

/**
 * The levels, worst first. They are written here and not taken from `LogLevels` of the okf package: a hook loads this
 * file, and a hook loads no package.
 */
const CONSOLE_LEVELS: Record<TLogLevel, number> = {
  emerg: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
};

/**
 * The one writer of events. `event` and `commit` write rows to `vulz.db` with `bun:sqlite` before they return, in the
 * caller's process, and throw when they cannot: the database is not a winston transport, whose errors never leave `log()`.
 * winston is only for the console line, and it is loaded on the first line written (a synchronous `require`, because the
 * methods are synchronous): a hook, whose `console` is off, never loads it. A logger of a hook source (`*-hook`) uses the
 * one connection of the process and the short busy timeout.
 */
export class VulzLogger implements Disposable {
  private console: Winston.Logger | undefined;

  private constructor(
    private readonly store: EventStore,
    private readonly project: string,
    private readonly opts: IVulzLoggerOptions,
  ) {}

  /** Opens the database of the project and keeps the handle until `close`; throws when the project has no key. */
  static open(opts: IVulzLoggerOptions): VulzLogger {
    const project = EventStore.keyOf({ root: opts.root });
    const store = opts.source.endsWith(EventConstants.HOOK_SOURCE_SUFFIX)
      ? EventStore.hooked({ root: opts.root })
      : EventStore.open({ root: opts.root });

    return new VulzLogger(store, project, opts);
  }

  /** Commits events that were built elsewhere, with no console line, and closes; see `commit`. */
  static commit(opts: {
    root: string;
    source: TEventSource;
    events: IEvent[];
    cursor?: IUsageCursor;
  }): IEvent[] {
    using logger = VulzLogger.open({
      root: opts.root,
      source: opts.source,
      console: { use: false },
    });

    return logger.commit(opts);
  }

  /** Sets `id`, `ts`, `project` and `source`, and commits the event; returns it as stored. */
  event(opts: TVulzEventInput): IEvent {
    const [written] = this.commit({
      events: [EventLog.build({ ...opts, source: this.opts.source })],
    });

    if (written === undefined) {
      throw EventStoreError.of({ message: 'the event was not committed' });
    }

    return written;
  }

  /**
   * Commits the events in one transaction, with the usage `cursor` when there is one. Each gets this logger's `source` and
   * the project; a legacy `F-n` flow id is written as `VULZ-<key>-n`, and an id of another project is refused, so the
   * database never holds a flow of a project under the key of another. Returns the events as stored.
   */
  commit(opts: { events: IEvent[]; cursor?: IUsageCursor }): IEvent[] {
    const events = opts.events.map((event): IEvent => {
      const flowId =
        event.flowId === undefined
          ? undefined
          : FlowId.canon({ id: event.flowId, key: this.project });

      if (
        flowId !== undefined &&
        !flowId.startsWith(`${EventConstants.FLOW_PREFIX}-${this.project}-`)
      ) {
        throw EventStoreError.of({
          message: `flow ${flowId} is not a flow of project ${this.project}`,
        });
      }

      return {
        ...event,
        project: this.project,
        source: this.opts.source,
        ...(flowId === undefined ? {} : { flowId }),
      };
    });

    const transports = ActiveTransports.read({ root: this.opts.root });

    try {
      this.store.append({
        project: this.project,
        events,
        ...(opts.cursor === undefined ? {} : { cursor: opts.cursor }),
        transports,
      });
    } catch (error) {
      // A hook has no one to ask: the line it prints names what was lost, so a busy database is never a silent gap in the log.
      if (!this.opts.source.endsWith(EventConstants.HOOK_SOURCE_SUFFIX)) {
        throw error;
      }

      throw EventStoreError.of({
        message: `${error instanceof Error ? error.message : String(error)}; lost ${events
          .map((event) => {
            return `${event.type} ${event.id}`;
          })
          .join(', ')}`,
        cause: error,
      });
    }

    // After the commit, so a shipper that starts now finds the rows; at most one process is spawned.
    ShipperSpawner.after({ root: this.opts.root, db: this.store.database(), set: transports });

    if (this.opts.console.use) {
      for (const event of events) {
        this.consoleOf({ level: this.opts.console.level }).log(
          'info',
          `${event.flowId === undefined ? '' : `${event.flowId} `}${event.type}: ${event.summary}`,
        );
      }
    }

    return events;
  }

  close(): void {
    this.store.close();
    this.console?.close();
  }

  [Symbol.dispose](): void {
    this.close();
  }

  private consoleOf(opts: { level: TLogLevel }): Winston.Logger {
    if (this.console === undefined) {
      const winston: typeof Winston = createRequire(import.meta.url)('winston');

      // Every level goes to stderr: winston's Console writes to stdout for a level not listed, and stdout is what callers capture.
      this.console = winston.createLogger({
        levels: CONSOLE_LEVELS,
        level: opts.level,
        format: winston.format.printf((info) => {
          return `${info.level}: ${String(info.message)}`;
        }),
        transports: [new winston.transports.Console({ stderrLevels: Object.keys(CONSOLE_LEVELS) })],
      });
    }

    return this.console;
  }
}
