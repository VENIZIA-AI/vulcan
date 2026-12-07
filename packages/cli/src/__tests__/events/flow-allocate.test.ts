import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RecordValue } from '../../common/record.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { AliasStore } from '../../events/alias-store.ts';
import { FlowId } from '../../events/flow-id.ts';
import { EventLog, EventStore } from '../../events/index.ts';
import { FlowAllocator } from '../../transports/allocator.ts';
import { ShipStatuses } from '../../transports/constants.ts';
import { Shipper } from '../../transports/shipper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import type { TShipOutcome } from '../../transports/types.ts';
import { clock } from '../helpers/ship-fixtures.helper.ts';

afterAll(removeProjects);

const KEY = 'ACME';
const TEMP = /^VULZ-ACME-T[A-Z2-7]{8}$/;

interface ICall {
  path: string;
  auth: string | null;
  body: Record<string, unknown>;
}

/** A server that numbers flows: it answers `/flow` and `/flow/register`, or fails the way `state` says. */
const server = () => {
  const calls: ICall[] = [];
  const given = new Map<unknown, string>();
  const state = {
    next: 40,
    status: 200,
    isDown: false,
    id: undefined as string | undefined,
    aliased: [] as { from: string; to: string }[],
  };

  const fetcher = async (url: string, init: BunFetchRequestInit): Promise<Response> => {
    const body: unknown = JSON.parse(String(init.body));
    const path = new URL(url).pathname;

    if (state.isDown) {
      throw new TypeError('connect ECONNREFUSED');
    }

    calls.push({
      path,
      auth: new Headers(init.headers).get('authorization'),
      body: RecordValue.isRecord(body) ? body : {},
    });

    if (state.status !== 200) {
      return new Response('never kept', { status: state.status });
    }

    if (path.endsWith('/flow/register')) {
      return Response.json({ v: 1, status: 200, taken: [], aliased: state.aliased });
    }

    const key = RecordValue.isRecord(body) ? body['key'] : undefined;
    const known = given.get(key);

    if (known !== undefined) {
      return Response.json({ v: 1, status: 409, id: known }, { status: 409 });
    }

    const id = state.id ?? `VULZ-ACME-${state.next}`;

    state.next += 1;
    given.set(key, id);

    return Response.json({ v: 1, status: 200, id });
  };

  return { calls, given, state, fetcher };
};

const profile = (opts: { root: string; use: boolean }): void => {
  writeFileSync(
    join(opts.root, '.agents/local/profile.json'),
    JSON.stringify({
      schemaVersion: 1,
      board: {
        events: {
          transports: {
            central: {
              type: 'http',
              use: opts.use,
              ...(opts.use
                ? {
                    token: {
                      use: true,
                      secret: { file: '.agents/local/secrets/central.token' },
                      sendTo: 'localhost',
                    },
                  }
                : {}),
            },
          },
        },
      },
    }),
  );
};

/** The digest `project sync` writes for an entry. */
const digestOf = (tracked: unknown): string => {
  const held = VulcanConfigSchema.parse({ events: { transports: [tracked] } }).events.transports[0];

  return createHash('sha256').update(JSON.stringify(held)).digest('hex');
};

