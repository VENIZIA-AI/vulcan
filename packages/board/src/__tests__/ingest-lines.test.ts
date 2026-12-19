import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestConstants } from '../ingest/constants.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestNumbers } from '../ingest/numbers.ts';
import { IngestTokens } from '../ingest/tokens.ts';

afterAll(removeProjects);

const A = 'aaaaaaaaaaaaaaaa';

const B = 'bbbbbbbbbbbbbbbb';

const NOW = Date.parse('2026-06-01T12:00:00.000Z');

const flow = (number: number): string => {
  return `VULZ-ACME-${number}`;
};

let made = 0;

const line = (over: Record<string, unknown> = {}): string => {
  made += 1;

  return JSON.stringify({
    id: `event-${String(made).padStart(6, '0')}`,
    ts: '2026-06-01T11:00:00.000Z',
    project: 'ACME',
    actor: 'a',
    type: 'flow',
    summary: 's',
    source: 'cli',
    ...over,
  });
};

const server = () => {
  const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
  const db = store.database();
  const batches = new IngestBatches({ db });
  const tokens = new Map<string, string>();

  const send = (origin: string, lines: string[], now = NOW) => {
    const token = tokens.get(origin) ?? IngestTokens.add({ db, projects: ['ACME'] }).token;

    tokens.set(origin, token);

    const grant = IngestTokens.find({ db, token });

    if (grant === undefined) {
      throw new Error('no grant');
    }

    return batches.accept({
      grant,
      origin,
      entries: lines.map((one, index) => {
        return { seq: index + 1, line: one };
      }),
      now,
    });
  };

  const stored = (): string[] => {
    return db
      .query<{ line: string }, []>('SELECT line FROM event ORDER BY seq')
      .all()
      .map((row) => {
        return row.line;
      });
  };

  const owners = () => {
    return db.query('SELECT num, origin FROM ingest_number ORDER BY num').all();
  };

  const register = (origin: string, numbers: number[]) => {
    return IngestNumbers.register({ db, project: 'ACME', origin, numbers });
  };

  return { db, batches, send, stored, owners, register };
};

const ok = (rejected: { seq: number; reason: string }[] = []) => {
  return { status: 200, rejected };
};

describe('a batch', () => {
  test('is stored as the lines say, once, with when it came', () => {
    const { db, send, stored } = server();
    const first = line({ flowId: flow(1) });

    expect(send(A, [first])).toEqual(ok());
    expect(send(A, [first])).toEqual(ok());
    expect(stored()).toEqual([first]);
    expect(db.query('SELECT received_ms AS at FROM event').all()).toEqual([{ at: NOW }]);
  });

  test('of another origin than the token is bound to is refused whole', () => {
    const { db, batches, stored } = server();
    const { id, token } = IngestTokens.add({ db, projects: ['ACME'] });

    IngestTokens.bind({ db, id, origin: A });

    const grant = IngestTokens.find({ db, token });

    expect(
      grant && batches.accept({ grant, origin: B, entries: [{ seq: 1, line: line() }], now: NOW }),
    ).toEqual({ status: 403 });
    expect(stored()).toEqual([]);
  });

  test('refuses an event of another project, a broken one and a too long one, and stores the rest', () => {
    const { send, stored } = server();
    const good = line();

    expect(
      send(A, [
        line({ project: 'OTHER' }),
        'not json',
        line({ id: 'x' }),
        line({ ts: 'yesterday' }),
        line({ summary: 'x'.repeat(70_000) }),
        good,
      ]),
    ).toEqual(
      ok([
        { seq: 1, reason: 'scope' },
        { seq: 2, reason: 'bad_event' },
        { seq: 3, reason: 'bad_event' },
        { seq: 4, reason: 'bad_event' },
        { seq: 5, reason: 'too_big' },
      ]),
    );
    expect(stored()).toEqual([good]);
  });

  test('keeps no time later than five minutes after it came', () => {
    const { send, stored } = server();

    send(A, [
      line({ ts: '2030-01-01T00:00:00.000Z', said: { at: '2030-01-01T00:00:00.000Z', by: 'a' } }),
    ]);

    expect(stored()[0]).toContain('"ts":"2026-06-01T12:05:00.000Z"');
    expect(stored()[0]).toContain('"at":"2026-06-01T12:05:00.000Z"');
  });
});

