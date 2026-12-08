import { BaseRestController, BodyLimits, controller, inject, post } from '@venizia/ignis';
import type { TRouteContext } from '@venizia/ignis';
import { HTTP } from '@venizia/ignis-helpers';
import { AllocatorConstants } from '@venizia/vulcan/ingest';
import { IngestBindings } from './bindings.ts';
import { IngestRoutes } from './constants.ts';
import type { IngestHttp } from './http.ts';

/** What the three routes share: the handler reads the body itself, so the token is judged before any of it is read. */
const ROUTE = {
  middleware: [BodyLimits.stream()],
  responses: { [HTTP.ResultCodes.RS_2.Ok]: { description: 'Taken' } },
};

/** The routes of an ingest server, under the base path of its config; `IngestHttp` answers each. */
@controller({ path: '/' })
export class IngestController extends BaseRestController {
  constructor(@inject({ key: IngestBindings.HTTP }) private readonly http: IngestHttp) {
    super({ scope: IngestController.name });
  }

  override binding(): void {}

  @post({ configs: { path: '/', ...ROUTE } })
  events(context: TRouteContext): Promise<Response> {
    return this.http.answer({ request: context.req.raw, route: IngestRoutes.EVENTS });
  }

  @post({ configs: { path: AllocatorConstants.FLOW_PATH, ...ROUTE } })
  allocate(context: TRouteContext): Promise<Response> {
    return this.http.answer({ request: context.req.raw, route: IngestRoutes.ALLOCATE });
  }

  @post({ configs: { path: AllocatorConstants.REGISTER_PATH, ...ROUTE } })
  register(context: TRouteContext): Promise<Response> {
    return this.http.answer({ request: context.req.raw, route: IngestRoutes.REGISTER });
  }
}