const project = (opts: { allocate?: boolean; url?: string; local?: boolean } = {}): string => {
  const url = opts.url ?? 'https://localhost/in/';
  const tracked = {
    name: 'central',
    type: 'http',
    use: true,
    url,
    allocate: { use: opts.allocate ?? true },
  };
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: KEY }, board: { events: { transports: [tracked] } } })};\n`,
    },
  });

  mkdirSync(join(root, '.agents/local/secrets'), { recursive: true });
  writeFileSync(join(root, '.agents/local/secrets/central.token'), 'T0KEN\n', { mode: 0o600 });
  writeFileSync(
    join(root, '.agents/local/vulcan.manifest.json'),
    JSON.stringify({
      project: { key: KEY },
      events: {
        log: true,
        transports: [
          {
            name: 'central',
            type: 'http',
            use: true,
            destination: url,
            host: 'localhost',
            digest: digestOf(tracked),
          },
        ],
      },
    }),
  );
  profile({ root, use: opts.local ?? true });

  return root;
};

const next = (opts: { root: string; fake: ReturnType<typeof server> }) =>
  FlowAllocator.next({ root: opts.root, key: KEY, fetcher: opts.fake.fetcher });

const resolve = (opts: { root: string; fake: ReturnType<typeof server> }) =>
  FlowAllocator.resolve({ root: opts.root, key: KEY, fetcher: opts.fake.fetcher });

const read = <T>(opts: { root: string; sql: string }): T[] => {
  const db = new Database(join(opts.root, '.agents/local/vulz.db'), { readonly: true });

  try {
    return db.query<T, []>(opts.sql).all();
  } finally {
    db.close();
  }
};

const notes = (root: string): string[] =>
  EventStore.readAll({ root })
    .events.filter((event) => event.type === 'needs-owner')
    .map((event) => event.summary);

describe('a number from the allocating entry', () => {
  test('registers the numbers already given, then takes the number of the server', async () => {
    const root = project();
    const fake = server();

    FlowId.next({ root, key: KEY });
    FlowId.next({ root, key: KEY });

    const result = await next({ root, fake });
    expect(result).toMatchObject({ id: 'VULZ-ACME-40' });
    expect(fake.calls.map((call) => call.path)).toEqual(['/in/flow/register', '/in/flow']);
    expect(fake.calls[0]?.body).toEqual({ v: 1, project: KEY, numbers: [1, 2] });
    expect(fake.calls[1]?.auth).toBe('Bearer T0KEN');
    expect(fake.calls[1]?.body['key']).toMatch(TEMP);

    await next({ root, fake });

    expect(fake.calls.map((call) => call.path)).toHaveLength(3);
    // A local number after the server's goes past them.
    expect(FlowId.next({ root, key: KEY })).toBe('VULZ-ACME-42');
  });

  test('an entry that does not allocate, or is off in the profile, is never asked', async () => {
    const fake = server();

    for (const root of [project({ allocate: false }), project({ local: false })]) {
      const result2 = await next({ root, fake });
      expect(result2).toEqual({ id: 'VULZ-ACME-1' });
    }

    expect(fake.calls).toEqual([]);
  });

  test('off and on again: a local number in between makes register run again and carry it', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    profile({ root, use: false });
    await next({ root, fake });
    profile({ root, use: true });
    fake.calls.length = 0;
    await next({ root, fake });

    // 40 is the server's own: only the one given out here is new to it.
    expect(fake.calls[0]?.body['numbers']).toEqual([41]);
  });

  test('a register that fails gives a local number and is tried again', async () => {
    const root = project();
    const fake = server();

    fake.state.isDown = true;

    const result3 = await next({ root, fake });
    expect(result3).toMatchObject({ id: 'VULZ-ACME-1' });

    fake.state.isDown = false;
    await next({ root, fake });

    expect(fake.calls[0]?.body['numbers']).toEqual([1]);
  });

  test.each([429, 500, 404])(
    'HTTP %i after registering gives a temporary id, the one that was sent',
    async (status) => {
      const root = project();
      const fake = server();

      await next({ root, fake });
      fake.state.status = status;

      const made = await next({ root, fake });

      expect(made.id).toMatch(TEMP);
      expect(made.id).toBe(String(fake.calls.at(-1)?.body['key']));
      expect(made.note).toContain(`HTTP ${status}`);
      expect(made.note).not.toContain('never kept');
      expect(notes(root)).toEqual([]);
    },
  );

  test.each([401, 403])('HTTP %i raises one needs-owner, not one per call', async (status) => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    fake.state.status = status;
    await next({ root, fake });
    await next({ root, fake });

    expect(notes(root)).toHaveLength(1);
  });

  test('a halted entry is not called', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });

    const { HaltFingerprint } = await import('../../transports/fingerprint.ts');

    {
      using store = EventStore.open({ root });
      const halted = HaltFingerprint.of({ root, db: store.database(), name: 'central' });

      store
        .database()
        .prepare(
          "INSERT INTO ship_cursor (transport, destination, acked_seq, bound_ms, updated_ms, halted_fingerprint) VALUES ('central', 'x', 0, 0, 0, ?) ON CONFLICT (transport) DO UPDATE SET halted_fingerprint = excluded.halted_fingerprint",
        )
        .run(halted);
    }

    fake.calls.length = 0;

    const result4 = await next({ root, fake });
    expect(result4.id).toMatch(TEMP);
    expect(fake.calls).toEqual([]);
  });

  test.each([
    'VULZ-OTHER-5',
    'VULZ-ACME-TABCDEFGH',
    'VULZ-ACME-5; rm',
    'VULZ-ACME-99999999999999999',
  ])('an answer with the id %s is not used', async (id) => {
    const root = project();
    const fake = server();

    fake.state.id = id;

    const result5 = await next({ root, fake });
    expect(result5.id).toMatch(TEMP);
  });

  test('a number this database already has is not used twice', async () => {
    const root = project();
    const fake = server();

    FlowId.next({ root, key: KEY });
    fake.state.id = 'VULZ-ACME-1';

    const result6 = await next({ root, fake });
    expect(result6.id).toMatch(TEMP);
    expect(notes(root)).toHaveLength(1);
  });

  test('the pairs register says are aliased become flow-alias lines', async () => {
    const root = project();
    const fake = server();

    FlowId.next({ root, key: KEY });

    {
      using store = EventStore.open({ root });

      store.append({
        project: KEY,
        events: [
          EventLog.build({
            type: 'flow',
            summary: 'mine',
            actor: 'a',
            source: 'cli',
            flowId: 'VULZ-ACME-1',
          }),
        ],
      });
    }

    fake.state.aliased = [
      { from: 'VULZ-ACME-1', to: 'VULZ-ACME-30' },
      { from: 'VULZ-OTHER-1', to: 'VULZ-OTHER-2' },
      // A number that was not sent: not this database's to move.
      { from: 'VULZ-ACME-8', to: 'VULZ-ACME-31' },
    ];
    await next({ root, fake });

    const flows = EventStore.readAll({ root }).events.filter((event) => event.type === 'flow');

    expect(flows.map((event) => event.flowId)).toEqual(['VULZ-ACME-30']);
    expect(read({ root, sql: 'SELECT alias FROM flow_alias' })).toEqual([{ alias: 'VULZ-ACME-1' }]);
    expect(notes(root)).toHaveLength(1);
  });
});

describe('a temporary id gets its number from the shipper', () => {
  test('on 200, and on 409 after a lost answer; the cursor floor of a name gets the transport set', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    fake.state.status = 503;

    const first = await next({ root, fake });
    const second = await next({ root, fake });

    fake.state.status = 200;
    // The server numbered the second one and the answer was lost.
    fake.given.set(second.id, 'VULZ-ACME-77');
    await resolve({ root, fake });

    expect(
      read<{ alias: string; flowId: string }>({
        root,
        sql: 'SELECT alias, flow_id AS flowId FROM flow_alias ORDER BY flow_id',
      }),
    ).toEqual([
      { alias: first.id, flowId: 'VULZ-ACME-41' },
      { alias: second.id, flowId: 'VULZ-ACME-77' },
    ]);
    expect(read({ root, sql: 'SELECT id FROM flow WHERE is_temp = 1' })).toEqual([]);
    expect(read<{ transport: string }>({ root, sql: 'SELECT transport FROM ship_cursor' })).toEqual(
      [{ transport: 'central' }],
    );
  });

  test('stops at the first call that fails', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    fake.state.status = 503;
    await next({ root, fake });
    await next({ root, fake });
    fake.calls.length = 0;
    await resolve({ root, fake });

    expect(fake.calls).toHaveLength(1);
  });
});

describe('where the allocator is called from', () => {
  test('flow add, with a server that does not answer, still makes the flow and says why', () => {
    const root = project({ url: 'https://localhost:1/in' });
    const added = runCli({
      args: ['flow', 'add', '--title', 'Sign in'],
      cwd: root,
      env: { ...hermeticEnv(), VULCAN_ACTOR: 'dev-a-1' },
    });

    expect(added.code, added.stderr).toBe(0);
    expect(added.stdout.trim()).toBe('VULZ-ACME-1');
    expect(added.stderr).toContain('a local number: central did not take');
    expect(added.stderr).not.toContain('T0KEN');
  });

  test('a shipper runs what follows a batch only after the destination took it', async () => {
    const root = project();
    const outcomes: TShipOutcome[] = [
      { status: ShipStatuses.RETRY, error: 'down', retryMs: 1 },
      { status: ShipStatuses.SENT, ackedSeq: 1, dead: [] },
    ];
    const seen: string[] = [];

    {
      using store = EventStore.open({ root });
      const { ActiveTransports } = await import('../../transports/active.ts');

      store.append({
        project: KEY,
        events: [EventLog.build({ type: 'commit', summary: 'x', actor: 'a', source: 'cli' })],
        transports: ActiveTransports.read({ root }),
      });
    }

    await Shipper.run({
      root,
      name: 'central',
      sender: {
        send: async () => {
          const outcome = outcomes.shift() ?? { status: ShipStatuses.SENT, ackedSeq: 1, dead: [] };

          seen.push(outcome.status);

          return outcome;
        },
      },
      afterSent: async () => {
        seen.push('after');
      },
      clock: clock(),
    });

    expect(seen).toEqual(['retry', 'sent', 'after']);
  });
});

/** Makes `count` temporary ids and has the server answer each with a number that is already a flow here. */
const stuck = async (opts: { root: string; fake: ReturnType<typeof server>; count: number }) => {
  const { root, fake } = opts;

  FlowId.next({ root, key: KEY });
  await next({ root, fake });
  fake.state.status = 503;

  const made: string[] = [];

  for (let index = 0; index < opts.count; index += 1) {
    const one = await next({ root, fake });

    made.push(one.id);
    fake.given.set(one.id, 'VULZ-ACME-1');
  }

  fake.state.status = 200;

  return made;
};

describe('a temporary id the server gives a number that is already a flow here', () => {
  test('is noted once and asked no more, however often the shipper resolves', async () => {
    const root = project();
    const fake = server();

    await stuck({ root, fake, count: 1 });
    fake.calls.length = 0;
    await resolve({ root, fake });
    await resolve({ root, fake });
    await resolve({ root, fake });

    expect(notes(root)).toHaveLength(1);
    expect(fake.calls).toHaveLength(1);
  });

  test('lets the shipper go idle: its own note starts no other', async () => {
    const root = project();
    const fake = server();
    let sends = 0;

    await stuck({ root, fake, count: 1 });

    {
      using store = EventStore.open({ root });
      const { ActiveTransports } = await import('../../transports/active.ts');

      store.append({
        project: KEY,
        events: [EventLog.build({ type: 'commit', summary: 'x', actor: 'a', source: 'cli' })],
        transports: ActiveTransports.read({ root }),
      });
    }

    await Shipper.run({
      root,
      name: 'central',
      sender: {
        send: async ({ rows }) => {
          sends += 1;

          return sends > 20
            ? { status: ShipStatuses.HALT, error: 'looping' }
            : { status: ShipStatuses.SENT, ackedSeq: rows.at(-1)?.seq ?? 0, dead: [] };
        },
      },
      afterSent: () => resolve({ root, fake }),
      clock: clock(),
    });

    expect(sends).toBeGreaterThan(0);
    expect(sends).toBeLessThan(5);
    expect(notes(root)).toHaveLength(1);
  });

  test('does not keep a newer one waiting', async () => {
    const root = project();
    const fake = server();

    await stuck({ root, fake, count: 5 });
    fake.state.status = 503;

    const newer = await next({ root, fake });

    fake.state.status = 200;
    await resolve({ root, fake });
    await resolve({ root, fake });

    expect(
      read<{ alias: string }>({ root, sql: 'SELECT alias FROM flow_alias' }).map(
        (one) => one.alias,
      ),
    ).toEqual([newer.id]);
  });
});

describe('which server is asked and when the numbers are sent again', () => {
  const entry = (opts: { name: string; url: string; allocate: boolean }) => ({
    name: opts.name,
    type: 'http',
    use: true,
    url: opts.url,
    allocate: { use: opts.allocate },
  });

  /**
   * A project with these http entries and the database of `from`. A new folder each time: a config module is loaded once per
   * process.
   */
  const rewrite = (opts: { from: string; entries: ReturnType<typeof entry>[] }): string => {
    const { entries } = opts;
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: KEY }, board: { events: { transports: entries } } })};\n`,
      },
    });

    mkdirSync(join(root, '.agents'), { recursive: true });
    cpSync(join(opts.from, '.agents/local'), join(root, '.agents/local'), { recursive: true });
    writeFileSync(
      join(root, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({
        project: { key: KEY },
        events: {
          log: true,
          transports: entries.map((one) => ({
            name: one.name,
            type: 'http',
            use: true,
            destination: one.url,
            host: 'localhost',
            digest: digestOf(one),
          })),
        },
      }),
    );
    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({
        schemaVersion: 1,
        board: {
          events: {
            transports: Object.fromEntries(
              entries.map(({ name }) => [name, { type: 'http', use: true }]),
            ),
          },
        },
      }),
    );

    return root;
  };

  const paths = (fake: ReturnType<typeof server>): string[] => fake.calls.map((call) => call.path);

  test('another url registers again, another name of the same url does not, and the other entries are not asked', async () => {
    const fake = server();
    const audit = entry({ name: 'audit', url: 'https://localhost/audit', allocate: false });
    const at = (opts: { from: string; name: string; url: string }): string =>
      rewrite({
        from: opts.from,
        entries: [audit, entry({ name: opts.name, url: opts.url, allocate: true })],
      });
    const first = at({ from: project(), name: 'central', url: 'https://localhost/in' });

    await next({ root: first, fake });

    expect(paths(fake)).toEqual(['/in/flow/register', '/in/flow']);

    const renamed = at({ from: first, name: 'renamed', url: 'https://localhost/in' });

    fake.calls.length = 0;
    await next({ root: renamed, fake });

    expect(paths(fake)).toEqual(['/in/flow']);

    const moved = at({ from: renamed, name: 'renamed', url: 'https://localhost/new' });

    fake.calls.length = 0;
    await next({ root: moved, fake });

    expect(paths(fake)).toEqual(['/new/flow/register', '/new/flow']);
  });
});

