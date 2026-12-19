import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestNumbers } from '../ingest/numbers.ts';
import { IngestRetention } from '../ingest/retention.ts';
import { IngestTokens } from '../ingest/tokens.ts';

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

  const ids = (): string[] => {
    return db
      .query<{ id: string }, []>('SELECT id FROM event ORDER BY seq')
      .all()
      .map((row) => {
        return row.id;
      });
  };

  return { store, put, ids };
};

/** A line of `flowId` stating `state` `ago` days before now. */
const flow = (flowId: string, state: string, ago = 200) => {
  const at = new Date(NOW - ago * DAY).toISOString();

  return { type: 'flow', flowId, ts: at, said: { state, by: 'a', at } };
};

/** The bytes of the lines, which is what `maxBytes` bounds when none of them has to stay. */
const payload = (store: ReturnType<typeof server>['store']) => {
  return (): number => {
    return (
      store
        .database()
        .query<{ bytes: number }, []>(
          'SELECT coalesce(sum(length(CAST(line AS BLOB))), 0) AS bytes FROM event',
        )
        .get()?.bytes ?? 0
    );
  };
};

describe('what a server removes by age', () => {
  test('goes by when it was received, not by the time the line says', async () => {
    const { store, put, ids } = server();

    put({}, 91);

    const recent = put({ ts: '2020-01-01T00:00:00.000Z' }, 89);

    const removed = await IngestRetention.run({ store, now: NOW });

    expect(removed.rows).toBe(1);
    expect(ids()).toEqual([recent]);
  });

  test('keeps a line received exactly its days ago, and one with no received time', async () => {
    const { store, put, ids } = server();
    const atTheLimit = put({}, 7);

    put({}, 7.001);

    const noTime = put({}, 8);

    store.database().query('UPDATE event SET received_ms = NULL WHERE id = ?').run(noTime);
    await IngestRetention.run({ store, now: NOW, maxAgeDays: 7 });

    expect(ids()).toEqual([atTheLimit, noTime]);
  });

  test('is never an alias, the newest queue of a project, or the lines of an open flow that say it', async () => {
    const { store, put, ids } = server();
    const alias = put({ type: 'flow-alias', flowId: 'VULZ-ACME-1', ref: 'VULZ-ACME-2' }, 200);

    put({ type: 'queue', queue: [], ts: '2026-01-01T00:00:00.000Z' }, 200);

    const queue = put({ type: 'queue', queue: [] }, 200);
    const other = put({ type: 'queue', queue: [], project: 'BETA' }, 200);

    put(flow('VULZ-ACME-2', 'doing', 210), 200);

    const open = put(flow('VULZ-ACME-2', 'waiting', 205), 200);

    put(flow('VULZ-ACME-3', 'doing', 210), 200);

    const done = put(flow('VULZ-ACME-3', 'done', 205), 200);
    const dropped = put(flow('VULZ-ACME-4', 'dropped', 205), 200);

    await IngestRetention.run({ store, now: NOW });

    expect(ids()).toEqual([alias, queue, other, open, done, dropped]);
  });

  test('judges the newest queue by its time, whatever order the two arrived in', async () => {
    const { store, put, ids } = server();
    const newest = put({ type: 'queue', queue: [] }, 200);

    put({ type: 'queue', queue: [], ts: '2026-01-01T00:00:00.000Z' }, 199);
    await IngestRetention.run({ store, now: NOW });

    expect(ids()).toEqual([newest]);
  });

  test('keeps a flow open whose older statement of done arrives after the newer one', async () => {
    const { store, put, ids } = server();
    const doing = put(flow('VULZ-ACME-3', 'doing', 100), 100);

    put(flow('VULZ-ACME-3', 'done', 101), 99);
    await IngestRetention.run({ store, now: NOW });

    expect(ids()).toEqual([doing]);
  });

  test('keeps the statement that closed a flow for ever, so an older line sent again takes no place', async () => {
    const { store, put, ids } = server();

    put(flow('VULZ-ACME-3', 'doing', 95), 95);

    const done = put(flow('VULZ-ACME-3', 'done', 80), 80);
    // The older statement, sent again by a backfill.
    const again = put(flow('VULZ-ACME-3', 'doing', 95), 0);

    await IngestRetention.run({ store, now: NOW + 11 * DAY });

    expect(ids()).toEqual([done, again]);

    await IngestRetention.run({ store, now: NOW + 400 * DAY });

    expect(ids()).toEqual([done]);
  });

  test('keeps a flow closed when it aged out and its older line is sent again', async () => {
    const { store, put, ids } = server();

    put(flow('VULZ-ACME-4', 'doing', 120), 120);

    const done = put(flow('VULZ-ACME-4', 'done', 110), 110);

    await IngestRetention.run({ store, now: NOW });

    put(flow('VULZ-ACME-4', 'doing', 120), 0);
    await IngestRetention.run({ store, now: NOW + 400 * DAY });

    expect(ids()).toEqual([done]);
  });

  test('judges a temporary id and the number it got as one flow', async () => {
    const { store, put, ids } = server();
    const temp = 'VULZ-ACME-TABCDEFGH';

    put(flow(temp, 'doing', 100), 100);

    const move = put({ type: 'flow-alias', flowId: temp, ref: 'VULZ-ACME-5' }, 100);
    const done = put(flow('VULZ-ACME-5', 'done', 99), 99);

    await IngestRetention.run({ store, now: NOW });

    expect(ids()).toEqual([move, done]);
  });

  test('takes of two statements of one time the one the board takes, the later line', async () => {
    const { store, put, ids } = server();
    const done = flow('VULZ-ACME-3', 'done', 100);
    const later = put({ ...done, ts: '2026-03-01T00:00:00.000Z' }, 100);

    put({ ...flow('VULZ-ACME-3', 'doing', 100), ts: '2026-02-01T00:00:00.000Z' }, 99);
    await IngestRetention.run({ store, now: NOW });

    expect(ids()).toEqual([later]);
  });

  test.each([
    ['a state it does not know', { state: 'bogus', by: 'a' }],
    ['no one who said it', { state: 'doing' }],
  ])('takes no statement the board does not read: one with %s', async (_name, said) => {
    const { store, put, ids } = server();
    const done = put(flow('VULZ-ACME-7', 'done', 100), 100);
    const later = flow('VULZ-ACME-7', 'doing', 99);

    put({ ...later, said: { ...said, at: later.said.at } }, 99);
    await IngestRetention.run({ store, now: NOW });

    expect(ids()).toEqual([done]);
  });

  test('keeps the statement that dropped a flow as it keeps one that finished it', async () => {
    const { store, put, ids } = server();

    put(flow('VULZ-ACME-3', 'doing', 210), 200);

    const dropped = put(flow('VULZ-ACME-3', 'dropped', 205), 200);

    put({ type: 'flow', flowId: 'VULZ-ACME-3', ts: flow('VULZ-ACME-3', 'doing', 204).ts }, 200);
    await IngestRetention.run({ store, now: NOW });

    expect(ids()).toEqual([dropped]);
  });

  test('is nothing when the run is told to end before its plan is whole', async () => {
    const { store, put, ids } = server();
    const old = put({}, 91);

    const removed = await IngestRetention.run({ store, now: NOW, signal: AbortSignal.abort() });

    expect(removed.rows).toBe(0);
    expect(ids()).toEqual([old]);
  });

  test('is every old line of a run longer than one delete', async () => {
    const { store, put, ids } = server();

    store.database().transaction(() => {
      for (let index = 0; index < 1300; index++) {
        put({}, 91);
      }
    })();

    const recent = put();
    const removed = await IngestRetention.run({ store, now: NOW });

    expect(removed.rows).toBe(1300);
    expect(ids()).toEqual([recent]);
  });

  test.each([
    ['days that are no number', { maxAgeDays: Number.NaN }],
    ['no days', { maxAgeDays: 0 }],
    ['a size that is no number', { maxBytes: Number.NaN }],
    ['a size below nothing', { maxBytes: -1 }],
  ])('refuses %s and removes nothing', async (_name, limits) => {
    const { store, put, ids } = server();
    const old = put({}, 200);

    let refused = '';

    try {
      await IngestRetention.run({ store, now: NOW, ...limits });
    } catch (error) {
      refused = String(error);
    }

    expect(refused).toContain('retention');
    expect(ids()).toEqual([old]);
  });
});

