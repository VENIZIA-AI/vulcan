import { afterAll, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { KEY, project, read } from '../../../cli/src/__tests__/helpers/allocate-fixtures.helper.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { RecordValue } from '../../../cli/src/common/record.ts';
import { FlowId } from '../../../cli/src/events/flow-id.ts';
import { FlowAllocator } from '../../../cli/src/transports/allocator.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestNumbers } from '../ingest/numbers.ts';

afterAll(removeProjects);

/** The client's flow calls, answered by the numbers of a real server database. */
const answering = () => {
  const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
  const db = store.database();
  const answers: unknown[] = [];

  const fetcher = async (url: string, init: BunFetchRequestInit): Promise<Response> => {
    const body: unknown = JSON.parse(String(init.body));
    const sent = RecordValue.isRecord(body) ? body : {};
    const numbers = Array.isArray(sent['numbers']) ? sent['numbers'].map(Number) : [];
    const answer = IngestNumbers.register({
      db,
      project: String(sent['project']),
      origin: String(sent['origin']),
      numbers,
    });

    expect(new URL(url).pathname).toBe('/in/flow/register');
    answers.push(answer);

    return Response.json({ v: 1, status: 200, ...answer });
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

    expect(server.answers).toEqual([
      { taken: [], aliased: [{ from: 'VULZ-ACME-1', to: 'VULZ-ACME-2' }] },
      { taken: [], aliased: [{ from: 'VULZ-ACME-1', to: 'VULZ-ACME-2' }] },
    ]);
    expect(held()).toEqual(first);
    expect(read({ root, sql: 'SELECT alias, flow_id AS "to" FROM flow_alias' })).toEqual([
      { alias: 'VULZ-ACME-1', to: 'VULZ-ACME-2' },
    ]);
  });
});
