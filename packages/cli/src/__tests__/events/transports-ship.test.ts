import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventStore } from '../../events/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { ShipStatuses } from '../../transports/constants.ts';
import { ParentSender } from '../../transports/parent-sender.ts';
import { Shipper } from '../../transports/shipper.ts';
import { ShipCommand } from '../../transports/ship-command.ts';
import { ShipperSpawner } from '../../transports/spawner.ts';
import {
  all,
  child,
  clock,
  cursor,
  dbOf,
  KEY,
  locks,
  notes,
  originOf,
  sender,
  sent,
  write,
} from '../helpers/ship-fixtures.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

describe('the shipper', () => {
  test('ships every row past the cursor, moves the cursor, leaves when idle and gives its lock back', async () => {
    const root = child({});
    const fake = sender(({ rows }) => {
      return sent(rows);
    });

    write({ root, count: 3 });

    const exit = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(exit).toBe(0);
    expect(
      fake.calls.flat().map((row) => {
        return row.seq;
      }),
    ).toEqual([1, 2, 3]);
    expect(cursor(root)?.ackedSeq).toBe(3);
    expect(locks(root)).toBe(0);
  });

  test('a try that fails waits and keeps the error; the next one sends the same rows and clears it', async () => {
    const root = child({});
    const fake = sender(({ rows, call }) => {
      return call === 1 ? { status: ShipStatuses.RETRY, error: 'down' } : sent(rows);
    });

    write({ root, count: 2 });

    const exit = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(exit).toBe(0);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1]).toEqual(fake.calls[0]);
    expect(cursor(root)).toMatchObject({ ackedSeq: 2, tries: 0, lastError: null });
  });

  test('a refused batch is halved down to one event, and that event goes to ship_dead', async () => {
    const root = child({});
    const fake = sender(({ rows }) => {
      return rows.length > 1
        ? { status: ShipStatuses.SPLIT, error: 'too big', reason: 'too_big' }
        : rows[0]?.seq === 2
          ? { status: ShipStatuses.SPLIT, error: 'bad', reason: 'bad_event' }
          : sent(rows);
    });

    write({ root, count: 3 });

    const exit = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(exit).toBe(0);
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
    const fake = sender(({ rows }) => {
      return sent(rows);
    });

    db.run(
      "INSERT INTO shipper_lock (transport, owner, pid, beat_ms) VALUES ('up', 'other', 2000000000, " +
        Date.now() +
        ')',
    );
    const refusedExit = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(refusedExit).toBe(1);
    expect(fake.calls).toHaveLength(0);

    db.run('UPDATE shipper_lock SET beat_ms = ' + (Date.now() - 120_000));
    db.close();
    const takenExit = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(takenExit).toBe(0);
    expect(cursor(root)?.ackedSeq).toBe(1);
  });

  test('a halt stops it, says so once, blocks the spawner, and --resume clears it', async () => {
    const root = child({});

    write({ root, count: 1 });

    const halting = sender(() => {
      return { status: ShipStatuses.HALT, error: 'refused' };
    });

    const haltedExit = await Shipper.run({ root, name: 'up', sender: halting, clock: clock() });
    expect(haltedExit).toBe(1);
    expect(cursor(root)?.halted).not.toBeNull();
    expect(locks(root)).toBe(0);
    expect(
      notes(root).filter((text) => {
        return text.includes('--resume');
      }),
    ).toHaveLength(1);

    using store = EventStore.open({ root });

    expect(
      ShipperSpawner.due({
        root,
        db: store.database(),
        set: ActiveTransports.read({ root }),
        now: Date.now(),
      }),
    ).toEqual([]);
    store.close();

    const resumeExit = await ShipCommand.run({ cwd: root, args: ['up', '--resume'] });
    expect(resumeExit).toBe(0);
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

    const exit = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(exit).toBe(0);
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

    const due = () => {
      return ShipperSpawner.due({ root, db, set, now: Date.now() });
    };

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

    const run = () => {
      return Shipper.run({
        root,
        name: 'up',
        sender: new ParentSender({ root, path: dbOf(parent), origin }),
        clock: clock(),
      });
    };

    const firstExit = await run();
    expect(firstExit).toBe(0);
    expect(
      all<{ project: string }>({
        root: parent,
        sql: "SELECT project FROM event WHERE json_extract(line, '$.type') != 'needs-owner' ORDER BY seq",
      }).map((row) => {
        return row.project;
      }),
    ).toEqual(['PARENT', KEY, KEY, KEY]);
    expect(
      all<{ key: string; value: string }>({ root: parent, sql: 'SELECT key, value FROM meta' })
        .filter((row) => {
          return row.key === 'relay_floor' || row.key === `child:${origin}`;
        })
        .map((row) => {
          return row.key;
        }),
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

    const repeatExit = await run();
    expect(repeatExit).toBe(0);
    // The child's own `not woken` note is an event of its log, so it goes up too.
    expect(
      all({
        root: parent,
        sql: "SELECT seq FROM event WHERE json_extract(line, '$.type') != 'needs-owner'",
      }),
    ).toHaveLength(4);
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

    const exit = await ShipCommand.run({ cwd: parent, args: ['--wake'] });
    expect(exit).toBe(0);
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

    expect(outcome.status).toBe(ShipStatuses.RETRY);

    const times = clock();
    let tries = 0;

    await Shipper.run({
      root,
      name: 'up',
      sender: {
        send: async (opts) => {
          tries += 1;

          return tries > 2 ? sent(opts.rows) : fake.send(opts);
        },
      },
      clock: times,
    });
    expect(
      notes(root).filter((text) => {
        return text.includes('not there');
      }),
    ).toHaveLength(1);
    expect(cursor(root)?.halted).toBeNull();
  });
});

describe('vulcan event ship', () => {
  test('an unknown name exits 2 and lists the names; --forget refuses an active name and removes an inactive one', async () => {
    const root = child({ names: ['up'] });

    write({ root, count: 1 });

    const unknownExit = await ShipCommand.run({ cwd: root, args: ['nope'] });
    expect(unknownExit).toBe(2);
    const activeExit = await ShipCommand.run({ cwd: root, args: ['up', '--forget'] });
    expect(activeExit).toBe(2);

    writeFileSync(join(root, '.agents/local/profile.json'), JSON.stringify({}));

    const forgetExit = await ShipCommand.run({ cwd: root, args: ['up', '--forget'] });
    expect(forgetExit).toBe(0);
    expect(cursor(root)).toBeUndefined();
  });

  test('--backfill moves the cursor back before that time and never forward', async () => {
    const root = child({});

    write({ root, count: 3 });

    const db = new Database(dbOf(root));

    db.run("UPDATE ship_cursor SET acked_seq = 3 WHERE transport = 'up'");
    db.close();

    const movedExit = await ShipCommand.run({
      cwd: root,
      args: ['up', '--backfill', '2000-01-01T00:00:00Z'],
    });
    expect(movedExit).toBe(0);
    expect(cursor(root)?.ackedSeq).toBe(0);
    const badExit = await ShipCommand.run({ cwd: root, args: ['up', '--backfill', 'not a time'] });
    expect(badExit).toBe(2);
  });
});
