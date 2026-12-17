import { Database } from 'bun:sqlite';
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { EventStoreConstants } from '../../events/common/index.ts';
import { EventStore } from '../../events/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { ShipStatuses } from '../../transports/constants.ts';
import { ShipperLock } from '../../transports/lock.ts';
import { ShipOutbox } from '../../transports/outbox.ts';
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
  locks,
  notes,
  originOf,
  sender,
  sent,
  write,
} from '../helpers/ship-fixtures.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const parentOf = (): string => {
  const root = createProject({ files: {} });

  write({ root, count: 1, project: 'PARENT' });

  return root;
};

/** Runs a statement on the database of a project. */
const sql = (opts: { root: string; text: string }): void => {
  const db = new Database(dbOf(opts.root));

  db.run(opts.text);
  db.close();
};

/** A `node_modules/.bin/vulcan` that records how it was started, so a spawn can be seen. */
const stubbed = (opts: { root: string }): string => {
  mkdirSync(join(opts.root, 'node_modules/.bin'), { recursive: true });
  writeFileSync(
    join(opts.root, 'node_modules/.bin/vulcan'),
    "require('node:fs').appendFileSync(process.cwd() + '/spawned.log', JSON.stringify({ argv: process.argv.slice(2), env: Object.keys(process.env) }) + '\\n');\n",
  );

  return join(opts.root, 'spawned.log');
};

const spawned = async (opts: {
  log: string;
  count: number;
}): Promise<{ argv: string[]; env: string[] }[]> => {
  for (let wait = 0; wait < 100; wait += 1) {
    const lines = existsSync(opts.log)
      ? readFileSync(opts.log, 'utf8')
          .split('\n')
          .filter((line) => {
            return line !== '';
          })
      : [];

    if (lines.length >= opts.count) {
      await Bun.sleep(300);

      return readFileSync(opts.log, 'utf8')
        .split('\n')
        .filter((line) => {
          return line !== '';
        })
        .map((line) => {
          return JSON.parse(line);
        });
    }

    await Bun.sleep(50);
  }

  return [];
};

describe('the spawner starts one process per hook process', () => {
  beforeEach(() => {
    ShipperSpawner.resetForTest();
  });

  test('two commits in one process spawn once; one due name is its own shipper, two or more are one --wake', async () => {
    const one = child({ names: ['a'] });
    const oneLog = stubbed({ root: one });

    write({ root: one, count: 2 });

    {
      using store = EventStore.open({ root: one });
      const set = ActiveTransports.read({ root: one });

      ShipperSpawner.after({ root: one, db: store.database(), set });
      ShipperSpawner.after({ root: one, db: store.database(), set });
    }

    const single = await spawned({ log: oneLog, count: 1 });
    expect(
      single.map((line) => {
        return line.argv;
      }),
    ).toEqual([['event', 'ship', 'a']]);

    ShipperSpawner.resetForTest();

    const two = child({ names: ['a', 'b'] });
    const twoLog = stubbed({ root: two });

    write({ root: two, count: 2 });

    {
      using store = EventStore.open({ root: two });

      ShipperSpawner.after({
        root: two,
        db: store.database(),
        set: ActiveTransports.read({ root: two }),
      });
    }

    const woken = await spawned({ log: twoLog, count: 1 });
    expect(
      woken.map((line) => {
        return line.argv;
      }),
    ).toEqual([['event', 'ship', '--wake']]);
  });

  test("another project's binary is started only when its manifest is there and its binary is a file inside it, with PATH and HOME only", async () => {
    process.env['SHIP_TEST_SECRET'] = 'token';

    const bare = createProject({ files: {} });
    const bareLog = stubbed({ root: bare });

    expect(ShipperSpawner.start({ root: bare, args: ['--wake'], isForeign: true })).toBe(false);

    const other = createProject({ files: {} });
    const outside = createProject({ files: {} });

    stubbed({ root: outside });
    mkdirSync(join(other, '.agents/local'), { recursive: true });
    writeFileSync(join(other, '.agents/local/vulcan.manifest.json'), '{}');
    mkdirSync(join(other, 'node_modules/.bin'), { recursive: true });
    symlinkSync(join(outside, 'node_modules/.bin/vulcan'), join(other, 'node_modules/.bin/vulcan'));
    expect(ShipperSpawner.start({ root: other, args: ['--wake'], isForeign: true })).toBe(false);

    const real = createProject({ files: {} });
    const realLog = stubbed({ root: real });

    mkdirSync(join(real, '.agents/local'), { recursive: true });
    writeFileSync(join(real, '.agents/local/vulcan.manifest.json'), '{}');
    expect(ShipperSpawner.start({ root: real, args: ['--wake'], isForeign: true })).toBe(true);

    const [line] = await spawned({ log: realLog, count: 1 });

    delete process.env['SHIP_TEST_SECRET'];
    expect(line?.env).toContain('PATH');
    expect(line?.env).not.toContain('SHIP_TEST_SECRET');
    expect(existsSync(bareLog)).toBe(false);
  });
});

