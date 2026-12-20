import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RecordValue } from '../../common/record.ts';
import { FlowId } from '../../events/flow-id.ts';
import { EventLog, EventStore } from '../../events/index.ts';
import { StoreOrigin } from '../../events/store-origin.ts';
import { LocalConstants } from '../../local/constants.ts';
import { AllocatorGate } from '../../transports/allocator-gate.ts';
import { FlowAllocator } from '../../transports/allocator.ts';
import { ShipDeadReasons, ShipperConstants, ShipStatuses } from '../../transports/constants.ts';
import { ShipOutbox } from '../../transports/outbox.ts';
import { ParentSender } from '../../transports/parent-sender.ts';
import { ShipCommand } from '../../transports/ship-command.ts';
import { Shipper } from '../../transports/shipper.ts';
import {
  digestOf,
  KEY,
  next,
  project,
  read,
  resolve,
  server,
  TEMP,
} from '../helpers/allocate-fixtures.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import {
  child,
  clock,
  cursor,
  dbOf,
  sender,
  sent,
  write as writeEvents,
} from '../helpers/ship-fixtures.helper.ts';

afterAll(removeProjects);

const originFile = (root: string): string => {
  return join(root, '.agents/local/origin');
};

const metaOrigin = (root: string): string | undefined => {
  return read<{ value: string }>({ root, sql: "SELECT value FROM meta WHERE key = 'origin'" })[0]
    ?.value;
};

const originOf = (root: string): string => {
  using store = EventStore.open({ root });

  return StoreOrigin.of({ db: store.database() });
};

const remake = (root: string): void => {
  for (const name of ['vulz.db', 'vulz.db-wal', 'vulz.db-shm']) {
    rmSync(join(root, '.agents/local', name), { force: true });
  }
};

describe('the origin of a database', () => {
  test('is written to its own file, which a database made again takes', () => {
    const root = child({});
    const first = originOf(root);

    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(readFileSync(originFile(root), 'utf8')).toBe(`${first}\n`);

    remake(root);

    expect(originOf(root)).toBe(first);
    expect(metaOrigin(root)).toBe(first);
    expect(LocalConstants.KNOWN_FILES.has('origin')).toBe(true);
  });

  test('of the file wins over the database, and a file that holds no origin is written again', () => {
    const root = child({});
    const own = originOf(root);

    writeFileSync(originFile(root), '00112233445566aa\n');

    expect(originOf(root)).toBe('00112233445566aa');
    expect(metaOrigin(root)).toBe('00112233445566aa');
    expect(own).not.toBe('00112233445566aa');

    writeFileSync(originFile(root), 'not an origin');

    expect(originOf(root)).toBe('00112233445566aa');
    expect(readFileSync(originFile(root), 'utf8')).toBe('00112233445566aa\n');
  });

  test('is for its owner only, and a draft a killed write left goes with the next one', () => {
    const root = child({});
    const left = join(root, '.agents/local/origin.4242');

    writeEvents({ root, count: 1 });
    writeFileSync(left, 'half');
    originOf(root);

    expect(statSync(originFile(root)).mode & 0o777).toBe(0o600);
    expect(existsSync(left)).toBe(false);
  });

  test('that cannot be written is the one of the database, and nothing fails', () => {
    const root = child({});

    writeEvents({ root, count: 1 });
    mkdirSync(originFile(root));

    expect(originOf(root)).toBe(metaOrigin(root) ?? '');
  });

  test('is made by no read: a database nothing was sent from has no file', () => {
    const root = child({});

    writeEvents({ root, count: 1 });

    expect(existsSync(originFile(root))).toBe(false);
  });

  test('goes with both flow calls', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });

    const origin = readFileSync(originFile(root), 'utf8').trim();

    expect(
      fake.calls.map((call) => {
        return call.body['origin'];
      }),
    ).toEqual([origin, origin]);
  });
});

/** Moves the local flow 1 of `root` to 30, as a register that had it from another copy does. */
const move = async (root: string): Promise<void> => {
  const fake = server();

  FlowId.next({ root, key: KEY });
  fake.state.aliased = [{ from: 'VULZ-ACME-1', to: 'VULZ-ACME-30' }];
  await FlowAllocator.enroll({ root, key: KEY, fetcher: fake.fetcher });
};

const lines = (root: string): Record<string, unknown>[] => {
  using store = EventStore.open({ root });

  return ShipOutbox.rows({ db: store.database(), after: 0, events: 100, bytes: 1_000_000 }).map(
    (row) => {
      const parsed: unknown = JSON.parse(row.line);

      return RecordValue.isRecord(parsed) ? parsed : {};
    },
  );
};

