import { describe, expect, test } from 'bun:test';
import { BoardRoutes, BoardServe } from '../../../cli/src/board/common/index.ts';
import { BoardGate } from '../server/gate.ts';

const TOKEN = 'a'.repeat(32);

const PORT = 4317;

const HOSTNAME = BoardServe.DEFAULT_HOSTNAME;

const check = (opts: {
  method?: string;
  path?: string;
  host?: string | null;
  origin?: string | null;
  token?: string | null;
  stopHeader?: boolean;
}) => {
  return BoardGate.check({
    method: opts.method ?? 'GET',
    url: `http://127.0.0.1:${PORT}${opts.path ?? '/'}${opts.token === null ? '' : `?t=${opts.token ?? TOKEN}`}`,
    host: opts.host === undefined ? `127.0.0.1:${PORT}` : opts.host,
    origin: opts.origin ?? null,
    port: PORT,
    token: TOKEN,
    hostname: HOSTNAME,
    ...(opts.stopHeader === undefined ? {} : { stopHeader: opts.stopHeader }),
  });
};

describe('BoardGate.check: who may read the board', () => {
  test('the page and the stream, with the token and a local Host', () => {
    expect(check({})).toEqual({ status: 200, route: 'page' });
    expect(check({ path: '/stream' })).toEqual({ status: 200, route: 'stream' });
    expect(check({ host: `localhost:${PORT}` })).toEqual({ status: 200, route: 'page' });
  });

  test.each([
    ['no token', { token: null }],
    ['a wrong token', { token: 'b'.repeat(32) }],
    ['a token of another length', { token: 'a' }],
    ['an empty token', { token: '' }],
    ['a multibyte token of the right length in characters', { token: 'é'.repeat(32) }],
    ['a token with a lone surrogate', { token: '\ud800'.repeat(32) }],
    ['no Host', { host: null }],
    ['a foreign Host (DNS rebinding)', { host: `evil.example:${PORT}` }],
    ['another port in Host', { host: '127.0.0.1:1' }],
    ['a foreign Origin', { origin: 'http://evil.example' }],
    ['a null Origin', { origin: 'null' }],
    ['another port in Origin', { origin: 'http://127.0.0.1:1' }],
  ])('%s is 403', (_name, opts) => {
    expect(check(opts)).toEqual({ status: 403 });
  });

  test('host names are not case sensitive', () => {
    expect(check({ host: `LocalHost:${PORT}` }).status).toBe(200);
    expect(check({ origin: `HTTP://LOCALHOST:${PORT}` }).status).toBe(200);
    expect(check({ host: `EVIL.example:${PORT}` }).status).toBe(403);
  });

  test('the configured name with the port is accepted, whatever its case, as Host and as Origin', () => {
    expect(check({ host: `${HOSTNAME}:${PORT}` }).status).toBe(200);
    expect(check({ host: `${HOSTNAME.toUpperCase()}:${PORT}` }).status).toBe(200);
    expect(check({ origin: `http://${HOSTNAME}:${PORT}` }).status).toBe(200);
    expect(
      check({ host: `${HOSTNAME}:${PORT}`, origin: `http://${HOSTNAME}:${PORT}` }).status,
    ).toBe(200);
  });

  test.each([
    ['a different .localhost name', `evil.localhost:${PORT}`],
    ['the name on another port', `${HOSTNAME}:1`],
    ['the name with no port', HOSTNAME],
    ['a name that ends with it', `x.${HOSTNAME}:${PORT}`],
    ['a name that starts with it', `${HOSTNAME}.evil.example:${PORT}`],
  ])('%s is refused as Host and as Origin', (_name, host) => {
    expect(check({ host })).toEqual({ status: 403 });
    expect(check({ origin: `http://${host}` })).toEqual({ status: 403 });
  });

  test('a project name replaces the default, which is then refused', () => {
    const custom = (host: string) => {
      return BoardGate.check({
        method: 'GET',
        url: `http://127.0.0.1:${PORT}/?t=${TOKEN}`,
        host,
        origin: null,
        port: PORT,
        token: TOKEN,
        hostname: 'my-board.localhost',
      });
    };

    expect(custom(`my-board.localhost:${PORT}`).status).toBe(200);
    expect(custom(`127.0.0.1:${PORT}`).status).toBe(200);
    expect(custom(`${HOSTNAME}:${PORT}`)).toEqual({ status: 403 });
  });

  test('a name given in capitals is still matched, because a browser sends it in lower case', () => {
    const verdict = BoardGate.check({
      method: 'GET',
      url: `http://127.0.0.1:${PORT}/?t=${TOKEN}`,
      host: `my-board.localhost:${PORT}`,
      origin: null,
      port: PORT,
      token: TOKEN,
      hostname: 'My-Board.localhost',
    });

    expect(verdict.status).toBe(200);
  });

  test('the same origin and no Origin at all are fine', () => {
    expect(check({ origin: `http://127.0.0.1:${PORT}` }).status).toBe(200);
    expect(check({ origin: `http://localhost:${PORT}` }).status).toBe(200);
  });

  test('only GET: anything else is 405, after the checks that never leak a route', () => {
    expect(check({ method: 'POST' })).toEqual({ status: 405 });
    expect(check({ method: 'POST', token: null })).toEqual({ status: 403 });
  });

  test('the stop route answers a POST with its header, and 403 without it, before the token is read', () => {
    expect(check({ method: 'POST', path: BoardServe.STOP_PATH, stopHeader: true })).toEqual({
      status: 200,
      route: BoardRoutes.STOP,
    });
    expect(check({ method: 'POST', path: BoardServe.STOP_PATH })).toEqual({ status: 403 });
    expect(check({ method: 'GET', path: BoardServe.STOP_PATH, stopHeader: true })).toEqual({
      status: 403,
    });
    expect(check({ method: 'OPTIONS', path: BoardServe.STOP_PATH, stopHeader: true })).toEqual({
      status: 403,
    });
  });

  test('an unknown route is 404, and only for a caller that passed the checks', () => {
    expect(check({ path: '/admin' })).toEqual({ status: 404 });
    expect(check({ path: '/admin', token: null })).toEqual({ status: 403 });
  });
});