describe('a config the last sync did not see', () => {
  test('is not called: the flow gets a number here and the note says to sync', async () => {
    const root = project();
    const remote = server();

    writeFileSync(
      join(root, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({
        project: { key: KEY },
        events: {
          log: true,
          transports: [
            {
              name: 'central',
              type: 'http',
              use: true,
              destination: 'https://localhost/in/',
              host: 'localhost',
              digest: 'what the last sync saw',
            },
          ],
        },
      }),
    );

    const got = await FlowAllocator.next({ root, key: KEY, fetcher: remote.fetcher });

    expect(remote.calls).toEqual([]);
    expect(got.id).toBe('VULZ-ACME-1');
    expect(got.note).toContain('vulcan project sync');
  });
});

describe('what register sends', () => {
  const registered = (fake: ReturnType<typeof server>): unknown[] =>
    fake.calls
      .filter((call) => call.path.endsWith('/register'))
      .map((call) => call.body['numbers']);

  /** A number given out here makes the next call register again. */
  const again = async (opts: { root: string; fake: ReturnType<typeof server> }): Promise<void> => {
    FlowId.next({ root: opts.root, key: KEY });
    await next(opts);
  };

  test('a local number once: the server holds it after its 200', async () => {
    const root = project();
    const fake = server();

    FlowId.next({ root, key: KEY });
    await next({ root, fake });
    // The fake does not read what it is told: its numbers are kept clear of the local ones.
    fake.state.next = 100;
    await again({ root, fake });
    fake.state.next = 200;
    await again({ root, fake });

    // 1, then each local number after the server's 40 and 100.
    expect(registered(fake)).toEqual([[1], [41], [101]]);
  });

  test('never a number the server gave, at once or later through the shipper', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    fake.state.status = 500;

    const temp = await next({ root, fake });

    expect(temp.id).toMatch(TEMP);
    fake.state.status = 200;
    await resolve({ root, fake });
    fake.calls.length = 0;
    fake.state.next = 100;
    await again({ root, fake });

    expect(registered(fake)).toEqual([[42]]);
    expect(
      read<{ num: number; origin: string }>({
        root,
        sql: 'SELECT num, origin FROM flow ORDER BY num',
      }),
    ).toEqual([
      { num: 40, origin: 'server' },
      { num: 41, origin: 'server' },
      { num: 42, origin: 'local' },
      { num: 100, origin: 'server' },
    ]);
  });

  test('a number an older release claimed, with no flow row, once', async () => {
    const root = project();
    const fake = server();

    mkdirSync(join(root, '.agents/local/events/.flow-ids'), { recursive: true });
    writeFileSync(join(root, '.agents/local/events/.flow-ids/ACME-7'), '');
    await next({ root, fake });
    await again({ root, fake });

    expect(registered(fake)).toEqual([[7], [41]]);
  });

  test('not a number the server moved a flow away from', async () => {
    const root = project();
    const fake = server();

    FlowId.next({ root, key: KEY });
    fake.state.aliased = [{ from: 'VULZ-ACME-1', to: 'VULZ-ACME-9' }];
    await next({ root, fake });
    fake.state.aliased = [];
    await again({ root, fake });

    expect(registered(fake)).toEqual([[1], [41]]);
  });
});

describe('a claim of an older release and a number that was moved away from', () => {
  test('a number the server gives that an older release claimed is not taken', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    writeFileSync(join(root, '.agents/local/events/.flow-ids/ACME-41'), '');

    const made = await next({ root, fake });

    expect(made.id).toMatch(TEMP);
    expect(made.note).toContain('already a flow here');
  });

  test('is not sent to another server: the flow left that number', () => {
    const root = project();

    FlowId.next({ root, key: KEY });
    FlowId.next({ root, key: KEY });

    using store = EventStore.open({ root });

    store.flowAlias({ project: KEY, from: 'VULZ-ACME-1', to: 'VULZ-ACME-9' });

    expect(
      AliasStore.unregistered({
        db: store.database(),
        project: KEY,
        server: 'https://other/in',
        claimed: FlowId.claimed({ root, key: KEY }),
      }),
    ).toEqual([2]);
  });
});