describe('the numbers a line names', () => {
  test('of a copy that has not registered: a free one becomes its own, another copy own is refused', () => {
    const { send, stored, owners } = server();

    expect(send(A, [line({ flowId: flow(1) })])).toEqual(ok());
    expect(
      send(B, [
        line({ flowId: flow(1) }),
        line({ type: 'queue', queue: [flow(2), flow(1)] }),
        line({ flowId: flow(3) }),
      ]),
    ).toEqual(
      ok([
        { seq: 1, reason: 'scope' },
        { seq: 2, reason: 'scope' },
      ]),
    );
    expect(stored()).toHaveLength(2);
    // A refused line claims nothing: 2 is still free.
    expect(owners()).toEqual([
      { num: 1, origin: A },
      { num: 3, origin: B },
    ]);
  });

  test('of a registered copy may be another copy own: a branch can be named after it', () => {
    const { send, register } = server();

    register(A, [1]);
    register(B, []);

    expect(send(B, [line({ flowId: flow(1) })])).toEqual(ok());
  });

  test('a number the sender was moved from answers 409 and stores nothing of the batch', () => {
    const { send, register, stored, owners } = server();

    register(A, [1]);
    register(B, [1]);

    const before = owners();

    expect(send(B, [line({ flowId: flow(7) }), line({ flowId: flow(1) })])).toEqual({
      status: 409,
    });
    expect(owners()).toEqual(before);
    expect(send(B, [line(), line({ flowId: flow(1) })])).toEqual({ status: 409 });
    expect(send(B, [line({ type: 'queue', queue: [flow(1)] })])).toEqual({ status: 409 });
    expect(stored()).toEqual([]);
    expect(send(B, [line({ flowId: flow(2) })])).toEqual(ok());
  });

  test('a line stored before is acknowledged, whatever its number says now', () => {
    const { send, register } = server();
    const early = line({ flowId: flow(1) });

    send(B, [early]);
    register(A, [1]);
    register(B, [1]);

    expect(send(B, [early])).toEqual(ok());
  });

  test('every stored number is below what the server gives next', () => {
    const { db, send, register } = server();

    register(A, []);
    send(A, [line({ flowId: flow(40) })]);

    expect(
      IngestNumbers.allocate({ db, project: 'ACME', origin: A, key: 'VULZ-ACME-TAAAAAAAA' }).id,
    ).toBe(flow(41));
  });
});