const append = (root: string, event: Parameters<typeof EventLog.build>[0]): void => {
  using store = EventStore.open({ root });

  store.append({ project: KEY, events: [EventLog.build(event)] });
};

describe('a moved number on the way out', () => {
  test('is sent under its new id in flowId, queue and the ref of an alias line; the stored rows stay', async () => {
    const root = project();

    append(root, {
      type: 'flow',
      actor: 'a',
      source: 'cli',
      summary: 'old',
      flowId: 'VULZ-ACME-1',
    });
    append(root, {
      type: 'queue',
      actor: 'a',
      source: 'cli',
      summary: 'order',
      queue: ['VULZ-ACME-1', 'VULZ-ACME-30', 'VULZ-ACME-2'],
    });
    append(root, {
      type: 'flow-alias',
      actor: 'a',
      source: 'shipper',
      summary: 'temp',
      flowId: 'VULZ-ACME-TAAAAAAAA',
      ref: 'VULZ-ACME-1',
    });
    await move(root);

    const out = lines(root);

    const of = (summary: string) => {
      return out.find((line) => {
        return line['summary'] === summary;
      });
    };

    expect(of('old')?.['flowId']).toBe('VULZ-ACME-30');
    expect(of('order')?.['queue']).toEqual(['VULZ-ACME-30', 'VULZ-ACME-2']);
    expect(of('temp')).toMatchObject({ flowId: 'VULZ-ACME-TAAAAAAAA', ref: 'VULZ-ACME-30' });
    // The line that says the move keeps both ids.
    expect(of('VULZ-ACME-1 is VULZ-ACME-30')).toMatchObject({
      flowId: 'VULZ-ACME-1',
      ref: 'VULZ-ACME-30',
    });
    expect(
      read({ root, sql: 'SELECT flow_id AS id FROM event WHERE line LIKE \'%"old"%\'' }),
    ).toEqual([{ id: 'VULZ-ACME-1' }]);
  });

  test('a refused one is kept as it was sent', async () => {
    const root = child({});

    writeEvents({ root, count: 1 });

    {
      using store = EventStore.open({ root });

      store.flowAlias({ project: KEY, from: 'VULZ-ACME-1', to: 'VULZ-ACME-30' });
    }

    await Shipper.run({
      root,
      name: 'up',
      sender: sender(({ rows }) => {
        return {
          status: ShipStatuses.SENT,
          ackedSeq: rows.at(-1)?.seq ?? 0,
          dead: rows.map((row) => {
            return { row, reason: ShipDeadReasons.SCOPE };
          }),
        };
      }),
      clock: clock(),
    });

    expect(
      read<{ line: string }>({ root, sql: 'SELECT line FROM ship_dead ORDER BY seq' })[0]?.line,
    ).toContain('"flowId":"VULZ-ACME-30"');
  });

  test('a parent gets it under the new id too, with the line that says the move', async () => {
    const parent = child({});
    const root = child({ parent: dbOf(parent) });

    writeEvents({ root: parent, count: 0 });
    writeEvents({ root, count: 1 });

    {
      using store = EventStore.open({ root });

      store.flowAlias({ project: KEY, from: 'VULZ-ACME-1', to: 'VULZ-ACME-30' });
    }

    await Shipper.run({
      root,
      name: 'up',
      sender: new ParentSender({ root, path: dbOf(parent), origin: originOf(root) }),
      clock: clock(),
    });

    expect(
      read({
        root: parent,
        sql: "SELECT type, flow_id AS id FROM event WHERE type != 'needs-owner' ORDER BY seq",
      }),
    ).toEqual([
      { type: 'flow', id: 'VULZ-ACME-30' },
      { type: 'flow-alias', id: 'VULZ-ACME-1' },
    ]);
    expect(
      read({
        root: parent,
        sql: "SELECT json_extract(line, '$.ref') AS ref FROM event WHERE type = 'flow-alias'",
      }),
    ).toEqual([{ ref: 'VULZ-ACME-30' }]);
  });

  test('the bytes of a batch are those of the lines as sent', async () => {
    const root = project();

    for (const summary of ['one', 'two']) {
      append(root, { type: 'flow', actor: 'a', source: 'cli', summary, flowId: 'VULZ-ACME-1' });
    }

    await move(root);

    using store = EventStore.open({ root });

    const db = store.database();
    const [first, second] = ShipOutbox.rows({ db, after: 0, events: 2, bytes: 1_000_000 });
    const size = Buffer.byteLength(first?.line ?? '') + Buffer.byteLength(second?.line ?? '');

    expect(ShipOutbox.rows({ db, after: 0, events: 2, bytes: size })).toHaveLength(2);
    expect(ShipOutbox.rows({ db, after: 0, events: 2, bytes: size - 1 })).toHaveLength(1);
  });

  test('a temporary id keeps its own: only numbered pairs rename', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    fake.state.status = 503;

    const made = await next({ root, fake });

    append(root, { type: 'flow', actor: 'a', source: 'cli', summary: 'young', flowId: made.id });
    fake.state.status = 200;
    await resolve({ root, fake });

    expect(made.id).toMatch(TEMP);
    expect(
      lines(root).find((line) => {
        return line['summary'] === 'young';
      })?.['flowId'],
    ).toBe(made.id);
  });
});

