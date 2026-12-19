import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { HTTPSender } from '../../../cli/src/transports/http-sender.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestHTTP } from '../ingest/http.ts';
import { IngestNumbers } from '../ingest/numbers.ts';
import { IngestTokens } from '../ingest/tokens.ts';

const NOW = Date.parse('2026-06-01T12:00:00.000Z');

const A = 'aaaaaaaaaaaaaaaa';

const B = 'bbbbbbbbbbbbbbbb';

const TEMP = 'VULZ-ACME-TAAAAAAAA';

const URL_BASE = 'http://127.0.0.1:1/ingest';

afterAll(removeProjects);

const line = (seq: number, over: Record<string, unknown> = {}) => {
  return {
    seq,
    line: JSON.stringify({
      id: `event-${String(seq).padStart(6, '0')}`,
      ts: '2026-06-01T11:00:00.000Z',
      project: 'ACME',
      actor: 'a',
      type: 'flow',
      summary: 's',
      source: 'cli',
      ...over,
    }),
  };
};

/** The route the controller would send a path to. */
const routeOf = (path: string) => {
  return path.endsWith('/flow/register')
    ? 'register'
    : path.endsWith('/flow')
      ? 'allocate'
      : 'events';
};

const server = (
  opts: {
    quotaBytes?: number;
    limits?: { reading?: number; perToken?: number; bodyMs?: number };
  } = {},
) => {
  const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
  const db = store.database();
  const batches = new IngestBatches({ db, quotaBytes: opts.quotaBytes });
  const http = new IngestHTTP({
    db,
    batches,
    now: () => {
      return NOW;
    },
    limits: opts.limits,
  });
  const { id, token } = IngestTokens.add({ db, projects: ['ACME'] });

  /** One request as a client writes it; `body` that is not a string is sent as JSON. */
  const post = async (call: { path?: string; body: unknown; bearer?: string | null }) => {
    const bearer = call.bearer === undefined ? token : call.bearer;
    const response = await http.answer({
      route: routeOf(call.path ?? '/ingest'),
      request: new Request(`http://127.0.0.1:1${call.path ?? '/ingest'}`, {
        method: 'POST',
        headers: bearer === null ? {} : { authorization: `Bearer ${bearer}` },
        body: typeof call.body === 'string' ? call.body : JSON.stringify(call.body),
      }),
    });
    const text = await response.text();
    const body: unknown = text === '' ? undefined : JSON.parse(text);

    return { status: response.status, body, headers: response.headers };
  };

  const sender = (origin: string, url = URL_BASE) => {
    return new HTTPSender({
      url,
      origin,
      token,
      timeoutMs: 1000,
      tls: {},
      fetcher: (target, init) => {
        const request = new Request(target, init);

        return http.answer({ request, route: routeOf(new URL(request.url).pathname) });
      },
    });
  };

  const batch = (over: Record<string, unknown> = {}) => {
    const event: unknown = JSON.parse(line(1).line);

    return { v: 1, origin: A, batch: 1, events: [{ seq: 1, event }], ...over };
  };

  /** A request whose body arrives only when the test says so. */
  const slow = (call: { bearer?: string; headers?: Record<string, string> } = {}) => {
    const body = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
    const stream = new ReadableStream<Uint8Array>({
      start: (control) => {
        return body.resolve(control);
      },
    });
    const answered = http.answer({
      route: 'events',
      request: new Request(URL_BASE, {
        method: 'POST',
        headers: { authorization: `Bearer ${call.bearer ?? token}`, ...call.headers },
        body: stream,
      }),
    });

    return { answered, body: body.promise };
  };

  /** The status of a batch sent with the scheme written as `scheme`. */
  const sent = async (scheme: string) => {
    const response = await http.answer({
      route: 'events',
      request: new Request(URL_BASE, {
        method: 'POST',
        headers: { authorization: `${scheme} ${token}` },
        body: JSON.stringify(batch()),
      }),
    });

    return response.status;
  };

  return { db, id, http, post, sender, batch, slow, sent };
};

