import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { VulcanConfigSchema } from '../../config/index.ts';
import { EventStoreConstants } from '../../events/common/index.ts';
import { EventLog } from '../../events/log.ts';
import { EventRetention } from '../../events/retention.ts';
import { EventStore } from '../../events/store.ts';
import { VulzLogger } from '../../events/vulz-logger.ts';
import { ProjectManifest } from '../../manifest/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import type { ITransportSet } from '../../transports/active.ts';
import { TransportResolver } from '../../transports/resolver.ts';
import { EventRows } from '../helpers/event-rows.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const KEY = 'ACME';
const NOW = Date.parse('2026-12-01T00:00:00.000Z');
const DAY = 86_400_000;
const LIMITS = { maxBytes: 20_000, maxAgeDays: 30 };
const KEY32 = Buffer.alloc(32, 1).toString('base64');

const put = (root: string, file: string, value: unknown): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
};

const set = (opts: {
  active: { name: string; destination: string; type?: 'http' | 'tcp' | 'udp' }[];
  names?: string[];
  loadedMs?: number;
}): ITransportSet => ({
  names: opts.names ?? opts.active.map((one) => one.name),
  active: opts.active.map((one) => ({ type: 'http', ...one })),
  loadedMs: opts.loadedMs ?? Date.now(),
  isReadable: true,
});

const append = (opts: { root: string; summaries: string[]; transports?: ITransportSet }): void => {
  using store = EventStore.open({ root: opts.root });

  store.append({
    project: KEY,
    events: opts.summaries.map((summary) =>
      EventLog.build({ type: 'commit', actor: 'a', source: 'cli', summary, now: NOW }),
    ),
    ...(opts.transports === undefined ? {} : { transports: opts.transports }),
  });
};

const query = <T>(root: string, sql: string): T[] => {
  const db = new Database(EventStore.fileOf({ root }));

  try {
    return db.query<T, []>(sql).all();
  } finally {
    db.close();
  }
};

const run = (root: string, sql: string): void => {
  const db = new Database(EventStore.fileOf({ root }));

  db.run(sql);
  db.close();
};

const cursors = (root: string) =>
  query<{ transport: string; destination: string; ackedSeq: number; boundMs: number }>(
    root,
    'SELECT transport, destination, acked_seq AS ackedSeq, bound_ms AS boundMs FROM ship_cursor ORDER BY transport',
  );

const notes = (root: string): string[] =>
  EventStore.readAll({ root })
    .events.filter((event) => event.type === 'needs-owner')
    .map((event) => event.summary);

const seeded2 = (): string => {
  const root = createProject({ files: {} });

  EventRows.insert({ root, rows: [{ ts: NOW - 1000, pad: 100 }] });

  return root;
};

