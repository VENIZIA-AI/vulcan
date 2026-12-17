import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { EventStoreConstants } from '../../events/common/index.ts';
import { EventStore } from '../../events/store.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const rootOf = (): string => {
  return createProject({ files: {} });
};

const LINE =
  '{"id":"event-0001","ts":"2026-01-01T00:00:00.000Z","type":"flow","actor":"a","project":"ACME"}';

describe('the ingest step of the schema', () => {
  test('M9: the stored lines stay, with no time of receipt, and the server tables are there', () => {
    const root = rootOf();
    const file = EventStore.fileOf({ root });

    mkdirSync(dirname(file), { recursive: true });

    {
      using old = new Database(file);

      const migrationStatements = EventStoreConstants.MIGRATIONS.slice(0, 8);

      for (const sql of migrationStatements) {
        old.run(sql);
      }

      old.run(
        `PRAGMA user_version = ${EventStoreConstants.MAJOR * EventStoreConstants.MAJOR_STEP + 8}`,
      );
      old.query('INSERT INTO event (line) VALUES (?)').run(LINE);
    }

    using store = EventStore.open({ root });

    const db = store.database();

    expect(db.query('SELECT line, received_ms AS received FROM event').all()).toEqual([
      { line: LINE, received: null },
    ]);

    for (const table of ['ingest_token', 'ingest_number', 'ingest_moved', 'ingest_copy']) {
      expect(db.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
  });

  test('a number has one owner, and a copy one new number for an old one', () => {
    using store = EventStore.open({ root: rootOf() });

    const db = store.database();
    const own = db.query('INSERT INTO ingest_number (project, num, origin) VALUES (?, ?, ?)');
    const moved = db.query(
      'INSERT INTO ingest_moved (project, origin, from_num, to_num) VALUES (?, ?, ?, ?)',
    );

    expect(() => {
      return moved.run('ACME', 'b', 1, 2);
    }).toThrow('FOREIGN KEY');

    own.run('ACME', 1, 'a');
    own.run('ACME', 2, 'b');
    own.run('ACME', 3, 'b');
    moved.run('ACME', 'b', 1, 2);

    expect(() => {
      return own.run('ACME', 1, 'b');
    }).toThrow('UNIQUE');
    expect(() => {
      return moved.run('ACME', 'b', 1, 3);
    }).toThrow('UNIQUE');
  });
});

describe('a database at a path of its own', () => {
  test('is made and brought to this schema, beside no project', () => {
    const file = join(rootOf(), 'data', 'ingest.db');

    using store = EventStore.openFile({ file });

    expect(store.database().filename).toBe(file);
    expect(Object.values(store.database().query('PRAGMA user_version').get() ?? {})).toEqual([
      EventStoreConstants.VERSION,
    ]);
  });
});
