import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventStore, EventStoreConstants } from '../../events/index.ts';
import { EventRetention } from '../../events/retention.ts';
import { EventRows } from '../helpers/event-rows.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-03T12:00:00Z');
const MB = 1024 * 1024;
const LIMITS = { maxBytes: 50 * MB, maxAgeDays: 30 };

const ago = (days: number): number => {
  return NOW - days * DAY;
};

const planned = (opts: { root: string; limits?: Partial<typeof LIMITS> }): string[] => {
  return EventRows.idsOfSeqs({
    root: opts.root,
    seqs: EventRetention.plan({ root: opts.root, limits: { ...LIMITS, ...opts.limits }, now: NOW })
      .seqs,
  });
};

/** The bytes of every line. */
const payloadBytes = (opts: { root: string }): number => {
  using store = EventStore.open({ root: opts.root });

  return store.retentionRows().reduce((sum, row) => {
    return sum + row.bytes;
  }, 0);
};

const capMarker = (opts: { root: string }): string | undefined => {
  using store = EventStore.open({ root: opts.root });

  return store.metaRead({ key: EventStoreConstants.RETENTION_CAP_KEY });
};

describe('EventRetention.parseSize', () => {
  test('a number with KB, MB or GB, in any case and with or without a space', () => {
    expect(EventRetention.parseSize({ text: '50MB' })).toBe(50 * MB);
    expect(EventRetention.parseSize({ text: '200 mb' })).toBe(200 * MB);
    expect(EventRetention.parseSize({ text: '1GB' })).toBe(1024 * MB);
    expect(EventRetention.parseSize({ text: '1.5kb' })).toBe(1536);
    expect(EventRetention.parseSize({ text: ' 10MB ' })).toBe(10 * MB);
  });

  test('anything else is no size', () => {
    for (const text of ['', '50', 'MB', '50TB', '50 megabytes', '-5MB', '5MB5', 'fifty MB']) {
      expect(EventRetention.parseSize({ text }), text).toBeUndefined();
    }
  });
});

describe('EventRetention.limitsOf and isActive', () => {
  test('the defaults when the log is on: 50MB and 30 days; what the project sets wins', () => {
    expect(EventRetention.limitsOf({ settings: { log: true } })).toEqual({
      maxBytes: 50 * MB,
      maxAgeDays: 30,
    });
    expect(
      EventRetention.limitsOf({
        settings: { log: true, maxSize: '200MB', maxAgeDays: 3 },
      }),
    ).toEqual({
      maxBytes: 200 * MB,
      maxAgeDays: 3,
    });
  });

  test('a project is kept within limits when the log is on or it set a size or an age', () => {
    expect(EventRetention.isActive({ settings: { log: false } })).toBe(false);
    expect(EventRetention.isActive({ settings: { log: true } })).toBe(true);
    expect(EventRetention.isActive({ settings: { log: false, maxSize: '1GB' } })).toBe(true);
    expect(EventRetention.isActive({ settings: { log: false, maxAgeDays: 9 } })).toBe(true);
  });
});