describe('the plain reader and the resolver agree on every off-rule', () => {
  const cases: {
    title: string;
    tracked: unknown[];
    local: Record<string, unknown>;
    on: boolean;
  }[] = [
    {
      title: 'an http entry with no secret',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://a.example.com/in' }],
      local: { a: { type: 'http', use: true } },
      on: true,
    },
    {
      title: 'a token pinned to the host, IPv6 brackets or not',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://[::1]/in' }],
      local: {
        a: { type: 'http', use: true, token: { use: true, secret: { env: 'T' }, sendTo: '[::1]' } },
      },
      on: true,
    },
    {
      title: 'a token pinned to another host',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://a.example.com/in' }],
      local: {
        a: {
          type: 'http',
          use: true,
          token: { use: true, secret: { env: 'T' }, sendTo: 'b.example.com' },
        },
      },
      on: false,
    },
    {
      title: 'a token that is on with no secret',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://a.example.com/in' }],
      local: { a: { type: 'http', use: true, token: { use: true, sendTo: 'a.example.com' } } },
      on: false,
    },
    {
      title: 'a leaf with a key the schema does not know',
      tracked: [{ name: 'a', type: 'http', use: true, url: 'https://a.example.com/in' }],
      local: { a: { type: 'http', use: true, extra: 1 } },
      on: false,
    },
    {
      title: 'a client certificate with its key and host',
      tracked: [{ name: 'a', type: 'tcp', use: true, host: 'a.example.com', port: 9 }],
      local: {
        a: {
          type: 'tcp',
          use: true,
          mtls: {
            use: true,
            certificate: { file: 'c.crt' },
            key: { file: 'c.key' },
            sendTo: 'a.example.com',
          },
        },
      },
      on: true,
    },
    {
      title: 'a client certificate with no key',
      tracked: [{ name: 'a', type: 'tcp', use: true, host: 'a.example.com', port: 9 }],
      local: {
        a: {
          type: 'tcp',
          use: true,
          mtls: { use: true, certificate: { file: 'c.crt' }, sendTo: 'a.example.com' },
        },
      },
      on: false,
    },
    {
      title: 'a parent with an absolute path',
      tracked: [{ name: 'a', type: 'parent', use: true }],
      local: { a: { type: 'parent', use: true, path: '/p/.agents/local/vulz.db' } },
      on: true,
    },
    {
      title: 'a parent with a relative path',
      tracked: [{ name: 'a', type: 'parent', use: true }],
      local: { a: { type: 'parent', use: true, path: 'p/vulz.db' } },
      on: false,
    },
    {
      title: 'a udp entry with its token and host',
      tracked: [
        {
          name: 'a',
          type: 'udp',
          use: true,
          host: 'a.example.com',
          port: 9,
          family: 'ip4',
        },
      ],
      local: {
        a: {
          type: 'udp',
          use: true,
          token: { env: 'T' },
          sendTo: 'a.example.com',
          serverKey: KEY32,
        },
      },
      on: true,
    },
    {
      title: 'a udp entry with no token',
      tracked: [
        {
          name: 'a',
          type: 'udp',
          use: true,
          host: 'a.example.com',
          port: 9,
          family: 'ip4',
        },
      ],
      local: { a: { type: 'udp', use: true, sendTo: 'a.example.com', serverKey: KEY32 } },
      on: false,
    },
    ...[
      ['with no server key', undefined],
      [
        'whose server key is the identity point',
        Buffer.from(`01${'00'.repeat(31)}`, 'hex').toString('base64'),
      ],
      ['whose server key is all zero', Buffer.alloc(32).toString('base64')],
      ['whose server key is short', 'AAAA'],
    ].map(([title, serverKey]) => ({
      title: `a udp entry ${title}`,
      tracked: [
        { name: 'a', type: 'udp', use: true, host: 'a.example.com', port: 9, family: 'ip4' },
      ],
      local: {
        a: {
          type: 'udp',
          use: true,
          token: { env: 'T' },
          sendTo: 'a.example.com',
          ...(serverKey === undefined ? {} : { serverKey }),
        },
      },
      on: false,
    })),
  ];

  test.each(cases)('$title', (one) => {
    const config = VulcanConfigSchema.parse({ events: { transports: one.tracked } });
    const root = createProject({ files: {} });

    put(root, '.agents/local/vulcan.manifest.json', ProjectManifest.render({ root, config }));
    put(root, '.agents/local/profile.json', { board: { events: { transports: one.local } } });

    const resolver = TransportResolver.resolve({
      tracked: config.events.transports,
      local: one.local,
    });

    expect(resolver.entries.some((entry) => entry.isActive)).toBe(one.on);
    expect(ActiveTransports.read({ root }).active.length > 0).toBe(one.on);
  });
});

describe('the manifest carries the transports', () => {
  test('name, type, use, the canonical destination, the host and a digest of the entry; a parent has no destination; nothing for an empty list', () => {
    const root = createProject({ files: {} });
    const config = VulcanConfigSchema.parse({
      events: {
        hooks: { use: true },
        transports: [
          { name: 'h', type: 'http', use: true, url: 'https://H.example.com/in?x=1' },
          { name: 't', type: 'tcp', use: true, host: 'A.example.com', port: 9 },
          { name: 'p', type: 'parent', use: true },
          { name: 'o', type: 'parent', use: false },
        ],
      },
    });
    const listed = JSON.parse(ProjectManifest.render({ root, config })).events.transports;

    const digest = expect.stringMatching(/^[0-9a-f]{64}$/);

    expect(listed).toEqual([
      {
        digest,
        name: 'h',
        type: 'http',
        use: true,
        destination: 'https://h.example.com/in?x=1',
        host: 'h.example.com',
      },
      {
        digest,
        name: 't',
        type: 'tcp',
        use: true,
        destination: 'tcp:a.example.com:9',
        host: 'a.example.com',
      },
      { digest, name: 'p', type: 'parent', use: true, destination: '', host: '' },
      { digest, name: 'o', type: 'parent', use: false, destination: '', host: '' },
    ]);

    const none = VulcanConfigSchema.parse({ events: { hooks: { use: true } } });

    expect(
      JSON.parse(ProjectManifest.render({ root, config: none })).events.transports,
    ).toBeUndefined();
  });

  test('a commit through the logger makes the cursor of an active name', () => {
    const root = createProject({ files: {} });

    EventRows.activate({ root, name: 'central' });

    using logger = VulzLogger.open({ root, source: 'cli', console: { use: false } });

    logger.commit({
      events: [
        EventLog.build({ type: 'commit', actor: 'a', source: 'cli', summary: 'x', now: NOW }),
      ],
    });
    expect(cursors(root).map((row) => row.transport)).toEqual(['central']);
  });
});

