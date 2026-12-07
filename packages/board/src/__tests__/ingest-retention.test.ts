import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestRetention } from '../ingest/retention.ts';

const NOW = Date.parse('2026-06-01T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

afterAll(removeProjects);

const server = () => {
  const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
  const db = store.database();
  let made = 0;

  /** Stores a line received `age` days ago; returns its id. */
  const put = (over: Record<string, unknown> = {}, age = 0): string => {
    made += 1;

    const id = `event-${String(made).padStart(6, '0')}`;
    const line = {
      id,
      ts: '2026-06-01T11:00:00.000Z',
      project: 'ACME',
      actor: 'a',
      type: 'note',
      summary: 's',
      source: 'cli',
      ...over,
    };

    db.query('INSERT INTO event (line, received_ms) VALUES (?, ?)').run(
      JSON.stringify(line),
      NOW - age * DAY,
    );

    return id;
  };

  const ids = (): string[] =>
    db
      .query<{ id: string }, []>('SELECT id FROM event ORDER BY seq')
      .all()
      .map((row) => row.id);

  return { store, put, ids };
};

describe('what a server removes', () => {
  test('goes by when it was received, not by the time the line says', () => {
    const { store, put, ids } = server();

    put({}, 91);

    const recent = put({ ts: '2020-01-01T00:00:00.000Z' }, 89);

    expect(IngestRetention.run({ store, now: NOW })).toMatchObject({ rows: 1 });
    expect(ids()).toEqual([recent]);
  });

  test('is never an alias, the newest queue of a project, or the newest line of an open flow', () => {
    const { store, put, ids } = server();
    const flow = (flowId: string, state: string) => ({ type: 'flow', flowId, said: { state } });

    put({ type: 'queue', queue: [] }, 200);

    const alias = put({ type: 'flow-alias', flowId: 'VULZ-ACME-1', ref: 'VULZ-ACME-2' }, 200);
    const queue = put({ type: 'queue', queue: [] }, 200);
    const other = put({ type: 'queue', queue: [], project: 'BETA' }, 200);

    put(flow('VULZ-ACME-2', 'doing'), 200);

    const open = put(flow('VULZ-ACME-2', 'waiting'), 200);

    put(flow('VULZ-ACME-3', 'doing'), 200);
    put(flow('VULZ-ACME-3', 'done'), 200);

    IngestRetention.run({ store, now: NOW });

    expect(ids()).toEqual([alias, queue, other, open]);
  });

  test('over the size is the oldest of the project that holds the most', () => {
    const { store, put, ids } = server();
    const summary = 'x'.repeat(10_000);
    const small = [1, 2, 3].map(() => put({ project: 'BETA', summary }));
    const big = Array.from({ length: 20 }, () => put({ summary }));

    const removed = IngestRetention.run({
      store,
      now: NOW,
      maxBytes: store.liveBytes() - 50_000,
    });

    expect(removed.rows).toBe(5);
    expect(ids()).toEqual([...small, ...big.slice(5)]);
  });

  test('over a size nothing fits in is every line but the kept ones', () => {
    const { store, put, ids } = server();
    const alias = put({ type: 'flow-alias', flowId: 'VULZ-ACME-1', ref: 'VULZ-ACME-2' });

    put();
    put({ project: 'BETA' });

    IngestRetention.run({ store, now: NOW, maxBytes: 0 });

    expect(ids()).toEqual([alias]);
  });
});
