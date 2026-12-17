import { Hash, HTTP } from '@venizia/ignis-helpers';
import { BoardRoutes, BoardServe, VULCAN_VERSION } from '@venizia/vulcan/board';
import type { TBoardRoute } from '@venizia/vulcan/board';

/**
 * Every request must carry this run's token and a local Host and Origin; the stop route needs a POST with its own
 * header instead, so a page of another origin cannot send it without a preflight, which is refused.
 */
export class BoardGate {
  /** Whether a request may be answered, and which route it asks for. Pure: no socket, so every refusal is tested alone. */
  static check(opts: {
    method: string;
    url: string;
    host: string | null;
    origin: string | null;
    port: number;
    token: string;
    hostname: string;
    /** Whether the request carries `x-vulcan-board-stop: 1`; only a stop request reads it. */
    stopHeader?: boolean;
  }): { status: number; route?: TBoardRoute } {
    const names = [
      `127.0.0.1:${opts.port}`,
      `localhost:${opts.port}`,
      `${opts.hostname.toLowerCase()}:${opts.port}`,
    ];
    const host = opts.host?.toLowerCase() ?? null;
    const origin = opts.origin?.toLowerCase() ?? null;

    if (host === null || !names.includes(host)) {
      return { status: HTTP.ResultCodes.RS_4.Forbidden };
    }

    if (
      origin !== null &&
      !names.some((name) => {
        return origin === `http://${name}`;
      })
    ) {
      return { status: HTTP.ResultCodes.RS_4.Forbidden };
    }

    const url = new URL(opts.url);

    if (url.pathname === BoardServe.STOP_PATH) {
      return opts.method === 'POST' && opts.stopHeader === true
        ? { status: HTTP.ResultCodes.RS_2.Ok, route: BoardRoutes.STOP }
        : { status: HTTP.ResultCodes.RS_4.Forbidden };
    }

    const given = url.searchParams.get(BoardServe.TOKEN_PARAM);

    // Constant time; a length differs only for a wrong token, and the length of a right one is public.
    if (given === null || !Hash.equals({ value: given, expected: opts.token })) {
      return { status: HTTP.ResultCodes.RS_4.Forbidden };
    }

    if (opts.method !== 'GET') {
      return { status: HTTP.ResultCodes.RS_4.MethodNotAllowed };
    }

    if (url.pathname === BoardServe.PAGE_PATH) {
      return { status: HTTP.ResultCodes.RS_2.Ok, route: BoardRoutes.PAGE };
    }

    return url.pathname === BoardServe.STREAM_PATH
      ? { status: HTTP.ResultCodes.RS_2.Ok, route: BoardRoutes.STREAM }
      : { status: HTTP.ResultCodes.RS_4.NotFound };
  }

  /** The refusal of `request`, empty and with the identity headers a probe reads, or `undefined` when a route may answer it. */
  static refusalOf(opts: {
    request: Request;
    port: number;
    token: string;
    hostname: string;
    root: string;
  }): Response | undefined {
    const { request } = opts;
    const verdict = BoardGate.check({
      method: request.method,
      url: request.url,
      host: request.headers.get('host'),
      origin: request.headers.get('origin'),
      port: opts.port,
      token: opts.token,
      hostname: opts.hostname,
      stopHeader: request.headers.get(BoardServe.STOP_HEADER) === '1',
    });

    if (verdict.route !== undefined) {
      return undefined;
    }

    return new Response(null, {
      status: verdict.status,
      headers: {
        [BoardServe.IDENTITY_HEADER]: VULCAN_VERSION,
        [BoardServe.ROOT_HEADER]: encodeURI(opts.root),
      },
    });
  }
}