describe('EventRetention.plan: each limit on its own', () => {
  test('age: rows older than maxAgeDays go, a row exactly that old stays, a row of the future stays', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: [0, 29, 30, 31, 90, -5].map((days) => {
        return { ts: ago(days) };
      }),
    });

    expect(planned({ root })).toEqual([ids[3], ids[4]]);
    expect(planned({ root, limits: { maxAgeDays: 5 } })).toEqual([ids[1], ids[2], ids[3], ids[4]]);
  });

  test('size: the oldest rows go until what the file holds is within maxBytes', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: Array.from({ length: 20 }, () => {
        return { ts: ago(1), pad: 3000 };
      }),
    });
    const { liveBytes } = EventRetention.plan({ root, limits: LIMITS, now: NOW });
    const limits = { maxBytes: liveBytes - 10_000 };
    const plan = EventRetention.plan({ root, limits: { ...LIMITS, ...limits }, now: NOW });
    const each = plan.bytes / plan.seqs.length;

    expect(planned({ root, limits })).toEqual(ids.slice(0, plan.seqs.length));
    expect(plan.seqs.length).toBeGreaterThan(0);
    expect(plan.seqs.length).toBeLessThan(ids.length);
    // A line weighs more in the file than its own bytes: what goes is counted at that weight.
    const weight = liveBytes / payloadBytes({ root });

    expect(plan.bytes * weight).toBeGreaterThanOrEqual(10_000);
    expect((plan.bytes - each) * weight).toBeLessThan(10_000);
    expect(plan.reason).toBe('over the size limit');
    expect(planned({ root })).toEqual([]);
  });

  test('size: a row counts for what it weighs in the file, so no more go than it takes', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: Array.from({ length: 20 }, () => {
        return { ts: ago(1), pad: 3000 };
      }),
    });
    const { liveBytes } = EventRetention.plan({ root, limits: LIMITS, now: NOW });
    // Three rows and a half over the limit, a row being a twentieth of the file: the cut stops at the fourth.
    const maxBytes = Math.round(liveBytes - 3.5 * (liveBytes / 20));

    expect(planned({ root, limits: { maxBytes } })).toEqual(ids.slice(0, 4));
  });

  test('the reasons say which limit', () => {
    const root = createProject({ files: {} });

    EventRows.insert({
      root,
      rows: [{ ts: ago(40) }, { ts: ago(1), pad: 3000 }, { ts: ago(0), pad: 3000 }],
    });

    const { liveBytes } = EventRetention.plan({ root, limits: LIMITS, now: NOW });

    expect(
      EventRetention.plan({ root, limits: { maxBytes: liveBytes - 100, maxAgeDays: 30 }, now: NOW })
        .reason,
    ).toBe('older than 30 days');
    expect(
      EventRetention.plan({
        root,
        limits: { maxBytes: liveBytes - 100, maxAgeDays: 100 },
        now: NOW,
      }).reason,
    ).toBe('over the size limit');
    expect(EventRetention.plan({ root, limits: LIMITS, now: NOW }).reason).toBe(
      'older than 30 days',
    );
    expect(
      EventRetention.plan({ root, limits: { ...LIMITS, maxAgeDays: 100 }, now: NOW }).reason,
    ).toBe('');
  });

  test('both together: age first, then the oldest rows by size', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: [
        { ts: ago(50), pad: 100 },
        ...Array.from({ length: 10 }, () => {
          return { ts: ago(1), pad: 3000 };
        }),
      ],
    });
    const { liveBytes } = EventRetention.plan({ root, limits: LIMITS, now: NOW });
    const found = planned({ root, limits: { maxBytes: Math.floor(liveBytes / 2) } });

    expect(found[0]).toBe(ids[0]);
    expect(found.length).toBeGreaterThan(2);
    expect(found).toEqual(ids.slice(0, found.length));
  });
});