describe('a batch over http', () => {
  test('of the client is stored, and what is refused comes back as its dead letters', async () => {
    const { db, sender } = server();

    const outcome = await sender(A).send({ rows: [line(1), line(2, { project: 'OTHR' })] });

    expect(outcome).toMatchObject({ status: 'sent', ackedSeq: 2 });
    expect(
      'dead' in outcome
        ? outcome.dead.map((one) => {
            return one.reason;
          })
        : [],
    ).toEqual(['scope']);
    expect(db.query('SELECT count(*) AS n FROM event').get()).toEqual({ n: 1 });
  });

  test('is judged in order: the token, the size, the JSON, the version, the shape', async () => {
    const { post, batch, db, id } = server();
    const big = 'x'.repeat(1_048_577);

    const result4 = await post({ body: big, bearer: null });
    expect(result4.status).toBe(401);
    const result5 = await post({ body: big, bearer: 'nope' });
    expect(result5.status).toBe(401);
    const result6 = await post({ body: big });
    expect(result6.status).toBe(413);
    const result7 = await post({ body: '{' });
    expect(result7.status).toBe(400);
    const result8 = await post({ body: { v: 2 } });
    expect(result8).toMatchObject({
      status: 426,
      body: { v: 1, status: 426, supported: [1] },
    });
    const result9 = await post({ body: batch({ origin: 'x' }) });
    expect(result9.status).toBe(400);
    const result10 = await post({ body: batch({ events: [{ seq: 'x' }] }) });
    expect(result10.status).toBe(400);
    const result11 = await post({ body: batch() });
    expect(result11.status).toBe(200);

    IngestTokens.revoke({ db, id });

    const result12 = await post({ body: batch() });
    expect(result12.status).toBe(401);
  });

  test('answers 403, 409 and 429 as the contract has them', async () => {
    const { post, batch } = server({ quotaBytes: 400 });

    const result13 = await post({ body: batch() });
    expect(result13.status).toBe(200);
    const result14 = await post({ body: batch({ origin: B }) });
    expect(result14.status).toBe(403);

    const slow = await post({
      body: batch({ events: [{ seq: 1, event: { summary: 'x'.repeat(400) } }] }),
    });

    expect(slow.status).toBe(429);
    expect(slow.headers.get('retry-after')).toBe(String(12 * 60 * 60));
  });

  test('is 503 while another process holds the database', async () => {
    const { post, batch, db } = server();

    db.run('PRAGMA busy_timeout = 10');

    using other = new Database(db.filename);

    other.run('BEGIN IMMEDIATE');

    const result15 = await post({ body: batch() });
    expect(result15.status).toBe(503);
  });
});

describe('the flow calls over http', () => {
  const allocate = { v: 1, project: 'ACME', origin: A, key: TEMP };
  const register = { v: 1, project: 'ACME', origin: A, numbers: [3] };

  test('number a temporary id once, and register the numbers of a copy', async () => {
    const { post } = server();

    const result = await post({ path: '/ingest/flow/register', body: register });
    expect(result).toMatchObject({
      status: 200,
      body: { v: 1, status: 200, taken: [3], aliased: [] },
    });
    const result2 = await post({ path: '/ingest/flow', body: allocate });
    expect(result2).toMatchObject({
      status: 200,
      body: { v: 1, status: 200, id: 'VULZ-ACME-4' },
    });
    const result3 = await post({ path: '/ingest/flow', body: allocate });
    expect(result3).toMatchObject({
      status: 409,
      body: { v: 1, status: 409, id: 'VULZ-ACME-4' },
    });
  });

  test('are refused outside the token, and with a key or numbers no client sends', async () => {
    const { post } = server();

    const status = async (path: string, body: unknown) => {
      const answer = await post({ path, body });

      return answer.status;
    };

    const result4 = await status('/ingest/flow', { ...allocate, project: 'OTHR' });
    expect(result4).toBe(400);
    const result5 = await status('/ingest/flow', {
      ...allocate,
      project: 'OTHR',
      key: 'VULZ-OTHR-TAAAAAAAA',
    });
    expect(result5).toBe(403);
    const result6 = await status('/ingest/flow', { ...allocate, key: 'VULZ-ACME-5' });
    expect(result6).toBe(400);
    const result7 = await status('/ingest/flow/register', { ...register, numbers: [1, 1] });
    expect(result7).toBe(400);
    const result8 = await status('/ingest/flow/register', { ...register, numbers: [0] });
    expect(result8).toBe(400);
    const result9 = await status('/ingest/flow/register', { ...register, numbers: [1.5] });
    expect(result9).toBe(400);

    for (const numbers of [[1_000_000_000], ['3']]) {
      const answered = await status('/ingest/flow/register', { ...register, numbers });
      expect(answered).toBe(400);
    }

    const result10 = await status('/ingest/flow', allocate);
    expect(result10).toBe(200);
    const result11 = await status('/ingest/flow', { ...allocate, origin: B });
    expect(result11).toBe(403);
  });
});

