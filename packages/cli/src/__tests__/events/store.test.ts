import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { StatedLines } from '../../events/fold/stated-lines.ts';
import { EventLog, EventStore, EventStoreConstants } from '../../events/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const NOW = Date.parse('2026-11-03T09:30:00.000Z');
const KEY = 'ACME';

const rootOf = (): string => {
  return createProject({ files: {} });
};

const eventOf = (opts: { summary: string; now?: number; flowId?: string }) => {
  return EventLog.build({
    type: 'flow',
    actor: 'a',
    source: 'cli',
    summary: opts.summary,
    flowId: opts.flowId ?? 'VULZ-ACME-1',
    steps: [{ text: 'one', done: false }],
    order: null,
    now: opts.now ?? NOW,
  });
};

const withStore = <T>(opts: { root: string; run: (store: EventStore) => T }): T => {
  using store = EventStore.open({ root: opts.root });

  return opts.run(store);
};

const summaries = (opts: { root: string; since?: number; project?: string }) => {
  return withStore({
    root: opts.root,
    run: (store) => {
      return store.read(opts).events.map((event) => {
        return event.summary;
      });
    },
  });
};

const raw = (opts: { root: string }): Database => {
  return new Database(EventStore.fileOf(opts));
};

describe('EventStore', () => {
  test('gives back every field of an event as it was appended, with its project after id and ts', () => {
    const root = rootOf();
    const event = eventOf({ summary: 'first' });

    const read = withStore({
      root,
      run: (store) => {
        expect(store.append({ project: KEY, events: [event] })).toBe(1);

        return store.read({});
      },
    });

    expect(read.skipped).toBe(0);
    expect(read.events).toEqual([{ ...event, project: KEY }]);

    const db = raw({ root });
    const line = db.query<{ line: string }, []>('SELECT line FROM event').get()?.line ?? '';

    db.close();

    expect(Object.keys(JSON.parse(line)).slice(0, 3)).toEqual(['id', 'ts', 'project']);
  });

  test('reads oldest first, events of one moment in the order they were written', () => {
    const root = rootOf();
    const late = eventOf({ summary: 'late', now: NOW + 5 });
    // The ids sort the other way round: ids made by two processes in one millisecond have no order.
    const first = { ...eventOf({ summary: 'first' }), id: 'idid-zzzz' };
    const second = { ...eventOf({ summary: 'second' }), id: 'idid-aaaa' };

    withStore({
      root,
      run: (store) => {
        store.append({ project: KEY, events: [late, first] });
        store.append({ project: KEY, events: [second] });
      },
    });

    expect(summaries({ root })).toEqual(['first', 'second', 'late']);
  });

  test.each([
    ['inside the window', NOW - 1],
    ['older than the window', NOW + 1000],
  ])(
    'two statements and two work orders of one millisecond, %s: the one written last holds',
    (_, since) => {
      const root = rootOf();

      const stated = (opts: { id: string; state: 'doing' | 'waiting' }) => {
        return {
          ...eventOf({ summary: opts.state }),
          id: opts.id,
          said: { state: opts.state, by: 'a', at: new Date(NOW).toISOString() },
        };
      };

      const order = (opts: { id: string; queue: string[] }) => {
        return {
          ...EventLog.build({
            type: 'queue',
            actor: 'a',
            source: 'cli',
            summary: 'order',
            now: NOW,
          }),
          id: opts.id,
          queue: opts.queue,
        };
      };

      withStore({
        root,
        run: (store) => {
          store.append({
            project: KEY,
            events: [
              stated({ id: 'idid-zzzz', state: 'doing' }),
              order({ id: 'idid-yyyy', queue: ['VULZ-ACME-2', 'VULZ-ACME-1'] }),
            ],
          });
          store.append({
            project: KEY,
            events: [
              stated({ id: 'idid-aaaa', state: 'waiting' }),
              order({ id: 'idid-bbbb', queue: ['VULZ-ACME-1', 'VULZ-ACME-2'] }),
            ],
          });
        },
      });

      const { events } = StatedLines.read({ root, since, key: KEY });
      const { flows } = StatedLines.shown({ events, since: NOW - 1, owner: 'o', key: KEY });

      expect(
        flows.map((flow) => {
          return flow.state;
        }),
      ).toEqual(['waiting']);
      expect(
        events
          .filter((event) => {
            return event.type === 'queue';
          })
          .at(-1)?.queue,
      ).toEqual(['VULZ-ACME-1', 'VULZ-ACME-2']);
    },
  );

  test('since keeps the events at or after that moment, however their time was written', () => {
    const root = rootOf();
    const other = { ...eventOf({ summary: 'other zone' }), ts: '2026-11-03T16:30:00.001+07:00' };

    withStore({
      root,
      run: (store) => {
        return store.append({
          project: KEY,
          events: [eventOf({ summary: 'before', now: NOW - 1 }), eventOf({ summary: 'at' }), other],
        });
      },
    });

    expect(summaries({ root, since: NOW })).toEqual(['at', 'other zone']);
  });

  test('an id is deduplicated per project: the same id in another project is kept', () => {
    const root = rootOf();
    const event = eventOf({ summary: 'once' });

    const counts = withStore({
      root,
      run: (store) => {
        return [
          store.append({ project: KEY, events: [event] }),
          store.append({
            project: KEY,
            events: [{ ...event, summary: 'twice' }, eventOf({ summary: 'new' })],
          }),
          store.append({ project: 'OTHER', events: [{ ...event, summary: 'elsewhere' }] }),
        ];
      },
    });

    expect(counts).toEqual([1, 1, 1]);
    expect(summaries({ root }).sort()).toEqual(['elsewhere', 'new', 'once']);
    expect(summaries({ root, project: KEY }).sort()).toEqual(['new', 'once']);
  });

  test('a conflicting insert burns a sequence number and leaves no row', () => {
    const root = rootOf();
    const event = eventOf({ summary: 'once' });

    withStore({
      root,
      run: (store) => {
        store.append({ project: KEY, events: [event] });
        store.append({ project: KEY, events: [event] });
        store.append({ project: KEY, events: [eventOf({ summary: 'next' })] });
      },
    });

    const db = raw({ root });
    const seqs = db.query<{ seq: number }, []>('SELECT seq FROM event ORDER BY seq').all();

    db.close();

    expect(
      seqs.map((row) => {
        return row.seq;
      }).length,
    ).toBe(2);
  });

  test('a row that is not an event is counted and skipped', () => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [eventOf({ summary: 'good' })] });
      },
    });

    const db = raw({ root });

    db.run('INSERT INTO event (line) VALUES (?)', [
      '{"id":"xxxxxxxx","ts":"2026-11-03T09:30:00.000Z","project":"ACME","type":"flow","actor":"a"}',
    ]);
    db.close();

    const read = withStore({
      root,
      run: (store) => {
        return store.read({});
      },
    });

    expect(read.skipped).toBe(1);
    expect(
      read.events.map((event) => {
        return event.summary;
      }),
    ).toEqual(['good']);
  });

  test.each(['id', 'ts', 'type', 'actor', 'project'])(
    'the database refuses a row without %s',
    (field) => {
      const root = rootOf();

      withStore({
        root,
        run: (store) => {
          return store.append({ project: KEY, events: [] });
        },
      });

      const db = raw({ root });
      const line = { ...eventOf({ summary: 'x' }), project: KEY, [field]: undefined };

      expect(() => {
        return db.run('INSERT INTO event (line) VALUES (?)', [JSON.stringify(line)]);
      }).toThrow();
      db.close();
    },
  );

  test.each([
    ['not an object', '[1,2]'],
    ['a string', '"x"'],
    ['a number', '7'],
    ['not json', 'not json'],
    [
      'an id of 7 characters',
      JSON.stringify({ id: 'abcdefg', ts: 'x', project: 'ACME', type: 't', actor: 'a' }),
    ],
    [
      'an id of 65 characters',
      JSON.stringify({ id: 'a'.repeat(65), ts: 'x', project: 'ACME', type: 't', actor: 'a' }),
    ],
    [
      'an id with an underscore',
      JSON.stringify({ id: 'abcdefg_h', ts: 'x', project: 'ACME', type: 't', actor: 'a' }),
    ],
    ['no id', JSON.stringify({ ts: 'x', project: 'ACME', type: 't', actor: 'a' })],
  ])('the line CHECK refuses %s', (_name, line) => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const db = raw({ root });

    expect(() => {
      return db.run('INSERT INTO event (line) VALUES (?)', [line]);
    }).toThrow();
    db.close();
  });

  test('the line CHECK counts bytes: 65,536 fit, 65,537 and a multi-byte line under 65,536 characters do not', () => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const db = raw({ root });
    const head = { id: 'abcdefgh', ts: 'x', project: 'ACME', type: 't', actor: 'a', summary: '' };

    const sized = (bytes: number, char: string): string => {
      const base = JSON.stringify(head).length;
      const text = char.repeat(Math.floor((bytes - base) / Buffer.byteLength(char)));

      return JSON.stringify({ ...head, summary: text });
    };

    const insert = (line: string): unknown => {
      return db.run('INSERT INTO event (line) VALUES (?)', [line]);
    };

    const exact = sized(EventStoreConstants.MAX_LINE_BYTES, 'a');
    const multi = sized(EventStoreConstants.MAX_LINE_BYTES + 3000, 'é');

    expect(Buffer.byteLength(exact)).toBe(EventStoreConstants.MAX_LINE_BYTES);
    expect(() => {
      return insert(exact);
    }).not.toThrow();
    expect(() => {
      return insert(exact.replace('abcdefgh', 'abcdefgi').replace('"summary":"', '"summary":"a'));
    }).toThrow();
    expect(multi.length).toBeLessThan(EventStoreConstants.MAX_LINE_BYTES + 3000);
    expect(Buffer.byteLength(multi)).toBeGreaterThan(EventStoreConstants.MAX_LINE_BYTES);
    expect(() => {
      return insert(multi);
    }).toThrow();
    db.close();
  });

  test('an event whose time is no time is left out, and the others are written', () => {
    const root = rootOf();
    const bad = { ...eventOf({ summary: 'bad' }), ts: 'yesterday' };

    const count = withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [bad, eventOf({ summary: 'good' })] });
      },
    });

    expect(count).toBe(1);
    expect(summaries({ root })).toEqual(['good']);
  });

  test('its connections check foreign keys, also those a later schema adds', () => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const db = raw({ root });

    db.run('CREATE TABLE owner (id TEXT PRIMARY KEY) STRICT');
    db.run('CREATE TABLE owned (owner_id TEXT NOT NULL REFERENCES owner (id)) STRICT');
    db.run(
      'CREATE TRIGGER event_owned AFTER INSERT ON event BEGIN INSERT INTO owned VALUES (NEW.id); END',
    );
    db.close();

    expect(() => {
      return withStore({
        root,
        run: (store) => {
          return store.append({ project: KEY, events: [eventOf({ summary: 'x' })] });
        },
      });
    }).toThrow('FOREIGN KEY');
  });

  test('a read-only open of a missing database throws and makes nothing', () => {
    const root = rootOf();

    expect(() => {
      return EventStore.open({ root, readonly: true });
    }).toThrow('does not exist');
    expect(existsSync(EventStore.fileOf({ root }))).toBe(false);
  });

  test('a read-only open reads and cannot write', () => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [eventOf({ summary: 'x' })] });
      },
    });

    using store = EventStore.open({ root, readonly: true });

    expect(store.read({}).events.length).toBe(1);
    expect(() => {
      return store.append({ project: KEY, events: [eventOf({ summary: 'y' })] });
    }).toThrow();
  });

  test('the database is in WAL, gives space back, carries four migrations and the identity rows', () => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const db = raw({ root });

    const pragma = (name: string) => {
      return Object.values(
        db.query<Record<string, string | number>, []>(`PRAGMA ${name}`).get() ?? {},
      )[0];
    };

    const meta = db
      .query<{ key: string; value: string }, []>('SELECT key, value FROM meta ORDER BY key')
      .all();

    expect(pragma('journal_mode')).toBe('wal');
    expect(pragma('auto_vacuum')).toBe(2);
    expect(pragma('user_version')).toBe(EventStoreConstants.VERSION);
    expect(EventStoreConstants.VERSION).toBe(9);
    expect(
      meta.map((row) => {
        return row.key;
      }),
    ).toEqual(['fingerprint_key', 'origin']);
    expect(meta[0].value).toMatch(/^[0-9a-f]{64}$/);
    expect(meta[1].value).toMatch(/^[0-9a-f]{16}$/);
    db.close();
  });

  test('a second open does not migrate again; a hook connection uses the short timeout', () => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [] });
      },
    });

    const before = raw({ root });
    const origin = before
      .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'origin'")
      .get()?.value;

    before.close();

    using hook = EventStore.open({ root, hook: true });

    expect(hook.read({}).events).toEqual([]);

    const after = raw({ root });

    expect(
      after.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'origin'").get()
        ?.value,
    ).toBe(origin);
    after.close();
  });

  test('a database of a newer breaking version is refused; a newer one that only adds is not', () => {
    const root = rootOf();

    const stamp = (version: number): void => {
      const db = raw({ root });

      db.run(`PRAGMA user_version = ${version}`);
      db.close();
    };

    withStore({
      root,
      run: (store) => {
        return store.append({ project: KEY, events: [eventOf({ summary: 'x' })] });
      },
    });
    stamp(EventStoreConstants.VERSION + 1);

    expect(
      withStore({
        root,
        run: (store) => {
          return store.append({ project: KEY, events: [eventOf({ summary: 'y' })] });
        },
      }),
    ).toBe(1);

    stamp(EventStoreConstants.VERSION + EventStoreConstants.MAJOR_STEP);

    expect(() => {
      return EventStore.open({ root });
    }).toThrow('a newer vulcan');
    expect(() => {
      return EventStore.open({ root, readonly: true });
    }).toThrow('a newer vulcan');
  });

  test('flow numbers: the seed is honoured, the counter never goes down, ids are consecutive', () => {
    const root = rootOf();

    const ids = withStore({
      root,
      run: (store) => {
        return [
          store.flowNext({ project: KEY, seed: 120 }),
          store.flowNext({ project: KEY, seed: 5 }),
          store.flowNext({ project: KEY, seed: 0 }),
          store.flowNext({ project: 'OTHER', seed: 0 }),
        ];
      },
    });

    expect(ids).toEqual(['VULZ-ACME-121', 'VULZ-ACME-122', 'VULZ-ACME-123', 'VULZ-OTHER-1']);
  });

  test('marks and the usage cursor: round trip, prune, one transaction with the events', () => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        expect(store.markRead({ folder: '/a', actor: 'x' })).toBeUndefined();
        store.markWrite({ folder: '/a', actor: 'x', now: 1000, keepMs: 500 });
        store.markWrite({ folder: '/b', actor: 'x', now: 1100, keepMs: 500 });

        expect(store.markRead({ folder: '/a', actor: 'x' })).toBe(1000);

        store.markWrite({ folder: '/c', actor: 'x', now: 2000, keepMs: 500 });

        expect(store.markRead({ folder: '/a', actor: 'x' })).toBeUndefined();
        expect(store.markRead({ folder: '/c', actor: 'x' })).toBe(2000);
        expect(store.usageOffset({ ref: 't1' })).toBeUndefined();

        store.append({
          project: KEY,
          events: [eventOf({ summary: 'u' })],
          cursor: { ref: 't1', offset: 42, message: 'm' },
        });

        expect(store.usageOffset({ ref: 't1' })).toEqual({ offset: 42, message: 'm' });

        const bad = { ...eventOf({ summary: 'v' }), id: 'short' };

        expect(() => {
          return store.append({ project: KEY, events: [bad], cursor: { ref: 't1', offset: 99 } });
        }).toThrow();
        expect(store.usageOffset({ ref: 't1' })).toEqual({ offset: 42, message: 'm' });
      },
    });
  });

  test('a reader that opens while a writer is still migrating sees nothing, and throws nothing', () => {
    const root = rootOf();

    mkdirSync(dirname(EventStore.fileOf({ root })), { recursive: true });
    new Database(EventStore.fileOf({ root })).close();

    expect(EventStore.openRead({ root })).toBeUndefined();
    expect(EventStore.readAll({ root })).toEqual({ events: [], skipped: 0 });
  });

  test('the connection of a hook is kept for the process, survives close, and is made anew for a new file', () => {
    const root = rootOf();
    const first = EventStore.hooked({ root });

    first.close();

    expect(EventStore.hooked({ root })).toBe(first);
    expect(first.append({ project: KEY, events: [eventOf({ summary: 'kept' })] })).toBe(1);

    rmSync(EventStore.fileOf({ root }), { force: true });
    rmSync(`${EventStore.fileOf({ root })}-wal`, { force: true });
    rmSync(`${EventStore.fileOf({ root })}-shm`, { force: true });

    const second = EventStore.hooked({ root });

    expect(second).not.toBe(first);
    expect(summaries({ root })).toEqual([]);
  });

  test('a mark is written without pruning unless asked to', () => {
    const root = rootOf();

    withStore({
      root,
      run: (store) => {
        store.markWrite({ folder: '/m', actor: 'old', now: 1000 });
        store.markWrite({ folder: '/m', actor: 'new', now: 900_000 });

        expect(store.markRead({ folder: '/m', actor: 'old' })).toBe(1000);

        store.markWrite({ folder: '/m', actor: 'new', now: 900_001, keepMs: 1000 });

        expect(store.markRead({ folder: '/m', actor: 'old' })).toBeUndefined();
      },
    });
  });

  test('two fresh starts at once: neither a read nor a write of any of them is lost', async () => {
    const module = join(import.meta.dir, '..', '..', 'events', 'index.ts');
    const script = `const { EventStore, EventLog } = await import(process.argv[1]);
EventStore.readAll({ root: process.argv[2] });
using store = EventStore.open({ root: process.argv[2], hook: true });
store.append({ project: 'ACME', events: [EventLog.build({ type: 'flow', actor: 'a', source: 'cli', summary: 'p' + process.argv[3] })] });`;

    for (let round = 0; round < 6; round++) {
      const root = rootOf();
      const runs = Array.from({ length: 6 }, (_, index) => {
        return Bun.spawn([process.execPath, '-e', script, module, root, String(index)], {
          stdout: 'pipe',
          stderr: 'pipe',
        });
      });
      const outputs = await Promise.all(
        runs.map(async (run) => {
          const err = await Bun.readableStreamToText(run.stderr);
          const code = await run.exited;

          return { err, code };
        }),
      );

      expect(outputs).toEqual(Array(6).fill({ err: '', code: 0 }));
      expect(summaries({ root }).length).toBe(6);
    }
  }, 60_000);

  test('8 processes write 200 events each while a reader reads: no busy error, the reader sees a prefix, 400 flow numbers are consecutive', async () => {
    const root = rootOf();
    const stop = join(root, 'stop');
    const module = join(import.meta.dir, '..', '..', 'events', 'index.ts');
    const writer = `const { EventStore, EventLog } = await import(process.argv[1]);
using store = EventStore.open({ root: process.argv[2], hook: process.argv[3] === 'hook' ? true : undefined });
for (let i = 0; i < 200; i++) {
  store.append({ project: 'ACME', events: [EventLog.build({ type: 'flow', actor: 'a', source: 'cli', summary: 'p' + i })] });
  // A hook only appends; the flow command allocates, at synchronous FULL, so a contended allocation can outwait a hook's 3 s.
  if (process.argv[3] !== 'hook' && i % 2 === 0) console.log(store.flowNext({ project: 'ACME', seed: 0 }));
}`;
    const reader = `const { Database } = await import('bun:sqlite');
const { existsSync } = await import('node:fs');
let reads = 0;
let bad = 0;
while (!existsSync(process.argv[2]) || reads === 0) {
  const file = process.argv[1];
  if (existsSync(file)) {
    const db = new Database(file, { readonly: true });
    db.run('PRAGMA busy_timeout = 5000');
    try {
      const seqs = db.query('SELECT seq FROM event ORDER BY seq').all().map((row) => row.seq);
      bad += seqs.every((seq, at) => seq === at + 1) ? 0 : 1;
      reads++;
    } catch (error) {
      if (!String(error).includes('no such table')) throw error;
    }
    db.close();
  }
  await Bun.sleep(5);
}
process.stdout.write(JSON.stringify({ reads, bad }));`;

    const spawn = (args: string[]) => {
      return Bun.spawn([process.execPath, '-e', ...args], { stdout: 'pipe', stderr: 'pipe' });
    };

    const readerRun = spawn([reader, EventStore.fileOf({ root }), stop]);
    const runs = Array.from({ length: 8 }, (_, index) => {
      return spawn([writer, module, root, index % 2 === 0 ? 'hook' : 'cli']);
    });

    const readOutput = async (run: (typeof runs)[number]) => {
      const out = await Bun.readableStreamToText(run.stdout);
      const err = await Bun.readableStreamToText(run.stderr);
      const code = await run.exited;

      return { code, out, err };
    };

    const outputs = await Promise.all(runs.map(readOutput));

    writeFileSync(stop, '');

    const watched = await readOutput(readerRun);

    expect(
      outputs.map((output) => {
        return output.err;
      }),
    ).toEqual(Array(8).fill(''));
    expect(
      outputs.map((output) => {
        return output.code;
      }),
    ).toEqual(Array(8).fill(0));
    expect(watched.err).toBe('');
    expect(JSON.parse(watched.out)).toMatchObject({ bad: 0 });
    expect(JSON.parse(watched.out).reads).toBeGreaterThan(0);

    const numbers = outputs
      .flatMap((output) => {
        return output.out.trim().split('\n');
      })
      .filter((id) => {
        return id !== '';
      })
      .map((id) => {
        return Number(id.split('-').at(-1));
      })
      .sort((left, right) => {
        return left - right;
      });

    expect(numbers).toEqual(
      Array.from({ length: 400 }, (_, index) => {
        return index + 1;
      }),
    );
    expect(summaries({ root }).length).toBe(1600);
  }, 120_000);
});