describe('the reader of a manifest it cannot use', () => {
  test('a file that is not JSON, a list that is not a list, a bad name, a duplicate and an unknown type are unreadable, never an error', () => {
    const root = createProject({ files: {} });

    const bad = (transports: unknown) => {
      put(root, '.agents/local/vulcan.manifest.json', { events: { log: true, transports } });

      return ActiveTransports.read({ root }).isReadable;
    };

    expect(bad([{ name: 'a', type: 'http', use: true, destination: 'https://x/' }])).toBe(true);
    expect(bad({})).toBe(false);
    expect(bad([{ name: 'A!', type: 'http', use: true }])).toBe(false);
    expect(
      bad([
        { name: 'a', type: 'http', use: true },
        { name: 'a', type: 'http', use: true },
      ]),
    ).toBe(false);
    expect(bad([{ name: 'a', type: 'smtp', use: true }])).toBe(false);

    put(root, '.agents/local/vulcan.manifest.json', '{ not json');
    expect(ActiveTransports.read({ root })).toMatchObject({
      isReadable: false,
      names: [],
      active: [],
    });
  });

  test('a __proto__ key in the profile map is no transport', () => {
    const root = createProject({ files: {} });

    put(root, '.agents/local/vulcan.manifest.json', {
      events: { transports: [{ name: 'a', type: 'http', use: true, destination: 'https://x/' }] },
    });
    put(
      root,
      '.agents/local/profile.json',
      '{"board":{"events":{"transports":{"__proto__":{"type":"http","use":true}}}}}',
    );
    expect(ActiveTransports.read({ root }).active).toEqual([]);
  });

  test('retention then deletes nothing unsent and removes no cursor', () => {
    const root = createProject({ files: {} });

    EventRows.insert({
      root,
      rows: Array.from({ length: 3 }, () => ({ ts: NOW - 40 * DAY, pad: 100 })),
    });
    EventRows.acknowledge({ root, seq: 1, transport: 'central' });
    run(root, 'UPDATE ship_cursor SET updated_ms = ' + (NOW - 90 * DAY));
    put(
      root,
      '.agents/local/vulcan.manifest.json',
      '{ "events": { "log": true, "transports": 5 } }',
    );

    expect(
      EventRetention.run({ root, limits: { maxBytes: 100_000_000, maxAgeDays: 30 }, now: NOW })
        .rows,
    ).toBe(1);
    expect(cursors(root)).toHaveLength(1);
  });
});

describe('the heir of a cursor', () => {
  test('a name that is listed but off hands nothing over, a udp name never takes a tcp cursor, and two orphans give the lower position', () => {
    const root = createProject({ files: {} });

    append({ root, summaries: ['one', 'two', 'three'] });
    run(
      root,
      `INSERT INTO ship_cursor (transport, destination, acked_seq, bound_ms, updated_ms) VALUES
         ('off', 'https://d/', 2, 1, 1), ('gone-a', 'https://e/', 3, 1, 1), ('gone-b', 'https://e/', 1, 1, 1),
         ('old-tcp', 'tcp:h.example.com:9', 3, 1, 1)`,
    );
    append({
      root,
      summaries: ['four'],
      transports: set({
        names: ['off', 'x', 'y', 'z'],
        active: [
          { name: 'x', destination: 'https://d/' },
          { name: 'y', destination: 'https://e/' },
          { name: 'z', destination: 'udp:h.example.com:9', type: 'udp' },
        ],
      }),
    });

    const acked = Object.fromEntries(cursors(root).map((row) => [row.transport, row.ackedSeq]));

    expect(acked['x']).toBe(3);
    expect(acked['y']).toBe(1);
    expect(acked['z']).toBe(3);
    expect(notes(root).filter((text) => text.includes('transport z'))).toHaveLength(1);
  });
});