describe('what a token may take of a server', () => {
  const register = { v: 1, project: 'ACME', origin: A, numbers: [3] };

  test('counts the bytes of a flow call against the share of its day', async () => {
    // Room for one of these calls, which is under 100 bytes, and not for two.
    const { post } = server({ quotaBytes: 100 });

    const first = await post({ path: '/ingest/flow/register', body: register });
    expect(first.status).toBe(200);

    const second = await post({ path: '/ingest/flow/register', body: register });
    expect(second.status).toBe(429);
    expect(Number(second.headers.get('retry-after'))).toBeGreaterThan(0);

    const numbered = await post({
      path: '/ingest/flow',
      body: { v: 1, project: 'ACME', origin: A, key: TEMP },
    });
    expect(numbered.status).toBe(429);
  });

  test('is 503 once the server closes, also for a body still arriving', async () => {
    const { http, post, batch, slow, db } = server();
    const held = slow();
    const control = await held.body;

    http.close();
    control.enqueue(new TextEncoder().encode(JSON.stringify(batch())));
    control.close();

    const answer = await held.answered;
    expect(answer.status).toBe(503);

    const next = await post({ body: batch() });
    expect(next.status).toBe(503);
    expect(db.query('SELECT count(*) AS n FROM event').get()).toEqual({ n: 0 });
  });

  test('answers 409 for a number the copy was moved from, and refuses one of another copy', async () => {
    const { db, post, batch, sender } = server();
    const call = { v: 1, project: 'ACME', numbers: [1] };

    IngestNumbers.register({ db, project: 'ACME', origin: B, numbers: [1] });

    const unregistered = await sender(A).send({ rows: [line(1, { flowId: 'VULZ-ACME-1' })] });
    expect(
      'dead' in unregistered
        ? unregistered.dead.map((one) => {
            return one.reason;
          })
        : [],
    ).toEqual(['scope']);

    const moved = await post({ path: '/ingest/flow/register', body: { ...call, origin: A } });
    expect(moved.status).toBe(200);

    const event: unknown = JSON.parse(line(2, { flowId: 'VULZ-ACME-1' }).line);
    const stale = await post({ body: batch({ events: [{ seq: 2, event }] }) });
    expect(stale.status).toBe(409);
  });

  test('is 401 before any of a body arrives', async () => {
    const { slow } = server();

    const { answered } = slow({ bearer: 'not-a-token' });

    const answer = await answered;
    expect(answer.status).toBe(401);
  });

  test('says nothing of what failed inside', async () => {
    const { post, batch, db } = server();

    db.run('DROP TABLE event');

    const answer = await post({ body: batch() });
    expect([answer.status, answer.body]).toEqual([500, { v: 1, status: 500 }]);
  });

  test('is 413 for a body that says it is too long, before any of it arrives', async () => {
    const { slow } = server();

    const { answered } = slow({ headers: { 'content-length': String(1024 * 1024 + 1) } });

    const answer = await answered;
    expect(answer.status).toBe(413);
  });

  test('is 503 past the bodies it reads at once, and takes the next when a client goes', async () => {
    const { post, batch, slow } = server({ limits: { reading: 1 } });
    const held = slow();

    const refused = await post({ body: batch() });
    expect(refused.status).toBe(503);

    const control = await held.body;

    control.error(new Error('the client went'));
    await held.answered;

    const next = await post({ body: batch() });
    expect(next.status).toBe(200);
  });

  test('gives one token a share of those places, not all of them', async () => {
    const { db, post, batch, slow } = server({ limits: { perToken: 1 } });
    const other = IngestTokens.add({ db, projects: ['ACME'] }).token;
    const held = slow({ bearer: other });

    const theirs = await post({ bearer: other, body: batch({ origin: B }) });
    expect(theirs.status).toBe(503);

    const mine = await post({ body: batch() });
    expect(mine.status).toBe(200);

    const control = await held.body;

    control.close();
    await held.answered;
  });

  test('gives up on a body that takes too long, and frees its place', async () => {
    const { post, batch, slow } = server({ limits: { reading: 1, bodyMs: 50 } });
    const held = slow();

    const answer = await held.answered;
    expect(answer.status).toBe(503);

    const next = await post({ body: batch() });
    expect(next.status).toBe(200);
  });
});

describe('what no client sends', () => {
  test('is 400: a project that is no key, and an event nested too deep to write again', async () => {
    const { post } = server();

    const lower = await post({
      path: '/ingest/flow/register',
      body: { v: 1, project: 'acme', origin: A, numbers: [1] },
    });
    expect(lower.status).toBe(400);

    const deep = `${'['.repeat(400_000)}${']'.repeat(400_000)}`;
    const nested = await post({
      body: `{"v":1,"origin":"${A}","batch":1,"events":[{"seq":1,"event":${deep}}]}`,
    });
    expect(nested.status).toBe(400);
  });

  test('takes the bearer scheme in any case, as a proxy may rewrite it', async () => {
    const { sent } = server();

    const answer = await sent('bearer');
    expect(answer).toBe(200);
  });
});
