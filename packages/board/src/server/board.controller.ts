import {
  BaseRestController,
  controller,
  get,
  inject,
  OpenApiResponses,
  post,
} from '@venizia/ignis';
import { HTTP } from '@venizia/ignis-helpers';
import { BoardServe } from '@venizia/vulcan/board';
import { BoardBindings } from './routes.ts';
import type { IBoardRoutes } from './routes.ts';

/** The page, the stream of snapshots and the stop route; the gate in front of them has already let the request in. */
@controller({ path: '/' })
export class BoardController extends BaseRestController {
  constructor(@inject({ key: BoardBindings.ROUTES }) private readonly routes: IBoardRoutes) {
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
  page(): Response {
    return this.routes.page();
  }

  @get({
    configs: {
      path: BoardServe.STREAM_PATH,
      responses: {
        [HTTP.ResultCodes.RS_2.Ok]: { description: 'The snapshots, as server-sent events' },
      },
    },
  })
  stream(): Response {
    return this.routes.stream();
  }

  @post({
    configs: {
      path: BoardServe.STOP_PATH,
      responses: { [HTTP.ResultCodes.RS_2.Ok]: { description: 'The board stops' } },
    },
  })
  stop(): Response {
    return this.routes.stop();
  }
}
