import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AliasStore } from '../../events/alias-store.ts';
import { FlowId } from '../../events/flow-id.ts';
import { EventLog, EventStore } from '../../events/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { FlowAllocator } from '../../transports/allocator.ts';
import { ShipStatuses } from '../../transports/constants.ts';
import { Shipper } from '../../transports/shipper.ts';
import {
  KEY,
  TEMP,
  faithful,
  next,
  notes,
  project,
  read,
  resolve,
  server,
} from '../helpers/allocate-fixtures.helper.ts';
import { removeProjects } from '../helpers/project.helper.ts';
import { clock } from '../helpers/ship-fixtures.helper.ts';

afterAll(removeProjects);

const HREF = 'https://localhost/in/';

const aliases = (root: string) => {
  return read<{ alias: string; to: string }>({
    root,
    sql: 'SELECT alias, flow_id AS "to" FROM flow_alias ORDER BY alias',
  });
};

const held = (root: string) => {
  return read<{ id: string }>({
    root,
    sql: 'SELECT id FROM flow WHERE registered_to IS NOT NULL ORDER BY num',
  }).map((row) => {
    return row.id;
  });
};

const registeredFor = (root: string) => {
  return read({ root, sql: "SELECT value FROM meta WHERE key LIKE 'flows%'" });
};

const mint = (root: string, count: number): void => {
  for (let made = 0; made < count; made += 1) {
    FlowId.next({ root, key: KEY });
  }
};

const ship = async (root: string, afterSent: () => Promise<void>): Promise<number> => {
  {
    using store = EventStore.open({ root });

    store.append({
      project: KEY,
      events: [EventLog.build({ type: 'commit', summary: 'x', actor: 'a', source: 'cli' })],
      transports: ActiveTransports.read({ root }),
    });
  }

  const code = await Shipper.run({
    root,
    name: 'central',
    sender: {
      send: async ({ rows }) => {
        return {
          status: ShipStatuses.SENT,
          ackedSeq: rows.at(-1)?.seq ?? 0,
          dead: [],
        };
      },
    },
    afterSent,
    clock: clock(),
  });

  return code;
};

describe('one register of a database at a time', () => {
  test('two flow adds at once do not move the flows of this copy', async () => {
    const root = project();
    const fake = faithful({ delayMs: 100 });

    mint(root, 2);
    await Promise.all([
      FlowAllocator.next({ root, key: KEY, fetcher: fake.fetcher }),
      FlowAllocator.next({ root, key: KEY, fetcher: fake.fetcher }),
    ]);

    expect(
      fake.calls.filter((call) => {
        return call.path.endsWith('/register');
      }),
    ).toHaveLength(1);
    expect(aliases(root)).toEqual([]);
    expect(notes(root)).toEqual([]);
  });

  test('nor do a flow add and the shipper at once', async () => {
    const root = project();
    const fake = faithful({ delayMs: 100 });

    mint(root, 1);

    {
      using store = EventStore.open({ root });

      store.flowTemp({ project: KEY });
    }

    await Promise.all([
      FlowAllocator.next({ root, key: KEY, fetcher: fake.fetcher }),
      FlowAllocator.resolve({ root, key: KEY, fetcher: fake.fetcher }),
    ]);

    expect(
      fake.calls.filter((call) => {
        return call.path.endsWith('/register');
      }),
    ).toHaveLength(1);
    expect(
      aliases(root).filter((row) => {
        return !row.alias.includes('-T');
      }),
    ).toEqual([]);
  });

  test('a lease that is held gives a local number; one past its time does not stop the next', async () => {
    const root = project();
    const fake = server();

    const lease = (until: number): void => {
      using store = EventStore.open({ root });

      store.metaWrite({ key: 'flows_registering', value: `1.abc ${until}` });
    };

    lease(Date.now() + 60_000);

    const waiting = await next({ root, fake });

    expect(waiting.note).toContain('another register');
    expect(fake.calls).toEqual([]);

    lease(Date.now() - 1);

    const given = await next({ root, fake });

    expect(given.id).toBe('VULZ-ACME-40');
    expect(registeredFor(root)).toEqual([{ value: `${HREF} ${KEY}` }]);
  });
});