describe('a database made again', () => {
  test('registers the same origin and gets the same pair, with no new number', async () => {
    const root = project();

    await move(root);

    const origin = readFileSync(originFile(root), 'utf8');
    const again = server();

    remake(root);
    again.state.aliased = [{ from: 'VULZ-ACME-1', to: 'VULZ-ACME-30' }];
    await FlowAllocator.enroll({ root, key: KEY, fetcher: again.fetcher });

    // The claim of 30 names the id it was moved from, so 30 is not sent.
    expect(
      again.calls.map((call) => {
        return call.body['numbers'];
      }),
    ).toEqual([[1]]);
    expect(`${String(again.calls[0]?.body['origin'])}\n`).toBe(origin);
    expect(read({ root, sql: 'SELECT alias, flow_id AS "to" FROM flow_alias' })).toEqual([
      { alias: 'VULZ-ACME-1', to: 'VULZ-ACME-30' },
    ]);
    expect(read({ root, sql: 'SELECT num FROM flow ORDER BY num' })).toEqual([
      { num: 1 },
      { num: 30 },
    ]);

    append(root, {
      type: 'flow',
      actor: 'a',
      source: 'cli',
      summary: 'later',
      flowId: 'VULZ-ACME-1',
    });

    expect(
      lines(root).find((line) => {
        return line['summary'] === 'later';
      })?.['flowId'],
    ).toBe('VULZ-ACME-30');
  });
});

describe('registering before rows are read', () => {
  test('enroll calls the server only while it may not hold every number', async () => {
    const root = project();
    const fake = server();

    const enroll = () => {
      return FlowAllocator.enroll({ root, key: KEY, fetcher: fake.fetcher });
    };

    FlowId.next({ root, key: KEY });
    await enroll();
    await enroll();

    expect(
      fake.calls.map((call) => {
        return call.path;
      }),
    ).toEqual(['/in/flow/register']);

    FlowId.next({ root, key: KEY });
    await enroll();

    expect(
      fake.calls.map((call) => {
        return call.body['numbers'];
      }),
    ).toEqual([[1], [2]]);
  });

  test('the shipper reads the rows it sends after the step that may rename them', async () => {
    const root = child({});
    const seen: string[] = [];
    const out = sender(({ rows }) => {
      seen.push(
        ...rows.map((row) => {
          return row.line;
        }),
      );

      return sent(rows);
    });
    let added = false;

    writeEvents({ root, count: 1 });

    await Shipper.run({
      root,
      name: 'up',
      sender: out,
      clock: clock(),
      beforeSend: async () => {
        if (!added) {
          added = true;
          writeEvents({ root, count: 1 });
        }
      },
    });

    expect(
      out.calls.map((rows) => {
        return rows.length;
      }),
    ).toEqual([2]);
  });

  test('a step before sending that throws does not stop the shipper', async () => {
    const root = child({});
    const out = sender(({ rows }) => {
      return sent(rows);
    });

    writeEvents({ root, count: 1 });

    await Shipper.run({
      root,
      name: 'up',
      sender: out,
      clock: clock(),
      beforeSend: () => {
        return Promise.reject(new Error('no server'));
      },
    });

    expect(out.calls).toHaveLength(1);
  });
});

describe('a shipper that waits for the register', () => {
  const run = async (opts: { isHeld: (at: number) => boolean }) => {
    const root = child({});
    const time = clock();
    const start = time.at();
    const sentAt: number[] = [];

    writeEvents({ root, count: 1 });

    await Shipper.run({
      root,
      name: 'up',
      sender: sender(({ rows }) => {
        sentAt.push(time.at() - start);

        return sent(rows);
      }),
      clock: time,
      isHeld: () => {
        return opts.isHeld(time.at() - start);
      },
    });

    return { root, sentAt };
  };

  test('sends as soon as it may', async () => {
    const { sentAt } = await run({
      isHeld: (at) => {
        return at < 60_000;
      },
    });

    expect(sentAt).toHaveLength(1);
    expect(sentAt[0]).toBeGreaterThanOrEqual(60_000);
    expect(sentAt[0]).toBeLessThan(60_000 + ShipperConstants.HEARTBEAT_MS + 1);
  });

  test('sends anyway after 15 minutes', async () => {
    const { root, sentAt } = await run({
      isHeld: () => {
        return true;
      },
    });

    expect(sentAt).toHaveLength(1);
    expect(sentAt[0]).toBeGreaterThanOrEqual(15 * 60 * 1000);
    expect(sentAt[0]).toBeLessThan(15 * 60 * 1000 + ShipperConstants.HEARTBEAT_MS + 1);
    expect(cursor(root)?.ackedSeq).toBe(1);
  });
});