describe('EventRetention.plan: what never goes', () => {
  const OLD = { ts: ago(100) };

  test('a flow-alias row, the newest queue row, and of an open flow the row that states it and its newest row stay', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: [
        { ...OLD },
        { ...OLD, type: 'flow-alias' },
        { ...OLD, type: 'queue', queue: ['F-1'] },
        { ...OLD, type: 'queue', queue: ['F-2', 'F-1'] },
        { ...OLD, type: 'flow', flowId: 'F-1', state: 'todo' },
        { ...OLD, type: 'flow', flowId: 'F-1', state: 'doing' },
        { ...OLD, type: 'flow', flowId: 'F-1' },
      ],
    });

    expect(planned({ root })).toEqual([ids[0], ids[2], ids[4]]);
  });

  test('of a flow that is done or dropped only the row that closed it stays, whatever came after', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: [
        { ...OLD, type: 'flow', flowId: 'F-1', state: 'doing' },
        { ...OLD, type: 'flow', flowId: 'F-1', state: 'done' },
        { ...OLD, type: 'flow', flowId: 'F-1' },
        { ...OLD, type: 'flow', flowId: 'F-2', state: 'dropped' },
        { ...OLD, type: 'flow', flowId: 'F-3', state: 'waiting' },
      ],
    });

    expect(planned({ root })).toEqual([ids[0], ids[2]]);
  });

  test('a row stored late that states something older takes nothing from the row that closed the flow', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: [
        { ts: ago(90), type: 'flow', flowId: 'F-1', state: 'done' },
        { ts: ago(100), type: 'flow', flowId: 'F-1', state: 'doing' },
      ],
    });

    expect(planned({ root })).toEqual([ids[1]]);
  });

  test('a temporary id and the number it got are one flow', () => {
    const root = createProject({ files: {} });
    const temp = 'VULZ-ACME-TABCDEFGH';
    const ids = EventRows.insert({
      root,
      rows: [
        { ts: ago(100), type: 'flow', flowId: temp, state: 'doing' },
        { ts: ago(100), type: 'flow-alias', flowId: temp, ref: 'VULZ-ACME-5' },
        { ts: ago(99), type: 'flow', flowId: 'VULZ-ACME-5', state: 'done' },
      ],
    });

    expect(planned({ root })).toEqual([ids[0]]);
  });

  test('they stay under the size limit too, and the rows around them go', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: [
        { ts: ago(1), type: 'flow-alias', pad: 3000 },
        { ts: ago(1), type: 'queue', pad: 3000 },
        { ts: ago(1), type: 'flow', flowId: 'F-1', state: 'doing', pad: 3000 },
        { ts: ago(1), pad: 3000 },
      ],
    });

    expect(planned({ root, limits: { maxBytes: 1 } })).toEqual([ids[3]]);
  });
});

describe('EventRetention.plan: nothing there, and read-only', () => {
  test('a project with no database has an empty plan, and none is made', () => {
    const root = createProject({ files: {} });

    expect(EventRetention.plan({ root, limits: LIMITS, now: NOW })).toEqual({
      seqs: [],
      bytes: 0,
      reason: '',
      liveBytes: 0,
      isCapped: false,
      lost: [],
    });
    expect(existsSync(EventStore.fileOf({ root }))).toBe(false);
  });

  test('a plan changes nothing: not the rows, not the file, not the cap marker', () => {
    const root = createProject({ files: {} });

    EventRows.insert({
      root,
      rows: Array.from({ length: 30 }, () => {
        return { ts: ago(60), type: 'flow-alias', pad: 3000 };
      }),
    });
    EventRows.insert({
      root,
      rows: Array.from({ length: 30 }, () => {
        return { ts: ago(60), pad: 3000 };
      }),
    });

    const before = EventRows.ids({ root });
    const file = readFileSync(EventStore.fileOf({ root }));
    const plan = EventRetention.plan({
      root,
      limits: { maxBytes: 10_000, maxAgeDays: 30 },
      now: NOW,
    });

    expect(plan.seqs).toHaveLength(30);
    expect(plan.isCapped).toBe(true);
    expect(EventRows.ids({ root })).toEqual(before);
    expect(readFileSync(EventStore.fileOf({ root })).equals(file)).toBe(true);
    expect(capMarker({ root })).toBeUndefined();
  });
});

