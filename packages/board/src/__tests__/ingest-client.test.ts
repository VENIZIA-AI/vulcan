import { afterAll, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { KEY, project, read } from '../../../cli/src/__tests__/helpers/allocate-fixtures.helper.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { FlowId } from '../../../cli/src/events/flow-id.ts';
import { FlowAllocator } from '../../../cli/src/transports/allocator.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestHttp } from '../ingest/http.ts';
import { IngestNumbers } from '../ingest/numbers.ts';
import { IngestTokens } from '../ingest/tokens.ts';

afterAll(removeProjects);

/** The client's flow calls, answered by the routes of a real server. */
const answering = () => {
  const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
  const db = store.database();
  const http = new IngestHttp({ db, batches: new IngestBatches({ db }) });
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
    const enroll = () => FlowAllocator.enroll({ root, key: KEY, fetcher: server.fetcher });
    const held = () => ({
      numbers: server.db.query('SELECT num, origin FROM ingest_number ORDER BY num').all(),
      counter: server.db.query('SELECT next FROM flow_counter').all(),
    });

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