const gated = (opts: { allocate: boolean }): string => {
  const transports = [
    {
      name: 'central',
      type: 'http',
      use: true,
      url: 'https://localhost/in/',
      allocate: { use: opts.allocate },
    },
    { name: 'stream', type: 'tcp', use: true, host: 'localhost', port: 4000 },
  ];
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: KEY }, board: { events: { transports } } })};\n`,
    },
  });

  mkdirSync(join(root, '.agents/local'), { recursive: true });
  writeFileSync(
    join(root, '.agents/local/vulcan.manifest.json'),
    JSON.stringify({
      project: { key: KEY },
      events: {
        log: true,
        transports: transports.map((one) => {
          return {
            name: one.name,
            type: one.type,
            use: true,
            destination: one.type === 'http' ? one.url : 'tcp:localhost:4000',
            host: 'localhost',
            digest: digestOf(one),
          };
        }),
      },
    }),
  );
  writeFileSync(
    join(root, '.agents/local/profile.json'),
    JSON.stringify({
      schemaVersion: 1,
      board: {
        events: {
          transports: {
            central: { type: 'http', use: true },
            stream: { type: 'tcp', use: true },
          },
        },
      },
    }),
  );

  return root;
};

/** What the command hands the shipper it starts for `name`; no shipper runs. */
const wiredBy = async (opts: { root: string; name: string }) => {
  const run = spyOn(Shipper, 'run').mockResolvedValue(0);

  try {
    await ShipCommand.run({ cwd: opts.root, args: [opts.name] });

    return run.mock.calls[0]?.[0];
  } finally {
    run.mockRestore();
  }
};

describe('what the ship command wires', () => {
  test('the shipper of the allocating entry registers before it sends, and does not wait', async () => {
    const root = project();
    const wired = await wiredBy({ root, name: 'central' });
    const enroll = spyOn(FlowAllocator, 'enroll').mockResolvedValue(undefined);

    try {
      await wired?.beforeSend?.();

      expect(enroll.mock.calls[0]?.[0]).toMatchObject({ root, key: KEY });
    } finally {
      enroll.mockRestore();
    }

    expect(wired?.isHeld).toBeUndefined();
    expect(wired?.afterSent).toBeDefined();
  });

  test('a tcp shipper beside it waits for the register', async () => {
    const root = gated({ allocate: true });
    const wired = await wiredBy({ root, name: 'stream' });

    using store = EventStore.open({ root });

    expect(wired?.isHeld?.({ store })).toBe(true);
    expect(wired?.beforeSend).toBeUndefined();
  });
});

describe('which shipper waits', () => {
  test('only a tcp or udp one of a project with an allocating entry', async () => {
    const root = gated({ allocate: true });

    const result = await AllocatorGate.of({ root, key: KEY, name: 'central' });
    expect(result).toBeUndefined();
    const result2 = await AllocatorGate.of({
      root: gated({ allocate: false }),
      key: KEY,
      name: 'stream',
    });
    expect(result2).toBeUndefined();
  });

  test('until the numbers are registered with that entry, and not while it is halted', async () => {
    const root = gated({ allocate: true });
    const isHeld = await AllocatorGate.of({ root, key: KEY, name: 'stream' });

    using store = EventStore.open({ root });

    expect(isHeld?.({ store })).toBe(true);

    store.metaWrite({ key: 'flows_registered_for', value: `https://localhost/other/ ${KEY}` });
    expect(isHeld?.({ store })).toBe(true);

    store.metaWrite({ key: 'flows_registered_for', value: `https://localhost/in/ ${KEY}` });
    expect(isHeld?.({ store })).toBe(false);

    store.metaWrite({ key: 'flows_registered_for', value: undefined });
    store
      .database()
      .prepare(
        "INSERT INTO ship_cursor (transport, destination, acked_seq, bound_ms, updated_ms, halted_fingerprint) VALUES ('central', 'x', 0, 0, 0, 'f')",
      )
      .run();
    expect(isHeld?.({ store })).toBe(false);
  });
});