describe('EventRetention.run', () => {
  test('removes exactly the rows of the plan and says how many and how much', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: [{ ts: ago(60), pad: 500 }, { ts: ago(40), pad: 700 }, { ts: ago(1) }, { ts: ago(0) }],
    });
    const plan = EventRetention.plan({ root, limits: LIMITS, now: NOW });
    const result = EventRetention.run({ root, limits: LIMITS, now: NOW });

    expect(result).toEqual({ rows: 2, bytes: plan.bytes });
    expect(result.bytes).toBeGreaterThan(1200);
    expect(EventRows.ids({ root })).toEqual(ids.slice(2));
    expect(EventRetention.run({ root, limits: LIMITS, now: NOW })).toEqual({ rows: 0, bytes: 0 });
    expect(EventRetention.plan({ root, limits: LIMITS, now: NOW }).seqs).toEqual([]);
  });

  test('exempt rows survive a run, and the others of the same age go', () => {
    const root = createProject({ files: {} });
    const [commit, alias, queue, flow] = EventRows.insert({
      root,
      rows: [
        { ts: ago(100) },
        { ts: ago(100), type: 'flow-alias' },
        { ts: ago(100), type: 'queue', queue: ['F-1'] },
        { ts: ago(100), type: 'flow', flowId: 'F-1', state: 'todo' },
      ],
    });

    expect(EventRetention.run({ root, limits: LIMITS, now: NOW }).rows).toBe(1);
    expect(EventRows.ids({ root })).toEqual([alias, queue, flow]);
    expect(EventRows.ids({ root })).not.toContain(commit);
  });

  test('more rows than a chunk go in more than one chunk, and all of them go', () => {
    const root = createProject({ files: {} });
    const count = EventStoreConstants.RETENTION_CHUNK_ROWS + 100;
    const ids = EventRows.insert({
      root,
      rows: Array.from({ length: count }, () => {
        return { ts: ago(60), pad: 50 };
      }),
    });
    const keep = EventRows.insert({ root, rows: [{ ts: ago(0) }] });
    const plan = EventRetention.plan({ root, limits: LIMITS, now: NOW });
    const spy = spyOn(EventStore.prototype, 'deleteRows');

    try {
      const result = EventRetention.run({ root, limits: LIMITS, now: NOW });

      expect(result).toEqual({ rows: count, bytes: plan.bytes });
      expect(
        spy.mock.calls.map(([call]) => {
          return call.seqs.length;
        }),
      ).toEqual([EventStoreConstants.RETENTION_CHUNK_ROWS, 100]);
    } finally {
      spy.mockRestore();
    }

    expect(ids).toHaveLength(count);
    expect(EventRows.ids({ root })).toEqual(keep);
  });

  test('a project with no database is nothing, and none is made', () => {
    const root = createProject({ files: {} });

    expect(EventRetention.run({ root, limits: LIMITS, now: NOW })).toEqual({ rows: 0, bytes: 0 });
    expect(existsSync(EventStore.fileOf({ root }))).toBe(false);
  });

  test('the claims folder is not touched', () => {
    const root = createProject({ files: { '.agents/local/events/.flow-ids/ACME/1': 'x' } });

    EventRows.insert({ root, rows: [{ ts: ago(100) }] });
    EventRetention.run({ root, limits: LIMITS, now: NOW });

    expect(existsSync(`${root}/.agents/local/events/.flow-ids/ACME/1`)).toBe(true);
  });
});

