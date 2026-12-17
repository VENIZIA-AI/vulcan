import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { EventStore, EventStoreConstants } from '../../events/index.ts';
import { StatedLines } from '../../events/fold/stated-lines.ts';
import { ShipDeadReasons } from '../../transports/constants.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const KEY = 'ACME';

const rootOf = (): string => {
  return createProject({ files: {} });
};

const withStore = <T>(opts: { root: string; run: (store: EventStore) => T }): T => {
  using store = EventStore.open({ root: opts.root });

  return opts.run(store);
};

const raw = (opts: { root: string }): Database => {
  return new Database(EventStore.fileOf(opts));
};

/** A database as release 4 of the layout left it: the first four migrations and their cursor rows. */
const versionFour = (opts: { root: string }): void => {
  const file = EventStore.fileOf(opts);

  mkdirSync(dirname(file), { recursive: true });

  const old = new Database(file);

  const migrationStatements = EventStoreConstants.MIGRATIONS.slice(0, 4);

  for (const sql of migrationStatements) {
    old.run(sql);
  }

  old.run(
    `PRAGMA user_version = ${EventStoreConstants.MAJOR * EventStoreConstants.MAJOR_STEP + 4}`,
  );
  old
    .prepare(
      "INSERT INTO ship_cursor (transport, destination, acked_seq, tries, last_error, bound_ms, updated_ms) VALUES ('parent', '/p/vulz.db', 7, 2, 'down', 1, 2), ('http', 'https://x', 3, 0, NULL, 1, 2)",
    )
    .run();
  old.close();
};

const version = (opts: { db: Database }): unknown => {
  return Object.values(opts.db.query('PRAGMA user_version').get() ?? {})[0];
};

describe('the migrations of the event store', () => {
  test('M5: a version 4 database keeps its cursors, and a cursor may then carry any name', () => {
    const root = rootOf();

    versionFour({ root });

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const db = raw({ root });
    const rows = db
      .query<Record<string, unknown>, []>(
        'SELECT transport, destination, acked_seq AS ackedSeq, tries, last_error AS lastError FROM ship_cursor ORDER BY transport',
      )
      .all();

    expect(Object.values(db.query('PRAGMA user_version').get() ?? {})).toEqual([
      EventStoreConstants.VERSION,
    ]);
    expect(rows).toEqual([
      expect.objectContaining({
        transport: 'http',
        destination: 'https://x',
        ackedSeq: 3,
        tries: 0,
      }),
      expect.objectContaining({
        transport: 'parent',
        destination: '/p/vulz.db',
        ackedSeq: 7,
        tries: 2,
        lastError: 'down',
      }),
    ]);

    db.run(
      "INSERT INTO ship_cursor (transport, destination, bound_ms, updated_ms) VALUES ('team-db', 'd', 0, 0)",
    );
    expect(() => {
      return db.run(
        "INSERT INTO ship_cursor (transport, destination, acked_seq, bound_ms, updated_ms) VALUES ('x', 'd', -1, 0, 0)",
      );
    }).toThrow();
    db.close();
  });

  test('M5: a second open does not run it again and leaves the rows alone', () => {
    const root = rootOf();

    versionFour({ root });
    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });
    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const db = raw({ root });

    expect(version({ db })).toBe(EventStoreConstants.VERSION);
    expect(db.query('SELECT count(*) AS n FROM ship_cursor').get()).toEqual({ n: 2 });
    db.close();
  });

  test('M5: a failure after the old table was dropped rolls everything back', () => {
    const root = rootOf();

    versionFour({ root });

    // A view over the old table makes the final rename fail, after the DROP of the old table already ran.
    const old = raw({ root });

    old.run('CREATE VIEW cursor_view AS SELECT transport FROM ship_cursor');
    old.close();

    expect(() => {
      return withStore({
        root,
        run: (store) => {
          return store.append({ project: KEY, events: [] });
        },
      });
    }).toThrow();

    const db = raw({ root });

    expect(version({ db })).toBe(EventStoreConstants.MAJOR * EventStoreConstants.MAJOR_STEP + 4);
    expect(
      db.query('SELECT transport, acked_seq AS ackedSeq FROM ship_cursor ORDER BY transport').all(),
    ).toEqual([
      { transport: 'http', ackedSeq: 3 },
      { transport: 'parent', ackedSeq: 7 },
    ]);
    expect(() => {
      return db.run(
        "INSERT INTO ship_cursor (transport, destination, bound_ms, updated_ms) VALUES ('team-db', 'd', 0, 0)",
      );
    }).toThrow();
    db.close();
  });
});

