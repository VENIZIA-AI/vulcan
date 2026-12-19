import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { EventLog } from '../../events/log.ts';
import { EventRetention } from '../../events/retention.ts';
import { EventStore } from '../../events/store.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { TransportCursors } from '../../transports/cursors.ts';
import type { ITransportSet } from '../../transports/active.ts';
import { EventRows } from '../helpers/event-rows.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const KEY = 'ACME';

const NOW = Date.parse('2026-12-01T00:00:00.000Z');

const eventOf = (summary: string) => {
  return EventLog.build({ type: 'commit', actor: 'a', source: 'cli', summary, now: NOW });
};

const set = (opts: {
  names?: string[];
  active: { name: string; destination: string }[];
  loadedMs?: number;
}): ITransportSet => {
  return {
    names:
      opts.names ??
      opts.active.map((one) => {
        return one.name;
      }),
    active: opts.active.map((one) => {
      return { ...one, type: 'http' };
    }),
    loadedMs: opts.loadedMs ?? Date.now(),
    isReadable: true,
  };
};

const append = (opts: { root: string; summaries: string[]; transports?: ITransportSet }): void => {
  using store = EventStore.open({ root: opts.root });

  store.append({
    project: KEY,
    events: opts.summaries.map((summary) => {
      return eventOf(summary);
    }),
    ...(opts.transports === undefined ? {} : { transports: opts.transports }),
  });
};

const cursors = (root: string) => {
  const db = new Database(EventStore.fileOf({ root }));
  const rows = db
    .query<{ transport: string; destination: string; ackedSeq: number }, []>(
      'SELECT transport, destination, acked_seq AS ackedSeq FROM ship_cursor ORDER BY transport',
    )
    .all();

  db.close();

  return rows;
};

const notes = (root: string): string[] => {
  return EventStore.readAll({ root })
    .events.filter((event) => {
      return event.type === 'needs-owner';
    })
    .map((event) => {
      return event.summary;
    });
};

const write2 = (root: string, file: string, value: unknown): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), JSON.stringify(value));
};

describe('ActiveTransports reads the manifest and the profile as plain JSON', () => {
  const manifest = (list: unknown[]) => {
    return { events: { log: true, transports: list } };
  };

  const http = {
    name: 'central',
    type: 'http',
    use: true,
    destination: 'https://c.example.com/in',
  };

  test('nothing in the manifest: no names, none active', () => {
    const root = createProject({ files: {} });

    expect(ActiveTransports.read({ root })).toMatchObject({ names: [], active: [] });
  });

  test('active only when the profile agrees by name and type; names are every listed name', () => {
    const root = createProject({ files: {} });

    write2(
      root,
      '.agents/local/vulcan.manifest.json',
      manifest([
        http,
        { ...http, name: 'off', use: false },
        { name: 'pd', type: 'parent', use: true, destination: '' },
      ]),
    );
    write2(root, '.agents/local/profile.json', {
      board: {
        events: {
          transports: {
            central: { type: 'http', use: true },
            pd: { type: 'parent', use: true, path: '/p/vulz.db' },
            off: { type: 'http', use: true },
          },
        },
      },
    });

    const read = ActiveTransports.read({ root });

    expect(read.names).toEqual(['central', 'off', 'pd']);
    expect(
      read.active.map((one) => {
        return [one.name, one.destination];
      }),
    ).toEqual([
      ['central', 'https://c.example.com/in'],
      ['pd', '/p/vulz.db'],
    ]);
  });

  test('a type that differs, a switch that is off, and a profile that is missing or broken make none active', () => {
    const root = createProject({ files: {} });

    write2(root, '.agents/local/vulcan.manifest.json', manifest([http]));
    expect(ActiveTransports.read({ root }).active).toEqual([]);

    write2(root, '.agents/local/profile.json', {
      board: { events: { transports: { central: { type: 'tcp', use: true } } } },
    });
    expect(ActiveTransports.read({ root }).active).toEqual([]);

    write2(root, '.agents/local/profile.json', {
      board: { events: { transports: { central: { type: 'http', use: false } } } },
    });
    expect(ActiveTransports.read({ root }).active).toEqual([]);

    writeFileSync(join(root, '.agents/local/profile.json'), '{ not json');
    expect(ActiveTransports.read({ root }).active).toEqual([]);
  });

  test('two parents with one path: the later is not active; a name that is a property of Object is not found by accident', () => {
    const root = createProject({ files: {} });

    write2(
      root,
      '.agents/local/vulcan.manifest.json',
      manifest([
        { name: 'a', type: 'parent', use: true, destination: '' },
        { name: 'b', type: 'parent', use: true, destination: '' },
        { name: 'constructor', type: 'http', use: true, destination: 'https://x/' },
      ]),
    );
    write2(root, '.agents/local/profile.json', {
      board: {
        events: {
          transports: {
            a: { type: 'parent', use: true, path: '/p/vulz.db' },
            b: { type: 'parent', use: true, path: '/p/vulz.db' },
          },
        },
      },
    });

    expect(
      ActiveTransports.read({ root }).active.map((one) => {
        return one.name;
      }),
    ).toEqual(['a']);
  });
});