describe('the lock', () => {
  test('a holder that stopped beating but is still alive is never taken over; a dead one, or one from before the last boot, is', () => {
    const root = child({});

    write({ root, count: 1 });
    using store = EventStore.open({ root });

    const db = store.database();

    const hold = (age: number, pid: number): void => {
      db.run('DELETE FROM shipper_lock');
      db.run(
        `INSERT INTO shipper_lock (transport, owner, pid, beat_ms) VALUES ('up', 'old', ${pid}, ${Date.now() - age})`,
      );
    };

    hold(20_000, process.ppid);
    expect(ShipperLock.take({ db, name: 'up', owner: 'new', now: Date.now() })).toBe(false);
    hold(20_000, process.pid);
    expect(ShipperLock.take({ db, name: 'up', owner: 'new', now: Date.now() })).toBe(true);
    hold(20_000, 2_000_000_000);
    expect(ShipperLock.take({ db, name: 'up', owner: 'new', now: Date.now() })).toBe(true);
    // As old as this boot allows: a fixed age passes for older than the boot on a host that just started (a CI runner).
    hold(uptime() * 1000 - 5_000, process.ppid);
    expect(ShipperLock.take({ db, name: 'up', owner: 'new', now: Date.now() })).toBe(false);
    hold(uptime() * 1000 + 60_000, process.ppid);
    expect(ShipperLock.take({ db, name: 'up', owner: 'new', now: Date.now() })).toBe(true);

    hold(20_000, process.ppid);
    expect(
      ShipperSpawner.due({ root, db, set: ActiveTransports.read({ root }), now: Date.now() }),
    ).toEqual([]);
  });

  test('the idle exit is refused while a row is past the cursor', () => {
    const root = child({});

    write({ root, count: 2 });
    using store = EventStore.open({ root });

    const db = store.database();

    ShipperLock.take({ db, name: 'up', owner: 'me', now: Date.now() });
    expect(ShipperLock.release({ db, name: 'up', owner: 'me' })).toBe(false);
    db.run(
      "UPDATE ship_cursor SET acked_seq = (SELECT max(seq) FROM event) WHERE transport = 'up'",
    );
    expect(ShipperLock.release({ db, name: 'up', owner: 'me' })).toBe(true);
  });
});

describe('a shipper that is no longer the owner', () => {
  test('it writes nothing: no cursor move, no dead letter, no notice, and it exits 1', async () => {
    const root = child({});

    write({ root, count: 2 });

    const fake = sender(({ rows }) => {
      sql({ root, text: "UPDATE shipper_lock SET owner = 'thief'" });

      return rows.length > 0 && rows[0]?.seq === 1
        ? { status: ShipStatuses.RETRY, error: 'down', notice: 'a note' }
        : sent(rows);
    });

    const retriedExit = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(retriedExit).toBe(1);
    expect(cursor(root)).toMatchObject({ ackedSeq: 0, tries: 0 });
    expect(notes(root)).toEqual([]);

    sql({ root, text: 'DELETE FROM shipper_lock' });

    const advancing = sender(({ rows }) => {
      sql({ root, text: "UPDATE shipper_lock SET owner = 'thief'" });

      return sent(rows);
    });

    const advancedExit = await Shipper.run({ root, name: 'up', sender: advancing, clock: clock() });
    expect(advancedExit).toBe(1);
    expect(cursor(root)?.ackedSeq).toBe(0);
  });

  test('when the cursor is rebound under it, it leaves and gives its lock back', async () => {
    const root = child({});

    write({ root, count: 1 });

    const fake = sender(({ rows }) => {
      sql({ root, text: "UPDATE ship_cursor SET destination = '/elsewhere/vulz.db'" });

      return sent(rows);
    });

    const exit = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(exit).toBe(0);
    expect(locks(root)).toBe(0);
    expect(cursor(root)?.ackedSeq).toBe(0);
  });

  test('a line that does not parse is a dead letter without an id, not a throw out of the fence', () => {
    const root = child({});

    write({ root, count: 1 });
    using store = EventStore.open({ root });

    const db = store.database();
    const destination =
      db
        .query<{ destination: string }, []>(
          "SELECT destination FROM ship_cursor WHERE transport = 'up'",
        )
        .get()?.destination ?? '';

    ShipperLock.take({ db, name: 'up', owner: 'me', now: Date.now() });
    expect(
      ShipOutbox.advance({
        db,
        name: 'up',
        owner: 'me',
        destination,
        seq: 1,
        now: Date.now(),
        dead: [{ row: { seq: 1, line: '{ not json' }, reason: 'bad_event' }],
      }),
    ).toBe('done');
    expect(all({ root, sql: "SELECT id FROM ship_dead WHERE id = ''" })).toHaveLength(1);
  });
});