describe('the origin of a flow number', () => {
  test('M7: a flow row from before is a local one, registered nowhere', () => {
    const root = rootOf();

    versionFour({ root });

    const old = raw({ root });

    old.run("INSERT INTO project (key, name, created) VALUES ('ACME', 'acme', 'x')");
    old.run(
      "INSERT INTO flow (id, project, num, is_temp, created) VALUES ('VULZ-ACME-3', 'ACME', 3, 0, 'x')",
    );
    old.close();
    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const db = raw({ root });

    expect(db.query('SELECT origin, registered_to AS registeredTo FROM flow').all()).toEqual([
      { origin: 'local', registeredTo: null },
    ]);
    db.close();
  });
});

describe('the reasons of a dead letter', () => {
  const insert =
    'INSERT INTO ship_dead (transport, seq, id, line, reason, ts) VALUES (?, ?, ?, ?, ?, ?)';

  /** A database as migration 7 left it, with one dead letter of each reason it knew. */
  const versionSeven = (opts: { root: string }): unknown[] => {
    const file = EventStore.fileOf(opts);

    mkdirSync(dirname(file), { recursive: true });

    const old = new Database(file);

    const migrationStatements = EventStoreConstants.MIGRATIONS.slice(0, 7);

    for (const sql of migrationStatements) {
      old.run(sql);
    }

    old.run(
      `PRAGMA user_version = ${EventStoreConstants.MAJOR * EventStoreConstants.MAJOR_STEP + 7}`,
    );

    const rows = ['bad_event', 'scope', 'too_big'].map((reason, index) => {
      return {
        transport: 'udp',
        seq: index + 1,
        id: `event-000${index}`,
        line: `{"n":${index}}`,
        reason,
        ts: '2026-01-01T00:00:00.000Z',
      };
    });

    for (const row of rows) {
      old.prepare(insert).run(row.transport, row.seq, row.id, row.line, row.reason, row.ts);
    }

    expect(() => {
      return old.prepare(insert).run('udp', 4, 'i', '{}', 'fragment_lost', 't');
    }).toThrow();
    old.close();

    return rows;
  };

  test('M8: the rows survive, fragment_lost is taken and an unknown reason is not', () => {
    const root = rootOf();
    const rows = versionSeven({ root });

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const db = raw({ root });
    const add = db.prepare(insert);

    expect(version({ db })).toBe(EventStoreConstants.VERSION);
    expect(db.query('SELECT * FROM ship_dead ORDER BY seq').all()).toEqual(rows);

    add.run('udp', 4, 'event-0004', '{}', ShipDeadReasons.FRAGMENT_LOST, 't');

    expect(() => {
      return add.run('udp', 5, 'i', '{}', 'lost', 't');
    }).toThrow('CHECK');
    expect(() => {
      return add.run('udp', 4, 'i', '{}', 'scope', 't');
    }).toThrow('UNIQUE');
    expect(db.query("SELECT strict FROM pragma_table_list('ship_dead')").get()).toEqual({
      strict: 1,
    });
    db.close();
  });

  test('every reason a shipper writes is one the table takes', () => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const db = raw({ root });

    const indexedValues = ShipDeadReasons.values().entries();

    for (const [seq, reason] of indexedValues) {
      db.prepare(insert).run('udp', seq, 'i', '{}', reason, 't');
    }

    expect(db.query('SELECT count(*) AS n FROM ship_dead').get()).toEqual({
      n: ShipDeadReasons.values().length,
    });
    db.close();
  });
});