describe('the writer creates the cursor of every active transport before its event', () => {
  test('no transport: no cursor row, as before', () => {
    const root = createProject({ files: {} });

    append({ root, summaries: ['one'], transports: set({ active: [] }) });
    append({ root, summaries: ['two'] });

    expect(cursors(root)).toEqual([]);
  });

  test('a new name starts at the end of the log, and a second write leaves it', () => {
    const root = createProject({ files: {} });

    append({ root, summaries: ['one', 'two'] });
    append({
      root,
      summaries: ['three'],
      transports: set({ active: [{ name: 'central', destination: 'https://c/' }] }),
    });

    const first = cursors(root);

    expect(first).toEqual([{ transport: 'central', destination: 'https://c/', ackedSeq: 2 }]);

    append({
      root,
      summaries: ['four'],
      transports: set({ active: [{ name: 'central', destination: 'https://c/' }] }),
    });
    expect(cursors(root)).toEqual(first);
  });

  test('two names have their own cursors', () => {
    const root = createProject({ files: {} });
    const both = set({
      active: [
        { name: 'a', destination: 'https://a/' },
        { name: 'b', destination: 'https://b/' },
      ],
    });

    append({ root, summaries: ['one'], transports: both });
    expect(
      cursors(root).map((row) => {
        return row.transport;
      }),
    ).toEqual(['a', 'b']);
  });

  test('a destination change rebinds at the end of the log and says so; an older reader does not undo it', () => {
    const root = createProject({ files: {} });
    const before = Date.now() - 10_000;

    append({
      root,
      summaries: ['one'],
      transports: set({ active: [{ name: 'a', destination: 'https://old/' }], loadedMs: before }),
    });
    append({
      root,
      summaries: ['two'],
      transports: set({ active: [{ name: 'a', destination: 'https://new/' }] }),
    });

    expect(cursors(root)).toEqual([
      // The log ended at the first event when the second write bound the cursor; the second event itself is after it.
      { transport: 'a', destination: 'https://new/', ackedSeq: 1 },
    ]);
    expect(notes(root)).toHaveLength(1);
    expect(notes(root)[0]).toContain('--backfill');

    append({
      root,
      summaries: ['three'],
      transports: set({ active: [{ name: 'a', destination: 'https://old/' }], loadedMs: before }),
    });
    expect(cursors(root)[0]?.destination).toBe('https://new/');
    expect(notes(root)).toHaveLength(1);
  });

  test('a rename keeps its place: an unlisted name with the same destination hands over its position', () => {
    const root = createProject({ files: {} });

    append({ root, summaries: ['one', 'two', 'three'] });
    EventRows.acknowledge({ root, seq: 1, transport: 'old' });
    write2(root, '.agents/local/vulcan.manifest.json', {});
    append({
      root,
      summaries: ['four'],
      transports: set({ names: ['new'], active: [{ name: 'new', destination: 'https://x/' }] }),
    });

    expect(
      cursors(root).find((row) => {
        return row.transport === 'new';
      })?.ackedSeq,
    ).toBe(1);
    expect(notes(root)).toEqual([]);
  });

  test('a new name beside an orphan with another destination raises one note that offers a backfill', () => {
    const root = createProject({ files: {} });

    append({ root, summaries: ['one'] });
    EventRows.acknowledge({ root, seq: 1, transport: 'old' });
    append({
      root,
      summaries: ['two'],
      transports: set({ names: ['new'], active: [{ name: 'new', destination: 'https://other/' }] }),
    });

    expect(notes(root)).toHaveLength(1);
  });

  test('a cursor never starts past the relay floor of a database a relay wrote into', () => {
    const root = createProject({ files: {} });

    append({ root, summaries: ['one', 'two', 'three'] });

    const db = new Database(EventStore.fileOf({ root }));

    db.run("INSERT INTO meta (key, value) VALUES ('relay_floor', '1')");
    db.close();
    append({
      root,
      summaries: ['four'],
      transports: set({ active: [{ name: 'a', destination: 'https://a/' }] }),
    });

    expect(cursors(root)[0]?.ackedSeq).toBe(1);
  });
});

