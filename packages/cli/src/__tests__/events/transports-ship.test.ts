import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog, EventStore } from '../../events/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { ShipOutcomeKinds } from '../../transports/constants.ts';
import { ParentSender } from '../../transports/parent-sender.ts';
import { Shipper } from '../../transports/shipper.ts';
import type { IShipperClock } from '../../transports/shipper.ts';
import { ShipCommand } from '../../transports/ship-command.ts';
import { ShipperSpawner } from '../../transports/spawner.ts';
import type { IShipRow, IShipSender, TShipOutcome } from '../../transports/types.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const KEY = 'ACME';

/** A project that ships to a parent: the tracked entry in the manifest, this machine's path in the profile. */
const child = (opts: { parent?: string; names?: string[] }): string => {
  const root = createProject({ files: {} });
  const names = opts.names ?? ['up'];

  mkdirSync(join(root, '.agents/local'), { recursive: true });
  writeFileSync(
    join(root, '.agents/local/vulcan.manifest.json'),
    JSON.stringify({
      project: { key: KEY },
      events: {
        log: true,
        transports: names.map((name) => ({ name, type: 'parent', use: true, destination: '' })),
      },
    }),
  );
  writeFileSync(
    join(root, '.agents/local/profile.json'),
    JSON.stringify({
      board: {
        events: {
          transports: Object.fromEntries(
            names.map((name) => [
              name,
              {
                type: 'parent',
                use: true,
                path: opts.parent ?? `/nowhere/${name}/.agents/local/vulz.db`,
              },
            ]),
          ),
        },
      },
    }),
  );

  return root;
};

const dbOf = (root: string): string => join(root, '.agents/local/vulz.db');

const write = (opts: { root: string; count: number; project?: string }): void => {
  using store = EventStore.open({ root: opts.root });

  store.append({
    project: opts.project ?? KEY,
    events: Array.from({ length: opts.count }, (_, index) =>
      EventLog.build({
        type: 'flow',
        actor: 'a',
        source: 'cli',
        summary: `event ${index}`,
        flowId: `VULZ-${opts.project ?? KEY}-1`,
        steps: [{ text: 'one', done: false }],
        order: null,
      }),
    ),
    transports: ActiveTransports.read({ root: opts.root }),
  });
};

const all = <T>(opts: { root: string; sql: string }): T[] => {
  const db = new Database(dbOf(opts.root));

  try {
    return db.query<T, []>(opts.sql).all();
  } finally {
    db.close();
  }
};

const clock = (): IShipperClock & { at: () => number } => {
  let time = Date.now();

  return {
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
    at: () => time,
  };
};

const originOf = (root: string): string =>
  all<{ value: string }>({ root, sql: "SELECT value FROM meta WHERE key = 'origin'" })[0]?.value ??
  '';

const sender = (
  answer: (opts: { rows: IShipRow[]; call: number }) => TShipOutcome,
): IShipSender & { calls: IShipRow[][] } => {
  const calls: IShipRow[][] = [];

  return {
    calls,
    send: async (opts) => {
      calls.push(opts.rows);

      return answer({ rows: opts.rows, call: calls.length });
    },
  };
};

const sent = (rows: IShipRow[]): TShipOutcome => ({
  kind: ShipOutcomeKinds.SENT,
  ackedSeq: rows.at(-1)?.seq ?? 0,
  dead: [],
});

const cursor = (root: string) =>
  all<{ ackedSeq: number; tries: number; lastError: string | null; halted: string | null }>({
    root,
    sql: "SELECT acked_seq AS ackedSeq, tries, last_error AS lastError, halted_fingerprint AS halted FROM ship_cursor WHERE transport = 'up'",
  })[0];

const locks = (root: string): number =>
  all<{ n: number }>({ root, sql: 'SELECT count(*) AS n FROM shipper_lock' })[0]?.n ?? 0;

const notes = (root: string): string[] =>
  EventStore.readAll({ root })
    .events.filter((event) => event.type === 'needs-owner')
    .map((event) => event.summary);

