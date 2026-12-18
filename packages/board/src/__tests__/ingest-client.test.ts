import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KEY, project, read } from '../../../cli/src/__tests__/helpers/allocate-fixtures.helper.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { FlowId } from '../../../cli/src/events/flow-id.ts';
import { FlowAllocator } from '../../../cli/src/transports/allocator.ts';
import { HTTPSender } from '../../../cli/src/transports/http-sender.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestConfig } from '../ingest/config.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestHTTP } from '../ingest/http.ts';
import { IngestNumbers } from '../ingest/numbers.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTokens } from '../ingest/tokens.ts';

afterAll(removeProjects);

/** The client's flow calls, answered by the routes of a real server. */
const answering = () => {
  const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
  const db = store.database();
  const http = new IngestHTTP({ db, batches: new IngestBatches({ db }) });
  const { token } = IngestTokens.add({ db, projects: [KEY] });
  const answers: unknown[] = [];

  // The client reads its own secret; the server's token is put in its place.
  const fetcher = async (url: string, init: BunFetchRequestInit): Promise<Response> => {
    const headers = new Headers(init.headers);

    headers.set('authorization', `Bearer ${token}`);

    const response = await http.answer({
      request: new Request(url, { ...init, headers }),
      route: url.endsWith('/register') ? 'register' : 'allocate',
    });
    const body: unknown = await response.clone().json();

    answers.push(body);

    return response;
  };

  return { db, fetcher, answers };
};

describe('a database made again, against the real numbers of a server', () => {
  test('gets the same pair, and the server gives no new number', async () => {
    const server = answering();
    const root = project();

    const enroll = () => {
      return FlowAllocator.enroll({ root, key: KEY, fetcher: server.fetcher });
    };

    const held = () => {
      return {
        numbers: server.db.query('SELECT num, origin FROM ingest_number ORDER BY num').all(),
        counter: server.db.query('SELECT next FROM flow_counter').all(),
      };
    };

    IngestNumbers.register({
      db: server.db,
      project: KEY,
      origin: 'ffffffffffffffff',
      numbers: [1],
    });
    FlowId.next({ root, key: KEY });
    await enroll();

    const first = held();

    for (const name of ['vulz.db', 'vulz.db-wal', 'vulz.db-shm']) {
      rmSync(join(root, '.agents/local', name), { force: true });
    }

    await enroll();

    const pair = { from: 'VULZ-ACME-1', to: 'VULZ-ACME-2' };

    expect(server.answers).toEqual([
      { v: 1, status: 200, taken: [], aliased: [pair] },
      { v: 1, status: 200, taken: [], aliased: [pair] },
    ]);
    expect(held()).toEqual(first);
    expect(read({ root, sql: 'SELECT alias, flow_id AS "to" FROM flow_alias' })).toEqual([
      { alias: 'VULZ-ACME-1', to: 'VULZ-ACME-2' },
    ]);
  });
});

/** A listening server under `base`, and the client's fetch pointed at it: the path stays the one the client joined. */
const listening = async (opts: { base: string }) => {
  const root = createProject({ files: {} });
  const file = join(root, 'ingest.json');
  const config = { data: 'data', http: { port: 0, base: opts.base } };

  writeFileSync(file, JSON.stringify(config), { mode: 0o600 });

  const store = IngestDatabase.open({ folder: join(root, 'data') });
  const db = store.database();
  const numbering = IngestTokens.add({ db, projects: [KEY] });
  const shipping = IngestTokens.add({ db, projects: [KEY] });
  const started = await IngestServer.start({ config: IngestConfig.read({ file }) });
  const { origin } = new URL(started?.url ?? '');
  const called: [string, number][] = [];

  // The client's urls are `https` on localhost, where a proxy would stand: only that part is replaced.
  const through = (token: string) => {
    return async (url: string, init: BunFetchRequestInit): Promise<Response> => {
      const headers = new Headers(init.headers);

      headers.set('authorization', `Bearer ${token}`);

      const { pathname } = new URL(url);
      const response = await fetch(`${origin}${pathname}`, {
        method: init.method,
        body: init.body,
        headers,
      });

      called.push([pathname, response.status]);

      return response;
    };
  };

  return { called, numbering: through(numbering.token), shipping: through(shipping.token) };
};

describe('the urls a client joins, against the routes of a listening server', () => {
  afterEach(() => {
    return IngestServer.stop();
  });

  test.each([
    ['/', 'https://localhost/', ''],
    ['/', 'https://localhost', ''],
    ['/in', 'https://localhost/in/', '/in'],
    ['/in', 'https://localhost/in', '/in'],
  ])('reach all three calls of a server at %s from the url %s', async (base, url, path) => {
    const server = await listening({ base });
    const root = project({ url });

    FlowId.next({ root, key: KEY });
    await FlowAllocator.enroll({ root, key: KEY, fetcher: server.numbering });

    const given = await FlowAllocator.next({ root, key: KEY, fetcher: server.numbering });

    expect(given.id).toBe('VULZ-ACME-2');

    const sender = new HTTPSender({
      url,
      origin: 'aaaaaaaaaaaaaaaa',
      timeoutMs: 1000,
      tls: {},
      fetcher: server.shipping,
    });
    const line = JSON.stringify({
      id: 'event-000001',
      ts: new Date().toISOString(),
      project: KEY,
      actor: 'a',
      type: 'commit',
      summary: 's',
      source: 'cli',
    });
    const sent = await sender.send({ rows: [{ seq: 1, line }] });

    expect(sent).toMatchObject({ ackedSeq: 1, dead: [] });
    expect(
      server.called.map(([, status]) => {
        return status;
      }),
    ).toEqual([200, 200, 200]);
    expect(
      server.called.map(([called]) => {
        return called;
      }),
    ).toEqual([`${path}/flow/register`, `${path}/flow`, path === '' ? '/' : new URL(url).pathname]);
  });
});