describe('a running shipper and the owner commands', () => {
  test('a backfill asked while it runs is applied before its next batch, once', async () => {
    const root = child({});

    write({ root, count: 3 });

    const fake = sender(({ rows, call }) => {
      if (call === 1) {
        sql({
          root,
          text: `INSERT INTO meta (key, value) VALUES ('backfill_request:up', '${Date.parse('2000-01-01')}')`,
        });
      }

      return sent(rows);
    });

    const exit = await Shipper.run({ root, name: 'up', sender: fake, clock: clock() });
    expect(exit).toBe(0);
    expect(fake.calls.length).toBeGreaterThanOrEqual(2);
    expect(
      fake.calls[1]?.map((row) => {
        return row.seq;
      }),
    ).toEqual(
      fake.calls[0]?.map((row) => {
        return row.seq;
      }),
    );
    expect(all({ root, sql: "SELECT 1 FROM meta WHERE key = 'backfill_request:up'" })).toEqual([]);
  });

  test('--backfill with a time in the future, or one that is not ISO 8601, moves nothing', async () => {
    const root = child({});

    write({ root, count: 3 });
    sql({ root, text: "UPDATE ship_cursor SET acked_seq = 2 WHERE transport = 'up'" });

    const futureExit = await ShipCommand.run({
      cwd: root,
      args: ['up', '--backfill', '2999-01-01'],
    });
    expect(futureExit).toBe(0);
    expect(cursor(root)?.ackedSeq).toBe(2);
    const digitExit = await ShipCommand.run({ cwd: root, args: ['up', '--backfill', '1'] });
    expect(digitExit).toBe(2);
    const wordExit = await ShipCommand.run({ cwd: root, args: ['up', '--backfill', 'yesterday'] });
    expect(wordExit).toBe(2);
    expect(cursor(root)?.ackedSeq).toBe(2);
  });

  test('an unknown name in a project with no database leaves no database', async () => {
    const root = createProject({ files: {} });

    const exit = await ShipCommand.run({ cwd: root, args: ['nope'] });
    expect(exit).toBe(2);
    expect(existsSync(dbOf(root))).toBe(false);
  });
});