describe('what counts as registered', () => {
  test('two copies end with no number in both: the server moves them above the request', async () => {
    const root = project();
    const fake = faithful({ counter: 3 });

    // The other copy registered first.
    await fake.fetcher(`${HREF}flow/register`, {
      body: JSON.stringify({ v: 1, project: KEY, numbers: [1, 2, 3] }),
    });
    mint(root, 5);

    const result = await FlowAllocator.next({ root, key: KEY, fetcher: fake.fetcher });

    expect(aliases(root)).toEqual([
      { alias: 'VULZ-ACME-1', to: 'VULZ-ACME-6' },
      { alias: 'VULZ-ACME-2', to: 'VULZ-ACME-7' },
      { alias: 'VULZ-ACME-3', to: 'VULZ-ACME-8' },
    ]);
    expect(result.id).toBe('VULZ-ACME-9');
  });

  test('a number whose new id is a flow here is not marked and is sent again', async () => {
    const root = project();
    const fake = server();

    mint(root, 2);
    fake.state.aliased = [{ from: 'VULZ-ACME-1', to: 'VULZ-ACME-2' }];

    const first = await next({ root, fake });

    expect(first.note).toContain('did not take every number');
    expect(held(root)).toEqual(['VULZ-ACME-2']);
    expect(registeredFor(root)).toEqual([]);

    fake.state.aliased = [];
    fake.calls.length = 0;
    await next({ root, fake });

    expect(fake.calls[0]?.body['numbers']).toEqual([1, 3]);
  });

  const body = (over: Record<string, unknown>) => {
    return {
      v: 1,
      status: 200,
      taken: [1],
      aliased: [],
      ...over,
    };
  };

  const pair = (from: string, to: string) => {
    return body({ taken: [], aliased: [{ from, to }] });
  };

  test.each([
    ['a page that is not JSON', '<html>ok</html>'],
    ['a record with no lists', JSON.stringify({ v: 1, status: 200 })],
    ['another version', JSON.stringify(body({ v: 2 }))],
    ['a number that was not sent', JSON.stringify(body({ taken: [1, 8] }))],
    ['a number as text', JSON.stringify(body({ taken: ['1'] }))],
    ['another project', JSON.stringify(pair('VULZ-OTHER-1', 'VULZ-OTHER-2'))],
    ['a leading zero', JSON.stringify(pair('VULZ-ACME-01', 'VULZ-ACME-60'))],
    ['a zero', JSON.stringify(pair('VULZ-ACME-1', 'VULZ-ACME-0'))],
  ])('%s is a failed call and marks nothing', async (_name, text) => {
    const root = project();

    mint(root, 1);

    const result = await FlowAllocator.next({
      root,
      key: KEY,
      fetcher: async () => {
        return new Response(text, { status: 200 });
      },
    });

    expect(result.id).toBe('VULZ-ACME-2');
    expect(held(root)).toEqual([]);
    expect(aliases(root)).toEqual([]);
    expect(registeredFor(root)).toEqual([]);
  });
});

describe('a number a flow can have', () => {
  test.each([
    'VULZ-ACME-0',
    'VULZ-ACME-007',
    'VULZ-ACME-1000000000',
    'VULZ-ACME-9007199254740990',
    'VULZ-OTHER-5',
  ])('%s from the server gives a temporary id', async (id) => {
    const root = project();
    const fake = server();

    fake.state.id = id;

    const result = await next({ root, fake });

    expect(result.id).toMatch(TEMP);
    expect(FlowId.next({ root, key: KEY })).toBe('VULZ-ACME-1');
  });

  test('a zero for a temporary id leaves the shipper running and its lock free', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    fake.state.status = 503;

    const temp = await next({ root, fake });

    fake.state.status = 200;
    fake.given.set(temp.id, 'VULZ-ACME-0');

    const result2 = await ship(root, () => {
      return FlowAllocator.resolve({ root, key: KEY, fetcher: fake.fetcher });
    });
    expect(result2).toBe(0);
    expect(read({ root, sql: 'SELECT * FROM shipper_lock' })).toEqual([]);
  });

  test('what follows a batch may throw: the shipper says so once and ends as usual', async () => {
    const root = project();
    const code = await ship(root, async () => {
      throw new TypeError('broken follow-up');
    });

    expect(code).toBe(0);
    expect(
      notes(root).filter((note) => {
        return note.includes('broken follow-up');
      }),
    ).toHaveLength(1);
    expect(read({ root, sql: 'SELECT * FROM shipper_lock' })).toEqual([]);
  });
});