describe('what a server removes over its size', () => {
  test('is no line for the sake of flow numbers, which no retention removes', async () => {
    const { store, put, ids } = server();
    const lines = [put({ project: 'BETA' }), put({ project: 'BETA' })];
    const numbers = Array.from({ length: 50_000 }, (_, index) => {
      return index + 1;
    });

    IngestNumbers.register({
      db: store.database(),
      project: 'ACME',
      origin: 'a'.repeat(16),
      numbers,
    });

    expect(store.liveBytes()).toBeGreaterThan(1024 * 1024);

    await IngestRetention.run({ store, now: NOW, maxBytes: 1024 * 1024 });

    expect(ids()).toEqual(lines);
  });

  const summary = 'x'.repeat(10_000);

  test('is nothing at exactly the limit', async () => {
    const { store, put } = server();

    put({ summary });

    const removed = await IngestRetention.run({ store, now: NOW, maxBytes: payload(store)() });

    expect(removed.rows).toBe(0);
  });

  test('is the oldest of the project that holds the most, as that one changes', async () => {
    const { store, put, ids } = server();
    const first = Array.from({ length: 10 }, () => {
      return put({ summary });
    });
    const second = Array.from({ length: 8 }, () => {
      return put({ summary, project: 'BETA' });
    });
    const held = payload(store)();
    const row = held / 18;

    const removed = await IngestRetention.run({
      store,
      now: NOW,
      maxBytes: Math.round(held - 3.5 * row),
    });

    expect(removed.rows).toBe(4);
    expect(ids()).toEqual([...first.slice(3), ...second.slice(1)]);
  });

  test('stops at the limit and does not cut far past it', async () => {
    const { store, put, ids } = server();

    store.database().transaction(() => {
      for (let index = 0; index < 3000; index++) {
        put({ summary: 'x'.repeat(300) });
      }
    })();

    const maxBytes = Math.round(payload(store)() / 2);

    await IngestRetention.run({ store, now: NOW, maxBytes });

    expect(payload(store)()).toBeLessThanOrEqual(maxBytes);
    expect(payload(store)()).toBeGreaterThan(maxBytes * 0.99);
    expect(ids().length).toBeGreaterThan(1000);
  });

  test('is said when the whole file is far past what the lines are held to', () => {
    const warning = IngestRetention.warningOf({ fileBytes: 201, maxBytes: 100 });

    expect(warning).toContain('retention.maxBytes');
    expect(IngestRetention.warningOf({ fileBytes: 200, maxBytes: 100 })).toBeUndefined();
  });

  test('is never the statement that closed a flow, though every other line of it goes', async () => {
    const { store, put, ids } = server();

    put(flow('VULZ-ACME-3', 'doing', 3), 0);

    const done = put(flow('VULZ-ACME-3', 'done', 2), 0);

    await IngestRetention.run({ store, now: NOW, maxBytes: 0 });

    expect(ids()).toEqual([done]);
  });

  test('leaves the other lines alone when only what stays is over the size', async () => {
    const { store, put, ids } = server();
    const done = put({ ...flow('VULZ-ACME-3', 'done', 2), context: 'x'.repeat(4000) });
    const rest = [put(), put()];

    await IngestRetention.run({ store, now: NOW, maxBytes: 1000 });

    expect(ids()).toEqual([done, ...rest]);
  });

  test('is every line but the kept ones when nothing fits, and no number or token', async () => {
    const { store, put, ids } = server();
    const db = store.database();
    const alias = put({ type: 'flow-alias', flowId: 'VULZ-ACME-1', ref: 'VULZ-ACME-2' });

    IngestTokens.add({ db, projects: ['ACME'] });
    IngestNumbers.allocate({
      db,
      project: 'ACME',
      origin: 'aaaaaaaaaaaaaaaa',
      key: 'VULZ-ACME-TAAAAAAAA',
    });
    put({ project: 'BETA' });

    const tables = ['ingest_number', 'ingest_moved', 'ingest_token', 'ingest_copy', 'flow_counter'];

    const held = () => {
      return tables.map((table) => {
        return db.query(`SELECT * FROM ${table}`).all();
      });
    };

    const before = held();

    await IngestRetention.run({ store, now: NOW, maxBytes: 0 });

    expect(ids()).toEqual([alias]);
    expect(held()).toEqual(before);
  });
});