describe('retention by the active names', () => {
  const LIMITS = { maxBytes: 20_000, maxAgeDays: 30 };

  const seeded = (opts: { rows: number }): { root: string; seqs: number[] } => {
    const root = createProject({ files: {} });
    EventRows.insert({
      root,
      rows: Array.from({ length: opts.rows }, () => {
        return { ts: NOW - 1000, pad: 1000 };
      }),
    });

    // A fresh database numbers its rows from 1.
    const seqs = Array.from({ length: opts.rows }, (_, index) => {
      return index + 1;
    });

    return { root, seqs };
  };

  test('a name that is listed but not active holds nothing; one active with no cursor holds everything', () => {
    const { root } = seeded({ rows: 3 });

    EventRows.activate({ root, name: 'late' });

    using store = EventStore.open({ root });

    expect(TransportCursors.boundOf({ db: store.database(), names: ['late'] })).toBe(0);
    expect(TransportCursors.boundOf({ db: store.database(), names: [] })).toBeUndefined();
  });

  test('past twice the limit the hard cap deletes unsent rows and records the loss for the names that were behind only', () => {
    const { root, seqs } = seeded({ rows: 60 });

    EventRows.acknowledge({ root, seq: seqs[59] ?? 0, transport: 'ahead' });
    EventRows.acknowledge({ root, seq: seqs[9] ?? 0, transport: 'behind' });

    const removed = EventRetention.run({ root, limits: LIMITS, now: NOW });
    const db = new Database(EventStore.fileOf({ root }));
    const loss = db
      .query<{ transport: string; count: number }, []>(
        'SELECT transport, count FROM ship_loss ORDER BY transport',
      )
      .all();

    db.close();

    expect(removed.rows).toBeGreaterThan(0);
    expect(
      loss.map((row) => {
        return row.transport;
      }),
    ).toEqual(['behind']);
    expect(loss[0]?.count).toBeGreaterThan(0);
    expect(notes(root)).toHaveLength(1);
  });

  test('the cursor of a name the config no longer lists goes when it is older than the age; a listed one stays', () => {
    const { root, seqs } = seeded({ rows: 2 });

    EventRows.acknowledge({ root, seq: seqs[0] ?? 0, transport: 'gone' });
    EventRows.acknowledge({ root, seq: seqs[0] ?? 0, transport: 'kept' });
    write2(root, '.agents/local/vulcan.manifest.json', {
      events: {
        log: true,
        transports: [{ name: 'kept', type: 'http', use: true, destination: 'x' }],
      },
    });
    EventRetention.run({
      root,
      limits: { maxBytes: 10_000_000, maxAgeDays: 30 },
      now: NOW + 60 * 86_400_000,
    });

    expect(
      cursors(root).map((row) => {
        return row.transport;
      }),
    ).toEqual(['kept']);
  });
});