describe('a reader and a database of an older schema', () => {
  /** A flow made now, its lines then held by a database as migration 5 left it. */
  const versionFive = (): string => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: KEY }, board: { events: { hooks: { use: true } } } })};\n`,
      },
    });

    const run = (args: string[]) => {
      return runCli({ args, cwd: root, env: hermeticEnv() });
    };

    expect(run(['project', 'sync']).code).toBe(0);

    const added = run(['flow', 'add', '--title', 'old work']);

    expect(added.code, added.stderr).toBe(0);

    const file = EventStore.fileOf({ root });
    const now = new Database(file);
    const lines = now.query<{ line: string }, []>('SELECT line FROM event ORDER BY seq').all();

    now.close();

    for (const path of [file, `${file}-wal`, `${file}-shm`]) {
      rmSync(path, { force: true });
    }

    const old = new Database(file);

    // A real vulz.db is always in WAL mode.
    old.run('PRAGMA journal_mode = WAL');

    const migrationStatements = EventStoreConstants.MIGRATIONS.slice(0, 5);

    for (const sql of migrationStatements) {
      old.run(sql);
    }

    old.run(
      `PRAGMA user_version = ${EventStoreConstants.MAJOR * EventStoreConstants.MAJOR_STEP + 5}`,
    );

    for (const { line } of lines) {
      old.prepare('INSERT INTO event (line) VALUES (?)').run(line);
    }

    old.close();

    return root;
  };

  test('flow set finds the flow, and the file is brought up', () => {
    const root = versionFive();
    const set = runCli({
      args: ['flow', 'set', 'VULZ-ACME-1', 'waiting', '--next', 'later'],
      cwd: root,
      env: hermeticEnv(),
    });

    expect(set.code, set.stderr).toBe(0);

    const db = raw({ root });

    expect(version({ db })).toBe(EventStoreConstants.VERSION);
    db.close();
  });

  test('a locked file is read as it is at once, three times as the stop hook does', () => {
    const root = versionFive();
    const writer = raw({ root });

    writer.run('BEGIN IMMEDIATE');

    try {
      for (let read = 0; read < 3; read++) {
        const from = Date.now();

        expect(EventStore.readAll({ root }).events.length).toBeGreaterThan(0);
        expect(Date.now() - from).toBeLessThan(250);
      }

      expect(version({ db: writer })).not.toBe(EventStoreConstants.VERSION);
    } finally {
      writer.run('ROLLBACK');
      writer.close();
    }
  });

  test('with migrate false a reader reads the file as it is: not brought up, not a byte written', () => {
    const root = versionFive();
    const before = Bun.hash(readFileSync(EventStore.fileOf({ root })));
    const read = StatedLines.read({ root, since: 0, migrate: false });

    expect(
      read.events.map((event) => {
        return event.flowId;
      }),
    ).toContain('VULZ-ACME-1');
    expect(Bun.hash(readFileSync(EventStore.fileOf({ root })))).toBe(before);

    const db = raw({ root });

    expect(version({ db })).toBe(EventStoreConstants.MAJOR * EventStoreConstants.MAJOR_STEP + 5);
    db.close();
  });

  test('a file of a newer MAJOR is refused with migrate false too', () => {
    const root = versionFive();
    const db = raw({ root });

    db.run(`PRAGMA user_version = ${EventStoreConstants.VERSION + EventStoreConstants.MAJOR_STEP}`);
    db.close();

    expect(() => {
      return EventStore.openRead({ root, migrate: false });
    }).toThrow(/newer vulcan/);
  });

  // Root writes a read-only file, so there is nothing to prove there.
  test.skipIf(process.getuid === undefined || process.getuid() === 0)(
    'a file that cannot be written is read as it is, not as empty',
    () => {
      const root = versionFive();
      const file = EventStore.fileOf({ root });

      chmodSync(file, 0o444);
      chmodSync(dirname(file), 0o555);

      try {
        expect(
          EventStore.readAll({ root }).events.map((event) => {
            return event.type;
          }),
        ).toContain('flow');

        const db = new Database(file, { readonly: true });

        expect(version({ db })).not.toBe(EventStoreConstants.VERSION);
        db.close();
      } finally {
        chmodSync(dirname(file), 0o755);
        chmodSync(file, 0o644);
      }
    },
  );
});