describe('EventRetention.run: the cap marker', () => {
  const crowded = (): { root: string; live: number } => {
    const root = createProject({ files: {} });

    EventRows.insert({
      root,
      rows: Array.from({ length: 40 }, () => {
        return { ts: ago(1), pad: 3000 };
      }),
    });

    return { root, live: EventRetention.plan({ root, limits: LIMITS, now: NOW }).liveBytes };
  };

  test('set when the file holds more than twice maxBytes, and it stays while the file is still over', () => {
    const { root } = crowded();
    // Less than an empty database holds, so no run gets under it.
    const limits = { maxBytes: 1, maxAgeDays: 30 };

    expect(EventRetention.plan({ root, limits, now: NOW }).isCapped).toBe(true);
    EventRetention.run({ root, limits, now: NOW });
    expect(capMarker({ root })).toBe(String(NOW));
  });

  test('not set between maxBytes and twice maxBytes', () => {
    const { root, live } = crowded();
    const limits = { maxBytes: Math.floor(live * 0.7), maxAgeDays: 30 };

    expect(EventRetention.plan({ root, limits, now: NOW }).isCapped).toBe(false);
    EventRetention.run({ root, limits, now: NOW });

    expect(capMarker({ root })).toBeUndefined();
  });

  test('cleared when the file holds less than maxBytes again', () => {
    const { root } = crowded();

    EventRetention.run({ root, limits: { maxBytes: 1, maxAgeDays: 30 }, now: NOW });

    expect(capMarker({ root })).toBeDefined();

    EventRetention.run({ root, limits: LIMITS, now: NOW + 1 });

    expect(capMarker({ root })).toBeUndefined();
  });

  test('rows that stay whatever the limits do not count against them: nothing unsent is lost for them', () => {
    const root = createProject({ files: {} });

    EventRows.insert({
      root,
      rows: [
        ...Array.from({ length: 200 }, (_, index) => {
          return {
            ts: ago(100),
            type: 'flow',
            flowId: `F-${index}`,
            state: 'done',
            pad: 3000,
          };
        }),
        { ts: ago(1) },
        { ts: ago(1) },
      ],
    });
    EventRows.acknowledge({ root, seq: 0 });

    const live = EventRetention.liveBytes({ root });
    // Far under what the closed flows hold alone, far over what the rest does.
    const limits = { maxBytes: Math.floor(live / 4), maxAgeDays: 30 };
    const plan = EventRetention.plan({ root, limits, now: NOW });

    expect([plan.isCapped, plan.seqs, plan.lost]).toEqual([false, [], []]);
    expect(EventRetention.run({ root, limits, now: NOW })).toEqual({ rows: 0, bytes: 0 });
    expect(capMarker({ root })).toBeUndefined();
    expect(EventRetention.keptBytes({ root })).toBeGreaterThan(limits.maxBytes);
  });

  test.each([
    ['a state the reader does not know', 'bogus'],
    ['no state', ''],
  ])('a later line with %s takes nothing from the row that closed the flow', (_name, state) => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: [
        { ts: ago(100), type: 'flow', flowId: 'F-1', state: 'done' },
        { ts: ago(99), type: 'flow', flowId: 'F-1', state },
      ],
    });

    expect(planned({ root })).toEqual([ids[1]]);
  });
});

describe('EventRetention.run: chunks close on bytes too', () => {
  const PAYLOAD = 60_000;

  test('rows of about 60 KB go in several chunks, none past the byte limit plus one line, none near the row limit', () => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: Array.from({ length: 40 }, () => {
        return { ts: ago(1), pad: PAYLOAD };
      }),
    });
    const sizes = new Map<number, number>();

    using reader = EventStore.openRead({ root });

    const retentionRows = reader?.retentionRows() ?? [];

    for (const row of retentionRows) {
      sizes.set(row.seq, row.bytes);
    }

    const spy = spyOn(EventStore.prototype, 'deleteRows');

    try {
      const result = EventRetention.run({
        root,
        limits: { maxBytes: 1, maxAgeDays: 30 },
        now: NOW,
      });
      const chunks = spy.mock.calls.map(([call]) => {
        return call.seqs;
      });

      expect(result.rows).toBe(ids.length);
      expect(chunks.length).toBeGreaterThan(1);

      for (const chunk of chunks) {
        const payload = chunk.reduce((total, seq) => {
          return total + (sizes.get(seq) ?? 0);
        }, 0);

        expect(payload).toBeLessThanOrEqual(
          EventStoreConstants.RETENTION_CHUNK_BYTES + EventStoreConstants.MAX_LINE_BYTES,
        );
        expect(chunk.length).toBeLessThan(EventStoreConstants.RETENTION_CHUNK_ROWS);
      }
    } finally {
      spy.mockRestore();
    }

    expect(EventRows.ids({ root })).toEqual([]);
  });

  test('what the file holds is lower after the run than before', () => {
    const root = createProject({ files: {} });

    EventRows.insert({
      root,
      rows: Array.from({ length: 40 }, () => {
        return { ts: ago(60), pad: PAYLOAD };
      }),
    });

    const before = EventRetention.liveBytes({ root });

    EventRetention.run({ root, limits: LIMITS, now: NOW });

    expect(EventRetention.liveBytes({ root })).toBeLessThan(before);
  });
});