describe('the stamp of a binding is the load time of the config', () => {
  test('a writer with an older config that commits first does not block the rebind of a newer one', () => {
    const root = createProject({ files: {} });
    const loaded = Date.now();

    append({
      root,
      summaries: ['one'],
      transports: set({
        active: [{ name: 'a', destination: 'https://d1/' }],
        loadedMs: loaded - 5000,
      }),
    });
    expect(cursors(root)[0]?.boundMs).toBe(loaded - 5000);

    append({
      root,
      summaries: ['two'],
      transports: set({ active: [{ name: 'a', destination: 'https://d2/' }], loadedMs: loaded }),
    });
    expect(cursors(root)[0]).toMatchObject({ destination: 'https://d2/', boundMs: loaded });
    expect(notes(root)).toHaveLength(1);
  });
});

describe('a name that was off while the log deleted rows', () => {
  const on = set({ active: [{ name: 'a', destination: 'https://d/' }] });
  const wasOff = (root: string): string[] =>
    notes(root).filter((text) => text.includes('were deleted before it was sent'));

  test('rows between an exempt row that stays and the next kept row are noticed once', () => {
    const root = createProject({ files: {} });

    append({ root, summaries: ['one'] });
    append({ root, summaries: ['two'], transports: on });

    for (let i = 3; i <= 10; i++) {
      append({ root, summaries: [`e${i}`] });
    }

    run(root, "UPDATE ship_cursor SET acked_seq = 1 WHERE transport = 'a'");
    run(root, 'DELETE FROM event WHERE seq BETWEEN 2 AND 9');
    run(
      root,
      `INSERT INTO meta (key, value) VALUES ('${EventStoreConstants.RETENTION_DELETED_KEY}', '9')`,
    );
    append({ root, summaries: ['eleven'], transports: on });

    expect(cursors(root)[0]?.ackedSeq).toBe(9);
    expect(wasOff(root)).toHaveLength(1);

    append({ root, summaries: ['twelve'], transports: on });
    expect(wasOff(root)).toHaveLength(1);
  });

  test('a ship_loss row that reaches the deleted position covers it; one that stops short does not', () => {
    const root = createProject({ files: {} });

    append({ root, summaries: ['one', 'two'], transports: on });
    run(root, "UPDATE ship_cursor SET acked_seq = 0 WHERE transport = 'a'");
    run(
      root,
      `INSERT INTO meta (key, value) VALUES ('${EventStoreConstants.RETENTION_DELETED_KEY}', '100')`,
    );
    run(
      root,
      "INSERT INTO ship_loss (crossed_ms, transport, from_seq, to_seq, count) VALUES (1, 'a', 6, 20, 15)",
    );
    append({ root, summaries: ['three'], transports: on });

    expect(wasOff(root)).toHaveLength(1);

    const covered = createProject({ files: {} });

    append({ root: covered, summaries: ['one', 'two'], transports: on });
    run(covered, "UPDATE ship_cursor SET acked_seq = 0 WHERE transport = 'a'");
    run(
      covered,
      `INSERT INTO meta (key, value) VALUES ('${EventStoreConstants.RETENTION_DELETED_KEY}', '20')`,
    );
    run(
      covered,
      "INSERT INTO ship_loss (crossed_ms, transport, from_seq, to_seq, count) VALUES (1, 'a', 6, 20, 15)",
    );
    append({ root: covered, summaries: ['three'], transports: on });
    expect(wasOff(covered)).toHaveLength(0);
  });

  test('retention records the highest position it deleted', () => {
    const root = createProject({ files: {} });

    EventRows.insert({
      root,
      rows: Array.from({ length: 3 }, () => ({ ts: NOW - 40 * DAY, pad: 100 })),
    });
    EventRetention.run({ root, limits: LIMITS, now: NOW });

    expect(
      query<{ value: string }>(
        root,
        `SELECT value FROM meta WHERE key = '${EventStoreConstants.RETENTION_DELETED_KEY}'`,
      ),
    ).toEqual([{ value: '3' }]);
  });
});