describe('a line is read as it is stored', () => {
  /** A line whose text names `key` twice: JSON keeps the last value, a column of the database would read the first. */
  const twice = (key: string, first: string, last: string): string => {
    return line({ [key]: last }).replace('{', `{"${key}":"${first}",`);
  };

  test('so a project named twice cannot put a row in a project the token has not', () => {
    const { db, send } = server();

    expect(send(A, [twice('project', 'OTHR', 'ACME')])).toEqual(ok());
    expect(send(A, [twice('project', 'ACME', 'OTHR')])).toEqual(ok([{ seq: 1, reason: 'scope' }]));
    expect(db.query('SELECT project FROM event').all()).toEqual([{ project: 'ACME' }]);
  });

  test('and an id named twice cannot have a line acknowledged and not stored', () => {
    const { db, send } = server();

    send(A, [twice('id', 'event-first-1', 'event-last-01')]);
    send(A, [twice('id', 'event-first-1', 'event-last-02')]);

    expect(db.query('SELECT id FROM event ORDER BY seq').all()).toEqual([
      { id: 'event-last-01' },
      { id: 'event-last-02' },
    ]);
  });

  test('and the same id twice in a batch claims the numbers of the stored one only', () => {
    const { send, owners } = server();
    const id = 'event-same-0001';

    expect(send(A, [line({ id, flowId: flow(1) }), line({ id, flowId: flow(7) })])).toEqual(ok());
    expect(owners()).toEqual([{ num: 1, origin: A }]);
  });

  test('and a flow id written another way than a server gives it is refused', () => {
    const { send, owners, stored } = server();
    const odd = ['F-5', 'VULZ-ACME-05', 'VULZ-ACME-1000000000'];

    expect(
      send(A, [
        ...odd.map((flowId) => {
          return line({ flowId });
        }),
        line({ type: 'queue', queue: ['F-5'] }),
        line({ type: 'flow-alias', flowId: 'F-5', ref: flow(1) }),
      ]),
    ).toEqual(
      ok(
        [1, 2, 3, 4, 5].map((seq) => {
          return { seq, reason: 'bad_event' };
        }),
      ),
    );
    expect(stored()).toEqual([]);
    expect(owners()).toEqual([]);
  });

  test('and one that written out again passes the size of a line is too big, not a batch that fails', () => {
    const { send, stored } = server();
    // `1e20` is 4 characters here and 21 written out.
    const grows = line().replace('{', `{"n":[${'1e20,'.repeat(5000)}1],`);

    expect(Buffer.byteLength(grows)).toBeLessThan(64 * 1024);
    expect(send(A, [grows, line()])).toEqual(ok([{ seq: 1, reason: 'too_big' }]));
    expect(stored()).toHaveLength(1);
  });

  test('and a batch that cannot be stored whole leaves nothing of itself', () => {
    const { db, send, stored, owners } = server();

    db.run(
      "CREATE TRIGGER boom BEFORE INSERT ON event WHEN json_extract(new.line, '$.summary') = 'boom' BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );

    expect(() => {
      return send(A, [line({ flowId: flow(1) }), line({ summary: 'boom' })]);
    }).toThrow('boom');
    expect(stored()).toEqual([]);
    expect(owners()).toEqual([]);
    expect(db.query('SELECT next FROM flow_counter').all()).toEqual([]);
  });

  test('and is on the disk before it is acknowledged', () => {
    const { db, send } = server();
    const run = spyOn(db, 'run');

    send(A, [line()]);

    expect(
      run.mock.calls.map(([sql]) => {
        return sql;
      }),
    ).toEqual(['PRAGMA synchronous = FULL', 'PRAGMA synchronous = NORMAL']);
  });
});

describe('an alias line', () => {
  const alias = (from: string, to: string): string => {
    return line({ type: 'flow-alias', flowId: from, ref: to });
  };

  test('of a pair another copy was moved by is acknowledged and not stored: a parent forwards it', () => {
    const { send, register, stored } = server();

    register(A, [1]);
    register(B, [1]);
    register(A, []);

    expect(send(A, [alias(flow(1), flow(2))])).toEqual(ok());
    expect(stored()).toEqual([]);
    // A pair the server did not make is judged as any other alias line.
    expect(send(A, [alias(flow(1), flow(3))])).toEqual(ok([{ seq: 1, reason: 'scope' }]));
  });

  test('of the sender own moved pair is acknowledged and not stored', () => {
    const { send, register, stored } = server();

    register(A, [1]);
    register(B, [1]);

    expect(send(B, [alias(flow(1), flow(2))])).toEqual(ok());
    expect(stored()).toEqual([]);
  });

  test('of a temporary id is taken; one that renumbers a flow of the server or goes round is not', () => {
    const { send, register, stored } = server();

    register(A, [1, 2]);

    expect(
      send(A, [
        alias('VULZ-ACME-TAAAAAAAA', flow(1)),
        alias(flow(1), flow(2)),
        alias(flow(1), 'VULZ-ACME-TAAAAAAAA'),
      ]),
    ).toEqual(
      ok([
        { seq: 2, reason: 'scope' },
        { seq: 3, reason: 'scope' },
      ]),
    );
    expect(stored()).toHaveLength(1);
  });
  test('that goes round is refused as a bad line', () => {
    const { send } = server();

    expect(
      send(A, [
        alias('VULZ-ACME-TAAAAAAAA', 'VULZ-ACME-TBBBBBBBB'),
        alias('VULZ-ACME-TBBBBBBBB', 'VULZ-ACME-TAAAAAAAA'),
      ]),
    ).toEqual(ok([{ seq: 2, reason: 'bad_event' }]));
  });

  test('of a moved pair is acknowledged from a copy that never registered too', () => {
    const { send, register, stored } = server();

    register(A, [1]);
    register(B, [1]);

    expect(send('cccccccc-0000-4000-8000-000000000003', [alias(flow(1), flow(2))])).toEqual(ok());
    expect(stored()).toEqual([]);
  });
});

describe('the quota of a token', () => {
  test('stops it for the day, and it starts again the next', () => {
    const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
    const db = store.database();
    const first = line();
    const batches = new IngestBatches({ db, quotaBytes: Buffer.byteLength(first) + 10 });
    const { token } = IngestTokens.add({ db, projects: ['ACME'] });
    const grant = IngestTokens.find({ db, token });

    const send = (one: string, now: number) => {
      return grant && batches.accept({ grant, origin: A, entries: [{ seq: 1, line: one }], now });
    };

    expect(send(first, NOW)).toEqual(ok());
    expect(send(line(), NOW)).toEqual({
      status: 429,
      retry: { value: 12 * 60 * 60 * 1000, unit: 'millisecond' },
    });
    expect(send(line(), NOW + 12 * 60 * 60 * 1000)).toEqual(ok());
    expect(IngestConstants.QUOTA_BYTES).toBe(256 * 1024 * 1024);
  });
});

describe('the rules lines a hook ships', () => {
  test('a rules-shown and a rules-read line are accepted and stored, not refused as bad_event', () => {
    const { send, stored } = server();
    const shown = line({ type: 'rules-shown', summary: 'server' });
    const read = line({ type: 'rules-read', summary: 'search-get' });

    expect(send(A, [shown, read])).toEqual(ok());
    expect(stored()).toEqual([shown, read]);
  });
});