describe('the shipper', () => {
  test('ships every row past the cursor, moves the cursor, leaves when idle and gives its lock back', async () => {
    const root = child({});
    const fake = sender(({ rows }) => sent(rows));

    write({ root, count: 3 });

    const result = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(result).toBe(0);
    expect(fake.calls.flat().map((row) => row.seq)).toEqual([1, 2, 3]);
    expect(cursor(root)?.ackedSeq).toBe(3);
    expect(locks(root)).toBe(0);
  });

  test('a try that fails waits and keeps the error; the next one sends the same rows and clears it', async () => {
    const root = child({});
    const fake = sender(({ rows, call }) =>
      call === 1 ? { kind: ShipOutcomeKinds.RETRY, error: 'down' } : sent(rows),
    );

    write({ root, count: 2 });

    const result2 = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(result2).toBe(0);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]).toEqual(fake.calls[0]);
    expect(cursor(root)).toMatchObject({ ackedSeq: 2, tries: 0, lastError: null });
  });

  test('a refused batch is halved down to one event, and that event goes to ship_dead', async () => {
    const root = child({});
    const fake = sender(({ rows }) =>
      rows.length > 1
        ? { kind: ShipOutcomeKinds.SPLIT, error: 'too big', reason: 'too_big' }
        : rows[0]?.seq === 2
          ? { kind: ShipOutcomeKinds.SPLIT, error: 'bad', reason: 'bad_event' }
          : sent(rows),
    );

    write({ root, count: 3 });

    const result3 = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(result3).toBe(0);
    expect(cursor(root)?.ackedSeq).toBe(3);
    expect(
      all<{ seq: number; reason: string }>({
        root,
        sql: 'SELECT seq, reason FROM ship_dead',
      }),
    ).toEqual([{ seq: 2, reason: 'bad_event' }]);
  });

  test('a live lock keeps a second shipper out; a stale one is taken over', async () => {
    const root = child({});

    write({ root, count: 1 });

    const db = new Database(dbOf(root));
    const fake = sender(({ rows }) => sent(rows));

    db.run(
      "INSERT INTO shipper_lock (transport, owner, pid, beat_ms) VALUES ('up', 'other', 1, " +
        Date.now() +
        ')',
    );
    const result4 = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(result4).toBe(1);
    expect(fake.calls).toHaveLength(0);

    db.run('UPDATE shipper_lock SET beat_ms = ' + (Date.now() - 60_000));
    db.close();
    const result5 = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(result5).toBe(0);
    expect(cursor(root)?.ackedSeq).toBe(1);
  });

  test('a halt stops it, says so once, blocks the spawner, and --resume clears it', async () => {
    const root = child({});

    write({ root, count: 1 });

    const halting = sender(() => ({ kind: ShipOutcomeKinds.HALT, error: 'refused' }));

    const result6 = await Shipper.run({ root, name: 'up', sender: halting, clock: clock() });
    expect(result6).toBe(1);
    expect(cursor(root)?.halted).not.toBeNull();
    expect(locks(root)).toBe(0);
    expect(notes(root).filter((text) => text.includes('--resume'))).toHaveLength(1);

    using store = EventStore.open({ root });

    expect(
      ShipperSpawner.due({
        db: store.database(),
        set: ActiveTransports.read({ root }),
        now: Date.now(),
      }),
    ).toEqual([]);
    store.close();

    const result7 = await ShipCommand.run({ cwd: root, args: ['up', '--resume'] });
    expect(result7).toBe(0);
    expect(cursor(root)?.halted).toBeNull();
  });

  test('it leaves when its destination changes under it', async () => {
    const root = child({});

    write({ root, count: 1 });

    const profile = join(root, '.agents/local/profile.json');
    const fake = sender(({ rows }) => {
      writeFileSync(
        profile,
        JSON.stringify({
          board: {
            events: {
              transports: {
                up: { type: 'parent', use: true, path: '/else/.agents/local/vulz.db' },
              },
            },
          },
        }),
      );

      return sent(rows);
    });

    const result8 = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(result8).toBe(0);
    expect(locks(root)).toBe(0);
  });
});

describe('the spawner', () => {
  test('one due name is spawned alone, two or more are woken together, a live lock or a wait counts out', () => {
    const root = child({ names: ['a', 'b', 'c'] });

    write({ root, count: 2 });
    using store = EventStore.open({ root });

    const db = store.database();
    const set = ActiveTransports.read({ root });
    const due = () => ShipperSpawner.due({ db, set, now: Date.now() });

    expect(due()).toEqual(['a', 'b', 'c']);

    db.run(
      "INSERT INTO shipper_lock (transport, owner, pid, beat_ms) VALUES ('a', 'x', 1, " +
        Date.now() +
        ')',
    );
    db.run(
      'UPDATE ship_cursor SET next_try_ms = ' + (Date.now() + 60_000) + " WHERE transport = 'b'",
    );
    expect(due()).toEqual(['c']);

    db.run("UPDATE ship_cursor SET acked_seq = (SELECT max(seq) FROM event) WHERE transport = 'c'");
    expect(due()).toEqual([]);
  });
});