describe('the hard cap', () => {
  const seeded = (rows: number, pad: number): string => {
    const root = createProject({ files: {} });

    EventRows.insert({ root, rows: Array.from({ length: rows }, () => ({ ts: NOW - 1000, pad })) });

    return root;
  };

  test('over several chunks: one ship_loss row per name with the whole range, an active name with no row counts as behind, one note', () => {
    const root = seeded(1200, 200);

    EventRows.activate({ root, name: 'fresh' });

    const first = EventRetention.run({ root, limits: LIMITS, now: NOW });
    const loss = query<{ transport: string; fromSeq: number; toSeq: number; count: number }>(
      root,
      'SELECT transport, from_seq AS fromSeq, to_seq AS toSeq, count FROM ship_loss',
    );

    expect(first.rows).toBeGreaterThan(EventStoreConstants.RETENTION_CHUNK_ROWS);
    expect(loss).toEqual([
      { transport: 'fresh', fromSeq: 1, toSeq: expect.any(Number), count: first.rows },
    ]);
    expect(loss[0]?.toSeq).toBe(first.rows);
    expect(notes(root)).toHaveLength(1);

    EventRetention.run({ root, limits: LIMITS, now: NOW });
    expect(query(root, 'SELECT 1 FROM ship_loss')).toHaveLength(1);
  });

  test('a crossing that is still open goes on between the limit and twice the limit', () => {
    const root = seeded(120, 400);

    EventRows.activate({ root, name: 'fresh' });
    run(
      root,
      `INSERT INTO meta (key, value) VALUES ('${EventStoreConstants.RETENTION_CAP_KEY}', '${NOW - 1000}')`,
    );

    expect(
      EventRetention.run({ root, limits: { maxBytes: 30_000, maxAgeDays: 30 }, now: NOW }).rows,
    ).toBeGreaterThan(0);
    expect(query(root, 'SELECT 1 FROM ship_loss')).toHaveLength(1);
  });
});

describe('the hard cap while the list cannot be read', () => {
  test('the loss goes to the cursor rows; with none, nothing unsent is deleted', () => {
    const withRow = createProject({ files: {} });

    EventRows.insert({
      root: withRow,
      rows: Array.from({ length: 150 }, () => ({ ts: NOW - 1000, pad: 400 })),
    });
    EventRows.acknowledge({ root: withRow, seq: 1, transport: 'central' });
    put(
      withRow,
      '.agents/local/vulcan.manifest.json',
      '{ "events": { "log": true, "transports": 5 } }',
    );
    EventRetention.run({ root: withRow, limits: LIMITS, now: NOW });
    expect(
      query<{ transport: string }>(withRow, 'SELECT transport FROM ship_loss')[0]?.transport,
    ).toBe('central');

    const none = createProject({ files: {} });

    EventRows.insert({
      root: none,
      rows: Array.from({ length: 150 }, () => ({ ts: NOW - 1000, pad: 400 })),
    });
    put(
      none,
      '.agents/local/vulcan.manifest.json',
      '{ "events": { "log": true, "transports": 5 } }',
    );
    expect(EventRetention.run({ root: none, limits: LIMITS, now: NOW }).rows).toBe(0);
  });
});

describe('pruning', () => {
  test('a stale lock of an unlisted name goes and a live one stays; dead letters and loss records go by age', () => {
    const root = seeded2();

    run(
      root,
      `INSERT INTO shipper_lock (transport, owner, pid, beat_ms) VALUES ('old', 'x', 1, 1), ('live', 'x', 1, ${NOW})`,
    );
    run(
      root,
      `INSERT INTO ship_dead (transport, seq, id, line, reason, ts) VALUES ('t', 1, 'i', '{}', 'bad_event', '2000-01-01T00:00:00.000Z')`,
    );
    run(
      root,
      "INSERT INTO ship_loss (crossed_ms, transport, from_seq, to_seq, count) VALUES (1, 't', 1, 1, 1)",
    );
    EventRetention.run({ root, limits: LIMITS, now: NOW });

    expect(
      query<{ transport: string }>(root, 'SELECT transport FROM shipper_lock').map(
        (row) => row.transport,
      ),
    ).toEqual(['live']);
    expect(query(root, 'SELECT 1 FROM ship_dead')).toHaveLength(0);
    expect(query(root, 'SELECT 1 FROM ship_loss')).toHaveLength(0);
  });
});
