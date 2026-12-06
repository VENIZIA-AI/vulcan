import { createRequire } from 'node:module';
import { LogLevels, VulcanError } from '@venizia/vulcan-okf';
import type { TLogLevel } from '@venizia/vulcan-okf';
import type * as Winston from 'winston';
import { EventStore } from './store.ts';
import { EventSettings } from './settings.ts';
import { EventLog } from './log.ts';
import type { IEvent, TEventSource } from './common/index.ts';

/** The operator line: nothing, or a line on stderr for every event at or above `level`. */
export type TConsoleLine = { use: false } | { use: true; level: TLogLevel };

export interface IVulzLoggerOptions {
  root: string;
  source: TEventSource;
  console: TConsoleLine;
  /** A hook: the short busy timeout. */
  hook?: true;
}

/** What `event` takes: everything `EventLog.build` takes, but the source, which the logger owns. */
export type TVulzEventInput = Omit<Parameters<typeof EventLog.build>[0], 'source'>;

const CONSOLE_LEVELS: Record<TLogLevel, number> = {
  [LogLevels.EMERG]: 0,
  [LogLevels.ERROR]: 1,
  [LogLevels.WARN]: 2,
  [LogLevels.INFO]: 3,
  [LogLevels.DEBUG]: 4,
};

/**
 * The one writer of events. `event` commits one row to `vulz.db` with `bun:sqlite` before it returns, in the caller's
 * process, and throws when it cannot: the database is not a winston transport, whose errors never leave `log()`. winston
 * is only for the console line, and it is loaded on the first line written (a synchronous `require`, because `event` is
 * synchronous): a hook, whose `console` is off, never loads it.
 */
export class VulzLogger implements Disposable {
  private static isConsoleLoaded = false;
  private console: Winston.Logger | undefined;

  private constructor(
    private readonly store: EventStore,
    private readonly project: string,
    private readonly opts: IVulzLoggerOptions,
  ) {}

  /** Whether any logger in this process has loaded winston. */
  static hasLoadedConsole(): boolean {
    return VulzLogger.isConsoleLoaded;
  }

  /** Opens the database of the project and keeps the handle until `close`; throws when the project has no key. */
  static open(opts: IVulzLoggerOptions): VulzLogger {
    const project = EventSettings.keyOf({ root: opts.root });

    if (project === undefined) {
      throw VulcanError.of({
        message:
          'the project has no flow key: run bun node_modules/.bin/vulcan project sync, or set project.key in the manifest',
      });
    }

    const store = EventStore.open({
      root: opts.root,
      ...(opts.hook === true ? { hook: true } : {}),
    });

    return new VulzLogger(store, project, opts);
  }

  /** Sets `id`, `ts`, `project` and `source`, and commits the event; returns it as stored. */
  event(opts: TVulzEventInput): IEvent {
    const event: IEvent = {
      ...EventLog.build({ ...opts, source: this.opts.source }),
      project: this.project,
    };

    this.store.append({ project: this.project, events: [event] });

    if (this.opts.console.use) {
      this.consoleOf({ level: this.opts.console.level }).log(
        LogLevels.INFO,
        `${event.flowId === undefined ? '' : `${event.flowId} `}${event.type}: ${event.summary}`,
      );
    }

    return event;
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

      VulzLogger.isConsoleLoaded = true;
      // Every level goes to stderr: winston's Console writes to stdout for a level not listed, and stdout is what callers capture.
      this.console = winston.createLogger({
        levels: CONSOLE_LEVELS,
        level: opts.level,
        format: winston.format.printf((info) => `${info.level}: ${String(info.message)}`),
        transports: [new winston.transports.Console({ stderrLevels: Object.values(LogLevels) })],
      });
    }

    return this.console;
  }
}