describe('a parent', () => {
  const parentOf = (): string => {
    const root = createProject({ files: {} });

    write({ root, count: 1, project: 'PARENT' });

    return root;
  };

  test('takes the rows with the child project, marks the child, lowers the relay floor, and ignores a repeat', async () => {
    const parent = parentOf();
    const root = child({ parent: dbOf(parent) });

    write({ root, count: 3 });

    const origin = originOf(root);
    const run = () =>
      Shipper.run({
        root,
        name: 'up',
        sender: new ParentSender({ root, path: dbOf(parent), origin }),
        clock: clock(),
      });

    const result = await run();
    expect(result).toBe(0);
    expect(
      all<{ project: string }>({ root: parent, sql: 'SELECT project FROM event ORDER BY seq' }).map(
        (row) => row.project,
      ),
    ).toEqual(['PARENT', KEY, KEY, KEY]);
    expect(
      all<{ key: string; value: string }>({ root: parent, sql: 'SELECT key, value FROM meta' })
        .filter((row) => row.key === 'relay_floor' || row.key === `child:${origin}`)
        .map((row) => row.key),
    ).toEqual(expect.arrayContaining(['relay_floor', `child:${origin}`]));
    expect(
      all<{ value: string }>({
        root: parent,
        sql: "SELECT value FROM meta WHERE key = 'relay_floor'",
      })[0]?.value,
    ).toBe('1');

    const db = new Database(dbOf(root));

    db.run("UPDATE ship_cursor SET acked_seq = 0 WHERE transport = 'up'");
    db.close();

    const result2 = await run();
    expect(result2).toBe(0);
    expect(all({ root: parent, sql: 'SELECT seq FROM event' })).toHaveLength(4);
  });

  test('a cold parent: its wake makes the cursors of its active names from the floor and deletes the floor', async () => {
    const parent = parentOf();
    const root = child({ parent: dbOf(parent) });

    write({ root, count: 2 });
    await Shipper.run({
      root,
      name: 'up',
      sender: new ParentSender({ root, path: dbOf(parent), origin: originOf(root) }),
      clock: clock(),
    });

    mkdirSync(join(parent, '.agents/local'), { recursive: true });
    writeFileSync(
      join(parent, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({
        project: { key: 'PARENT' },
        events: {
          log: true,
          transports: [{ name: 'cold', type: 'http', use: true, destination: 'https://x/' }],
        },
      }),
    );
    writeFileSync(
      join(parent, '.agents/local/profile.json'),
      JSON.stringify({ board: { events: { transports: { cold: { type: 'http', use: true } } } } }),
    );

    const result3 = await ShipCommand.run({ cwd: parent, args: ['--wake'] });
    expect(result3).toBe(0);
    expect(
      all<{ transport: string; ackedSeq: number }>({
        root: parent,
        sql: 'SELECT transport, acked_seq AS ackedSeq FROM ship_cursor',
      }),
    ).toEqual([{ transport: 'cold', ackedSeq: 1 }]);
    expect(all({ root: parent, sql: "SELECT 1 FROM meta WHERE key = 'relay_floor'" })).toHaveLength(
      0,
    );
  });

  test('a missing parent is a wait with one note, not a halt', async () => {
    const root = child({ parent: '/nowhere/.agents/local/vulz.db' });

    write({ root, count: 1 });

    const fake = new ParentSender({ root, path: '/nowhere/.agents/local/vulz.db', origin: 'o' });
    const outcome = await fake.send({ rows: [{ seq: 1, line: '{}' }] });

    expect(outcome.kind).toBe(ShipOutcomeKinds.RETRY);

    const times = clock();
    let tries = 0;

    await Promise.race([
      Shipper.run({
        root,
        name: 'up',
        sender: {
          send: async (opts) => {
            tries += 1;

            return tries > 2 ? sent(opts.rows) : fake.send(opts);
          },
        },
        clock: times,
      }),
    ]);
    expect(notes(root).filter((text) => text.includes('not there'))).toHaveLength(1);
    expect(cursor(root)?.halted).toBeNull();
  });
});

describe('vulcan event ship', () => {
  test('an unknown name exits 2 and lists the names; --forget refuses an active name and removes an inactive one', async () => {
    const root = child({ names: ['up'] });

    write({ root, count: 1 });

    const result = await ShipCommand.run({ cwd: root, args: ['nope'] });
    expect(result).toBe(2);
    const result2 = await ShipCommand.run({ cwd: root, args: ['up', '--forget'] });
    expect(result2).toBe(2);

    writeFileSync(join(root, '.agents/local/profile.json'), JSON.stringify({}));

    const result3 = await ShipCommand.run({ cwd: root, args: ['up', '--forget'] });
    expect(result3).toBe(0);
    expect(cursor(root)).toBeUndefined();
  });

  test('--backfill moves the cursor back before that time and never forward', async () => {
    const root = child({});

    write({ root, count: 3 });

    const db = new Database(dbOf(root));

    db.run("UPDATE ship_cursor SET acked_seq = 3 WHERE transport = 'up'");
    db.close();

    const result4 = await ShipCommand.run({
      cwd: root,
      args: ['up', '--backfill', '2000-01-01T00:00:00Z'],
    });
    expect(result4).toBe(0);
    expect(cursor(root)?.ackedSeq).toBe(0);
    const result5 = await ShipCommand.run({ cwd: root, args: ['up', '--backfill', 'not a time'] });
    expect(result5).toBe(2);
  });
});
