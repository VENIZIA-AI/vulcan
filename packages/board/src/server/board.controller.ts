import { setTimeout as delay } from 'node:timers/promises';
import {
  BaseRestController,
  controller,
  CoreBindings,
  get,
  inject,
  OpenApiResponses,
  post,
} from '@venizia/ignis';
import type { BaseApplication, TRouteContext } from '@venizia/ignis';
import { AbortSignals, HTTP, LoggerFactory } from '@venizia/ignis-helpers';
import { BoardServe, TextValue } from '@venizia/vulcan/board';
import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { BoardPage } from '../page/page.ts';
import { BoardBindings } from './run.ts';
import type { IBoardRun } from './run.ts';
import { BoardWatchService } from './watch.service.ts';

const logger = LoggerFactory.getLogger(['board']);

const PAGE_HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

/** The page, the stream of snapshots and the stop route; the gate in front of them has already let the request in. */
@controller({ path: '/' })
export class BoardController extends BaseRestController {
  constructor(
    @inject({ key: BoardBindings.RUN }) private readonly run: IBoardRun,
    @inject({ key: BoardWatchService.KEY }) private readonly watch: BoardWatchService,
    @inject({ key: BoardBindings.APPLICATION }) private readonly application: BaseApplication,
    @inject({ key: CoreBindings.APPLICATION_SHUTDOWN_SIGNAL })
    private readonly stopping: AbortSignal,
  ) {
    super({ scope: BoardController.name });
  }

  override binding(): void {}

  @get({
    configs: {
      path: BoardServe.PAGE_PATH,
      responses: {
        [HTTP.ResultCodes.RS_2.Ok]: OpenApiResponses.htmlResponse({
          description: 'The board page',
        }),
      },
    },
  })
  page(context: TRouteContext): Response {
    const data = this.watch.snapshot();

    if (data === undefined) {
      return context.body(null, HTTP.ResultCodes.RS_5.ServiceUnavailable);
    }

    const live = {
      stream: `${BoardServe.STREAM_PATH}?${BoardServe.TOKEN_PARAM}=${this.run.token}`,
    };

    return context.html(
      BoardPage.render({ data: { ...data, live }, tokens: this.run.tokens }),
      200,
      PAGE_HEADERS,
    );
  }

  /**
   * The snapshots as server-sent events: the latest at once, then each new one. A stream still writing the one before
   * skips a snapshot rather than queue it; a comment line every `HEARTBEAT_MS` keeps it open, since Bun caps an idle
   * connection at 255 s. It ends when the page goes or the application starts to stop.
   */
  @get({
    configs: {
      path: BoardServe.STREAM_PATH,
      responses: {
        [HTTP.ResultCodes.RS_2.Ok]: { description: 'The snapshots, as server-sent events' },
      },
    },
  })
  stream(context: Context): Response {
    if (this.watch.streams >= BoardServe.MAX_STREAMS) {
      return context.body(null, HTTP.ResultCodes.RS_5.ServiceUnavailable);
    }

    const response = streamSSE(context, async (stream) => {
      const gone = new AbortController();
      const done = AbortSignals.any({
        signals: [this.stopping, context.req.raw.signal, gone.signal],
      });
      let writing = false;

      const send = async (write: () => Promise<unknown>): Promise<void> => {
        if (writing) {
          return;
        }

        writing = true;
        await write();
        writing = false;
      };

      // A write never rejects: the helper takes a closed stream's error itself.
      const unsubscribe = this.watch.subscribe((data) => {
        return send(() => {
          return stream.writeSSE({ data });
        });
      });

      stream.onAbort(() => {
        return gone.abort();
      });

      try {
        await send(() => {
          return stream.writeSSE({ data: this.watch.latest, retry: 3000 });
        });

        while (!done.aborted) {
          await BoardController.waitBeat({ done });

          if (!done.aborted) {
            await send(() => {
              return stream.write(': ping\n\n');
            });
          }
        }
      } finally {
        unsubscribe();
      }
    });

    // The helper's own `no-cache` would let a cache keep the board; this run's stream is never stored.
    response.headers.set('cache-control', 'no-store');
    response.headers.set('x-content-type-options', 'nosniff');

    return response;
  }

  /** The 200 goes out before the application stops: a stop that closes first resets the caller's connection. */
  @post({
    configs: {
      path: BoardServe.STOP_PATH,
      responses: { [HTTP.ResultCodes.RS_2.Ok]: { description: 'The board stops' } },
    },
  })
  stop(context: TRouteContext): Response {
    setTimeout(() => {
      this.application.stop().catch((error: unknown) => {
        logger.error(`a stop request failed: ${TextValue.messageOf({ error })}`);
      });
    }, 0);

    return context.body(null, HTTP.ResultCodes.RS_2.Ok);
  }

  /** Waits one heartbeat, or until `done` aborts: the delay rejects then, and removes its listener either way. */
  private static async waitBeat(opts: { done: AbortSignal }): Promise<void> {
    try {
      await delay(BoardServe.HEARTBEAT_MS, undefined, { signal: opts.done });
    } catch (error) {
      if (!opts.done.aborted) {
        throw error;
      }
    }
  }
}
