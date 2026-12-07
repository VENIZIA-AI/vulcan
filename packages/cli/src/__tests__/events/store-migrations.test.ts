import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { EventStore, EventStoreConstants } from '../../events/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const KEY = 'ACME';
const rootOf = (): string => createProject({ files: {} });

const withStore = <T>(opts: { root: string; run: (store: EventStore) => T }): T => {
  using store = EventStore.open({ root: opts.root });

  return opts.run(store);
};

const raw = (opts: { root: string }): Database => new Database(EventStore.fileOf(opts));

/** A database as release 4 of the layout left it: the first four migrations and their cursor rows. */
const versionFour = (opts: { root: string }): void => {
  const file = EventStore.fileOf(opts);

  mkdirSync(dirname(file), { recursive: true });

  const old = new Database(file);

  for (const sql of EventStoreConstants.MIGRATIONS.slice(0, 4)) {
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

const version = (opts: { db: Database }): unknown =>
  Object.values(opts.db.query('PRAGMA user_version').get() ?? {})[0];

describe('the migrations of the event store', () => {
  test('M5: a version 4 database keeps its cursors, and a cursor may then carry any name', () => {
    const root = rootOf();

    versionFour({ root });

    withStore({ root, run: (store) => store.append({ project: KEY, events: [] }) });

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
    expect(() =>
      db.run(
        "INSERT INTO ship_cursor (transport, destination, acked_seq, bound_ms, updated_ms) VALUES ('x', 'd', -1, 0, 0)",
      ),
    ).toThrow();
    db.close();
  });

  test('M5: a second open does not run it again and leaves the rows alone', () => {
    const root = rootOf();

    versionFour({ root });
    withStore({ root, run: (store) => store.append({ project: KEY, events: [] }) });
    withStore({ root, run: (store) => store.append({ project: KEY, events: [] }) });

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

    expect(() =>
      withStore({ root, run: (store) => store.append({ project: KEY, events: [] }) }),
    ).toThrow();

    const db = raw({ root });

    expect(version({ db })).toBe(EventStoreConstants.MAJOR * EventStoreConstants.MAJOR_STEP + 4);
    expect(
      db.query('SELECT transport, acked_seq AS ackedSeq FROM ship_cursor ORDER BY transport').all(),
    ).toEqual([
      { transport: 'http', ackedSeq: 3 },
      { transport: 'parent', ackedSeq: 7 },
    ]);
    expect(() =>
      db.run(
        "INSERT INTO ship_cursor (transport, destination, bound_ms, updated_ms) VALUES ('team-db', 'd', 0, 0)",
      ),
    ).toThrow();
    db.close();
  });
});

describe('the origin of a flow number', () => {
  test('M6: a flow row from before is a local one, registered nowhere', () => {
    const root = rootOf();

    versionFour({ root });

    const old = raw({ root });

    old.run("INSERT INTO project (key, name, created) VALUES ('ACME', 'acme', 'x')");
    old.run(
      "INSERT INTO flow (id, project, num, is_temp, created) VALUES ('VULZ-ACME-3', 'ACME', 3, 0, 'x')",
    );
    old.close();
    withStore({ root, run: (store) => store.append({ project: KEY, events: [] }) });

    const db = raw({ root });

    expect(db.query('SELECT origin, registered_to AS registeredTo FROM flow').all()).toEqual([
      { origin: 'local', registeredTo: null },
    ]);
    db.close();
  });
});
