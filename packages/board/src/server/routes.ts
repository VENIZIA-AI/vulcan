import { BindingKeys } from '@venizia/ignis';

/** The keys the board binds in its application. */
export class BoardBindings {
  static readonly ROUTES = BindingKeys.build<IBoardRoutes>({ namespace: 'board', key: 'routes' });
}

/** What the board answers; the application and its controller only route to it. */
export interface IBoardRoutes {
  /** The refusal of a request, or `undefined` when one of the routes below may answer it. */
  gate(opts: { request: Request; port: number }): Response | undefined;
  page(): Response;
  stream(): Response;
  stop(): Response;
}