describe('a line older than the days a server keeps', () => {
  const sent = (opts: { maxAgeDays?: number } = {}) => {
    const { store, ids } = server();
    const db = store.database();
    const batches = new IngestBatches({ db, ...opts });
    const { token } = IngestTokens.add({ db, projects: ['ACME'] });

    const send = (over: Record<string, unknown>) => {
      const grant = IngestTokens.find({ db, token });
      const line = JSON.stringify({
        id: 'event-000001',
        ts: new Date(NOW - 91 * DAY).toISOString(),
        project: 'ACME',
        actor: 'a',
        type: 'commit',
        summary: 's',
        source: 'cli',
        ...over,
      });

      return grant === undefined
        ? undefined
        : batches.accept({
            grant,
            origin: 'aaaaaaaaaaaaaaaa',
            entries: [{ seq: 1, line }],
            now: NOW,
          });
    };

    return { db, ids, send };
  };

  test('is acknowledged and not stored, so a resend does not bring it back', () => {
    const { ids, send } = sent();

    expect(send({ flowId: 'VULZ-ACME-3' })).toEqual({ status: 200, rejected: [] });
    expect(ids()).toEqual([]);
  });

  test('still holds its flow number for the copy that sent it', () => {
    const { db, send } = sent();

    send({ flowId: 'VULZ-ACME-3' });

    expect(IngestNumbers.ownerOf({ db, project: 'ACME', number: 3 })).toBe('aaaaaaaaaaaaaaaa');
  });

  test('is stored when it states a flow or the work order, which may be what a server must keep', () => {
    const { ids, send } = sent();
    const at = new Date(NOW - 120 * DAY).toISOString();

    send({
      type: 'flow',
      flowId: 'VULZ-ACME-3',
      ts: at,
      said: { state: 'doing', by: 'a', at },
    });
    send({ id: 'event-000002', type: 'queue', queue: ['VULZ-ACME-3'], ts: at });

    expect(ids()).toEqual(['event-000001', 'event-000002']);
  });

  test('is stored when it is a move, which is kept for ever, or when the server keeps longer', () => {
    const move = sent();

    // A temporary id is the sender's alone, so its move is taken.
    move.send({ type: 'flow-alias', flowId: 'VULZ-ACME-TAAAAAAAA', ref: 'VULZ-ACME-2' });

    expect(move.ids()).toEqual(['event-000001']);

    const longer = sent({ maxAgeDays: 92 });

    longer.send({});

    expect(longer.ids()).toEqual(['event-000001']);
  });
});