describe('which numbers a server holds', () => {
  test('one a server gave is sent to another server, and to neither again once it took it', () => {
    const root = project();

    using store = EventStore.open({ root });

    const db = store.database();

    const sends = (url: string) => {
      return AliasStore.toRegister({ db, project: KEY, server: url, claimed: [] });
    };

    AliasStore.take({ db, project: KEY, id: 'VULZ-ACME-4', server: 'https://old/' });

    expect(sends('https://old/')).toEqual([]);
    expect(sends('https://new/')).toEqual([4]);

    AliasStore.registered({ db, project: KEY, server: 'https://new/', numbers: [4] });

    expect(sends('https://new/')).toEqual([]);
    expect(sends('https://old/')).toEqual([]);
  });

  test('a number an older release claims after the register is sent by the next call', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    writeFileSync(join(root, '.agents/local/events/.flow-ids', `${KEY}-7`), '');
    fake.calls.length = 0;
    await next({ root, fake });

    expect(fake.calls[0]?.body['numbers']).toEqual([7]);
  });

  test('registered, but the token cannot be read: a temporary id and the reason', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    rmSync(join(root, '.agents/local/secrets/central.token'));

    const result = await next({ root, fake });

    expect(result.id).toMatch(TEMP);
    expect(result.note).toContain('cannot be read');
  });

  test('a claim a killed alias left behind is not sent, and the temporary id still gets that number', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    fake.state.status = 503;

    const temp = await next({ root, fake });

    // The run that was killed: the server gave 12 and the claim was written, the transaction was not.
    writeFileSync(join(root, '.agents/local/events/.flow-ids', `${KEY}-12`), temp.id);
    fake.state.status = 200;
    fake.given.set(temp.id, 'VULZ-ACME-12');
    fake.calls.length = 0;
    await resolve({ root, fake });

    expect(
      fake.calls.map((call) => {
        return call.path;
      }),
    ).toEqual(['/in/flow']);
    expect(aliases(root)).toEqual([{ alias: temp.id, to: 'VULZ-ACME-12' }]);
    expect(notes(root)).toEqual([]);
  });
});

describe('what register sends', () => {
  const registered = (fake: ReturnType<typeof server>): unknown[] => {
    return fake.calls
      .filter((call) => {
        return call.path.endsWith('/register');
      })
      .map((call) => {
        return call.body['numbers'];
      });
  };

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
      AliasStore.toRegister({
        db: store.database(),
        project: KEY,
        server: 'https://other/in',
        claimed: FlowId.claimed({ root, key: KEY }),
      }),
      // 9 was aliased with no url, so no server is known to hold it.
    ).toEqual([2, 9]);
  });
});

describe('after the delta review', () => {
  test('a follow-up that works again makes the next failure news again', async () => {
    const root = project();

    const broken = async (): Promise<void> => {
      throw new TypeError('broken follow-up');
    };

    const said = () => {
      return notes(root).filter((note) => {
        return note.includes('broken follow-up');
      });
    };

    await ship(root, broken);
    await ship(root, broken);
    expect(said()).toHaveLength(1);

    await ship(root, async () => {});
    await ship(root, broken);
    expect(said()).toHaveLength(2);
  });

  test('a register that lost its lease while it waited marks nothing', async () => {
    const root = project();
    const fake = server();

    mint(root, 1);

    const result = await FlowAllocator.next({
      root,
      key: KEY,
      fetcher: async (url, init) => {
        {
          using store = EventStore.open({ root });

          store.metaWrite({ key: 'flows_registering', value: `2.other ${Date.now() + 60_000}` });
        }

        return fake.fetcher(url, init);
      },
    });

    expect(result.note).toContain('took over');
    expect(held(root)).toEqual([]);
    expect(
      registeredFor(root).map((row) => {
        return JSON.stringify(row);
      }),
    ).not.toContain(HREF);
  });

  test('a link that leads nowhere among the claims is skipped', async () => {
    const root = project();
    const fake = server();

    await next({ root, fake });
    symlinkSync(join(root, 'nowhere'), join(root, '.agents/local/events/.flow-ids', `${KEY}-9`));

    const result = await next({ root, fake });

    expect(result.id).toBe('VULZ-ACME-41');
  });
});