describe('EventRetention: the ship bound', () => {
  const six = (): { root: string; ids: string[]; seqs: number[] } => {
    const root = createProject({ files: {} });
    const ids = EventRows.insert({
      root,
      rows: Array.from({ length: 6 }, () => {
        return { ts: ago(60) };
      }),
    });

    return {
      root,
      ids,
      seqs: EventRows.stored({ root }).map((row) => {
        return row.seq;
      }),
    };
  };

  test('with no cursor every old row goes, as before', () => {
    const { root, ids } = six();

    expect(planned({ root })).toEqual(ids);
    expect(EventRetention.run({ root, limits: LIMITS, now: NOW }).rows).toBe(6);
  });

  test('rows past the position a transport has acknowledged stay, in the plan and in the run', () => {
    const { root, ids, seqs } = six();

    EventRows.acknowledge({ root, seq: seqs[2] });

    expect(planned({ root })).toEqual(ids.slice(0, 3));
    expect(EventRetention.run({ root, limits: LIMITS, now: NOW }).rows).toBe(3);
    expect(EventRows.ids({ root })).toEqual(ids.slice(3));
    expect(EventRetention.run({ root, limits: LIMITS, now: NOW }).rows).toBe(0);
  });

  test('the lowest cursor of all the transports is the bound', () => {
    const { root, ids, seqs } = six();

    EventRows.acknowledge({ root, seq: seqs[4], transport: 'parent' });
    EventRows.acknowledge({ root, seq: seqs[1], transport: 'http' });

    expect(planned({ root })).toEqual(ids.slice(0, 2));
  });

  test('the bound holds against the size limit too', () => {
    const { root, ids, seqs } = six();

    EventRows.acknowledge({ root, seq: seqs[0] });

    // Over the limit but under twice it: the hard cap does not apply, so the bound holds.
    const live = EventRetention.liveBytes({ root });

    expect(
      planned({ root, limits: { maxBytes: Math.floor(live * 0.75), maxAgeDays: 1000 } }),
    ).toEqual(ids.slice(0, 1));
  });

  test('a transport that is not active here holds nothing', () => {
    const { root, ids, seqs } = six();

    EventRows.acknowledge({ root, seq: seqs[0] });
    writeFileSync(join(root, '.agents/local/profile.json'), '{}');

    expect(planned({ root })).toEqual(ids);
  });

  test('an active transport with no cursor row yet holds every row', () => {
    const { root, seqs } = six();

    EventRows.acknowledge({ root, seq: seqs[0], transport: 'other' });
    EventRows.activate({ root, name: 'late' });

    expect(planned({ root })).toEqual([]);
  });
});

describe('EventRetention.run: the cap marker is only touched when it is there', () => {
  test('a database under the limit with no marker gets no write', () => {
    const root = createProject({ files: {} });

    EventRows.insert({ root, rows: [{ ts: ago(60) }, { ts: ago(0) }] });

    const spy = spyOn(EventStore.prototype, 'metaWrite');

    try {
      EventRetention.run({ root, limits: LIMITS, now: NOW });

      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }

    expect(capMarker({ root })).toBeUndefined();
  });
});

describe('EventRetention: a database that cannot be used gives the empty result', () => {
  const EMPTY = { seqs: [], bytes: 0, reason: '', liveBytes: 0, isCapped: false, lost: [] };
  const kinds: { name: string; make: (root: string) => void }[] = [
    {
      name: 'a text file',
      make: (root) => {
        return EventRows.damage({ root });
      },
    },
    {
      name: 'a database of a newer schema',
      make: (root) => {
        return EventRows.makeNewer({ root });
      },
    },
  ];

  for (const kind of kinds) {
    test(`${kind.name}: plan, run and liveBytes do not throw, and the file is left as it is`, () => {
      const root = createProject({ files: {} });

      kind.make(root);

      const file = readFileSync(EventStore.fileOf({ root }));
      const limits = { maxBytes: 1, maxAgeDays: 1 };

      expect(EventRetention.plan({ root, limits, now: NOW })).toEqual(EMPTY);
      expect(EventRetention.run({ root, limits, now: NOW })).toEqual({ rows: 0, bytes: 0 });
      expect(EventRetention.liveBytes({ root })).toBe(0);
      expect(readFileSync(EventStore.fileOf({ root })).equals(file)).toBe(true);
    });
  }
});