describe('what the parent sender refuses', () => {
  const line = JSON.stringify({
    id: 'event-0001',
    ts: '2026-01-01T00:00:00.000Z',
    project: 'ACME',
    type: 'note',
    actor: 'a',
    source: 'cli',
    summary: 's',
  });

  const send = (opts: { root: string; parent: string }) => {
    return new ParentSender({ root: opts.root, path: dbOf(opts.parent), origin: 'o' }).send({
      rows: [{ seq: 1, line }],
    });
  };

  const version = (opts: { parent: string; value: number }): void => {
    sql({ root: opts.parent, text: `PRAGMA user_version = ${opts.value}` });
  };

  const { MAJOR, MAJOR_STEP, MIGRATIONS } = EventStoreConstants;

  test('an older minor or another major is a wait with a note, never a halt', async () => {
    const root = child({});
    const older = parentOf();

    version({ parent: older, value: MAJOR * MAJOR_STEP + MIGRATIONS.length - 1 });

    const first = await send({ root, parent: older });

    expect(first).toMatchObject({ status: ShipStatuses.RETRY });
    expect(first.status === ShipStatuses.RETRY && first.notice).toContain('another version');

    const major = parentOf();

    version({ parent: major, value: (MAJOR + 1) * MAJOR_STEP + MIGRATIONS.length });
    const otherMajor = await send({ root, parent: major });
    expect(otherMajor.status).toBe(ShipStatuses.RETRY);

    const newer = parentOf();

    version({ parent: newer, value: MAJOR * MAJOR_STEP + MIGRATIONS.length + 1 });
    const newerMinor = await send({ root, parent: newer });
    expect(newerMinor.status).toBe(ShipStatuses.SENT);
  });

  test("this project's own database, a path that is not named vulz.db, a directory and a parent with a trigger or a view", async () => {
    const root = child({});

    write({ root, count: 1 });

    const ownSender = new ParentSender({ root, path: dbOf(root), origin: 'o' });
    const own = await ownSender.send({ rows: [{ seq: 1, line }] });

    expect(own).toMatchObject({
      status: ShipStatuses.RETRY,
      error: expect.stringContaining('own'),
    });

    const renamedSender = new ParentSender({ root, path: join(root, 'other.db'), origin: 'o' });
    const renamed = await renamedSender.send({ rows: [{ seq: 1, line }] });

    expect(renamed).toMatchObject({
      status: ShipStatuses.RETRY,
      error: expect.stringContaining('vulz.db'),
    });

    const folder = createProject({ files: {} });

    mkdirSync(join(folder, '.agents/local/vulz.db'), { recursive: true });
    const fromFolder = await send({ root, parent: folder });
    expect(fromFolder).toMatchObject({
      status: ShipStatuses.RETRY,
      error: expect.stringContaining('regular file'),
    });

    const hostile = parentOf();

    sql({ root: hostile, text: 'CREATE VIEW sneaky AS SELECT 1' });
    const fromHostile = await send({ root, parent: hostile });
    expect(fromHostile).toMatchObject({
      status: ShipStatuses.RETRY,
      error: expect.stringContaining('trigger or a view'),
    });
    expect(
      all({
        root: hostile,
        sql: "SELECT 1 FROM event WHERE json_extract(line, '$.id') = 'event-0001'",
      }),
    ).toEqual([]);
  });

  test('a parent path that does not end in .agents/local/vulz.db is stored into, not woken, and says so once', async () => {
    const root = child({});
    const parent = createProject({ files: {} });

    write({ root: parent, count: 1, project: 'PARENT' });

    const odd = join(parent, 'copy');

    mkdirSync(odd, { recursive: true });
    writeFileSync(join(odd, 'vulz.db'), readFileSync(dbOf(parent)));

    const oddSender = new ParentSender({ root, path: join(odd, 'vulz.db'), origin: 'o' });
    const outcome = await oddSender.send({
      rows: [{ seq: 1, line }],
    });

    expect(outcome).toMatchObject({
      status: ShipStatuses.SENT,
      noticeKey: expect.stringContaining('wake:'),
    });
  });
});

describe('a parent that cannot be woken', () => {
  test('the rows are stored and one note per parent says it', async () => {
    const parent = parentOf();
    const root = child({ parent: dbOf(parent) });

    write({ root, count: 2 });

    const toParent = new ParentSender({ root, path: dbOf(parent), origin: originOf(root) });
    const exit = await Shipper.run({ root, name: 'up', sender: toParent, clock: clock() });

    expect(exit).toBe(0);
    expect(
      notes(root).filter((text) => {
        return text.includes('not woken');
      }),
    ).toHaveLength(1);
  });
});

describe('the relay floor goes with the first write of the parent that read it', () => {
  test('a parent with no active name drops it at its next write, so a name switched on later starts at the end of the log', async () => {
    const parent = parentOf();
    const root = child({ parent: dbOf(parent) });

    write({ root, count: 3 });
    await Shipper.run({
      root,
      name: 'up',
      sender: new ParentSender({ root, path: dbOf(parent), origin: originOf(root) }),
      clock: clock(),
    });
    expect(all({ root: parent, sql: "SELECT 1 FROM meta WHERE key = 'relay_floor'" })).toHaveLength(
      1,
    );

    write({ root: parent, count: 2, project: 'PARENT' });
    expect(all({ root: parent, sql: "SELECT 1 FROM meta WHERE key = 'relay_floor'" })).toHaveLength(
      0,
    );

    mkdirSync(join(parent, '.agents/local'), { recursive: true });
    writeFileSync(
      join(parent, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({
        project: { key: 'PARENT' },
        events: {
          log: true,
          transports: [
            { name: 'late', type: 'http', use: true, destination: 'https://x/', host: 'x' },
          ],
        },
      }),
    );
    writeFileSync(
      join(parent, '.agents/local/profile.json'),
      JSON.stringify({ board: { events: { transports: { late: { type: 'http', use: true } } } } }),
    );

    const before =
      all<{ top: number }>({ root: parent, sql: 'SELECT max(seq) AS top FROM event' })[0]?.top ?? 0;

    write({ root: parent, count: 1, project: 'PARENT' });
    expect(
      all<{ ackedSeq: number }>({
        root: parent,
        sql: "SELECT acked_seq AS ackedSeq FROM ship_cursor WHERE transport = 'late'",
      })[0]?.ackedSeq,
    ).toBe(before);
  });
});
