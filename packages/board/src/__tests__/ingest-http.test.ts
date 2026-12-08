import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { HttpSender } from '../../../cli/src/transports/http-sender.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestHttp } from '../ingest/http.ts';
import { IngestTokens } from '../ingest/tokens.ts';

const NOW = Date.parse('2026-06-01T12:00:00.000Z');
const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const TEMP = 'VULZ-ACME-TAAAAAAAA';
const URL_BASE = 'http://127.0.0.1:1/ingest';

afterAll(removeProjects);

const line = (seq: number, over: Record<string, unknown> = {}) => ({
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
});

const server = (opts: { base?: string; quotaBytes?: number } = {}) => {
  const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
  const db = store.database();
  const batches = new IngestBatches({ db, quotaBytes: opts.quotaBytes });
  const http = new IngestHttp({ db, batches, base: opts.base ?? '/ingest', now: () => NOW });
  const { id, token } = IngestTokens.add({ db, projects: ['ACME'] });

  /** One request as a client writes it; `body` that is not a string is sent as JSON. */
  const post = async (call: { path?: string; body: unknown; bearer?: string | null }) => {
    const bearer = call.bearer === undefined ? token : call.bearer;
    const response = await http.answer({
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

  const sender = (origin: string, url = URL_BASE) =>
    new HttpSender({
      url,
      origin,
      token,
      timeoutMs: 1000,
      tls: {},
      fetcher: (target, init) => http.answer({ request: new Request(target, init) }),
    });

  const batch = (over: Record<string, unknown> = {}) => ({
    v: 1,
    origin: A,
    batch: 1,
    events: [{ seq: 1, event: JSON.parse(line(1).line) as unknown }],
    ...over,
  });

  return { db, id, post, sender, batch };
};

describe('a batch over http', () => {
  test('of the client is stored, and what is refused comes back as its dead letters', async () => {
    const { db, sender } = server();

    const outcome = await sender(A).send({ rows: [line(1), line(2, { project: 'OTHR' })] });

    expect(outcome).toMatchObject({ status: 'sent', ackedSeq: 2 });
    expect('dead' in outcome ? outcome.dead.map((one) => one.reason) : []).toEqual(['scope']);
    expect(db.query('SELECT count(*) AS n FROM event').get()).toEqual({ n: 1 });
  });

  test('reaches a server at the root as at a path, with or without a slash', async () => {
    const atRoot = server({ base: '/' });
    const atPath = server();

    const result = await atRoot.sender(A, 'http://127.0.0.1:1/').send({ rows: [line(1)] });
    expect(result).toMatchObject({ status: 'sent' });
    const result2 = await atPath.sender(A, `${URL_BASE}/`).send({ rows: [line(1)] });
    expect(result2).toMatchObject({
      status: 'sent',
    });
    const result3 = await atPath.post({ path: '/other', body: atPath.batch() });
    expect(result3.status).toBe(404);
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
