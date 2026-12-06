import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { EventStore, EventStoreConstants } from '../../events/index.ts';
import { EventRetention } from '../../events/retention.ts';
import { idsOfSeqs, seedRows, storedIds } from '../helpers/event-db.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-03T12:00:00Z');
const MB = 1024 * 1024;
const LIMITS = { maxBytes: 50 * MB, maxAgeDays: 30 };
const ago = (days: number): number => NOW - days * DAY;

const planned = (opts: { root: string; limits?: Partial<typeof LIMITS> }): string[] =>
  idsOfSeqs({
    root: opts.root,
    seqs: EventRetention.plan({ root: opts.root, limits: { ...LIMITS, ...opts.limits }, now: NOW })
      .seqs,
  });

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
    const ids = seedRows({
      root,
      rows: [0, 29, 30, 31, 90, -5].map((days) => ({ ts: ago(days) })),
    });

    expect(planned({ root })).toEqual([ids[3], ids[4]]);
    expect(planned({ root, limits: { maxAgeDays: 5 } })).toEqual([ids[1], ids[2], ids[3], ids[4]]);
  });

  test('size: the oldest rows go until what the file holds is within maxBytes', () => {
    const root = createProject({ files: {} });
    const ids = seedRows({
      root,
      rows: Array.from({ length: 20 }, () => ({ ts: ago(1), pad: 3000 })),
    });
    const { liveBytes } = EventRetention.plan({ root, limits: LIMITS, now: NOW });
    const limits = { maxBytes: liveBytes - 10_000 };
    const plan = EventRetention.plan({ root, limits: { ...LIMITS, ...limits }, now: NOW });
    const each = plan.bytes / plan.seqs.length;

    expect(planned({ root, limits })).toEqual(ids.slice(0, plan.seqs.length));
    expect(plan.seqs.length).toBeGreaterThan(0);
    expect(plan.seqs.length).toBeLessThan(ids.length);
    expect(plan.bytes).toBeGreaterThanOrEqual(10_000);
    expect(plan.bytes - each).toBeLessThan(10_000);
    expect(plan.reason).toBe('over the size limit');
    expect(planned({ root })).toEqual([]);
  });

  test('the reasons say which limit', () => {
    const root = createProject({ files: {} });

    seedRows({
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
    const ids = seedRows({
      root,
      rows: [
        { ts: ago(50), pad: 100 },
        ...Array.from({ length: 10 }, () => ({ ts: ago(1), pad: 3000 })),
      ],
    });
    const { liveBytes } = EventRetention.plan({ root, limits: LIMITS, now: NOW });
    const found = planned({ root, limits: { maxBytes: liveBytes - 8000 } });

    expect(found[0]).toBe(ids[0]);
    expect(found.length).toBeGreaterThan(2);
    expect(found).toEqual(ids.slice(0, found.length));
  });
});

describe('EventRetention.plan: what never goes', () => {
  const OLD = { ts: ago(100) };

  test('a flow-alias row, the newest queue row and the newest flow row of an open flow stay; everything else old goes', () => {
    const root = createProject({ files: {} });
    const ids = seedRows({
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

    expect(planned({ root })).toEqual([ids[0], ids[2], ids[4], ids[5]]);
  });

  test('the rows of a flow that is done or dropped go, a state carried over to a later row without one included', () => {
    const root = createProject({ files: {} });
    const ids = seedRows({
      root,
      rows: [
        { ...OLD, type: 'flow', flowId: 'F-1', state: 'doing' },
        { ...OLD, type: 'flow', flowId: 'F-1', state: 'done' },
        { ...OLD, type: 'flow', flowId: 'F-1' },
        { ...OLD, type: 'flow', flowId: 'F-2', state: 'dropped' },
        { ...OLD, type: 'flow', flowId: 'F-3', state: 'waiting' },
      ],
    });

    expect(planned({ root })).toEqual(ids.slice(0, 4));
  });

  test('they stay under the size limit too, and the rows around them go', () => {
    const root = createProject({ files: {} });
    const ids = seedRows({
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
    });
    expect(existsSync(EventStore.fileOf({ root }))).toBe(false);
  });

  test('a plan changes nothing: not the rows, not the file, not the cap marker', () => {
    const root = createProject({ files: {} });

    seedRows({
      root,
      rows: Array.from({ length: 30 }, () => ({ ts: ago(60), type: 'flow-alias', pad: 3000 })),
    });
    seedRows({ root, rows: Array.from({ length: 30 }, () => ({ ts: ago(60), pad: 3000 })) });

    const before = storedIds({ root });
    const file = readFileSync(EventStore.fileOf({ root }));
    const plan = EventRetention.plan({
      root,
      limits: { maxBytes: 10_000, maxAgeDays: 30 },
      now: NOW,
    });

    expect(plan.seqs).toHaveLength(30);
    expect(plan.isCapped).toBe(true);
    expect(storedIds({ root })).toEqual(before);
    expect(readFileSync(EventStore.fileOf({ root })).equals(file)).toBe(true);
    expect(capMarker({ root })).toBeUndefined();
  });
});

describe('EventRetention.run', () => {
  test('removes exactly the rows of the plan and says how many and how much', () => {
    const root = createProject({ files: {} });
    const ids = seedRows({
      root,
      rows: [{ ts: ago(60), pad: 500 }, { ts: ago(40), pad: 700 }, { ts: ago(1) }, { ts: ago(0) }],
    });
    const plan = EventRetention.plan({ root, limits: LIMITS, now: NOW });
    const result = EventRetention.run({ root, limits: LIMITS, now: NOW });

    expect(result).toEqual({ rows: 2, bytes: plan.bytes });
    expect(result.bytes).toBeGreaterThan(1200);
    expect(storedIds({ root })).toEqual(ids.slice(2));
    expect(EventRetention.run({ root, limits: LIMITS, now: NOW })).toEqual({ rows: 0, bytes: 0 });
    expect(EventRetention.plan({ root, limits: LIMITS, now: NOW }).seqs).toEqual([]);
  });

  test('exempt rows survive a run, and the others of the same age go', () => {
    const root = createProject({ files: {} });
    const [commit, alias, queue, flow] = seedRows({
      root,
      rows: [
        { ts: ago(100) },
        { ts: ago(100), type: 'flow-alias' },
        { ts: ago(100), type: 'queue', queue: ['F-1'] },
        { ts: ago(100), type: 'flow', flowId: 'F-1', state: 'todo' },
      ],
    });

    expect(EventRetention.run({ root, limits: LIMITS, now: NOW }).rows).toBe(1);
    expect(storedIds({ root })).toEqual([alias, queue, flow]);
    expect(storedIds({ root })).not.toContain(commit);
  });

  test('more rows than a chunk go in more than one chunk, and all of them go', () => {
    const root = createProject({ files: {} });
    const count = EventStoreConstants.RETENTION_CHUNK_ROWS + 100;
    const ids = seedRows({
      root,
      rows: Array.from({ length: count }, () => ({ ts: ago(60), pad: 50 })),
    });
    const keep = seedRows({ root, rows: [{ ts: ago(0) }] });
    const plan = EventRetention.plan({ root, limits: LIMITS, now: NOW });
    const spy = spyOn(EventStore.prototype, 'deleteRows');

    try {
      const result = EventRetention.run({ root, limits: LIMITS, now: NOW });

      expect(result).toEqual({ rows: count, bytes: plan.bytes });
      expect(spy.mock.calls.map(([call]) => call.seqs.length)).toEqual([
        EventStoreConstants.RETENTION_CHUNK_ROWS,
        100,
      ]);
    } finally {
      spy.mockRestore();
    }

    expect(ids).toHaveLength(count);
    expect(storedIds({ root })).toEqual(keep);
  });

  test('a project with no database is nothing, and none is made', () => {
    const root = createProject({ files: {} });

    expect(EventRetention.run({ root, limits: LIMITS, now: NOW })).toEqual({ rows: 0, bytes: 0 });
    expect(existsSync(EventStore.fileOf({ root }))).toBe(false);
  });

  test('the claims folder is not touched', () => {
    const root = createProject({ files: { '.agents/local/events/.flow-ids/ACME/1': 'x' } });

    seedRows({ root, rows: [{ ts: ago(100) }] });
    EventRetention.run({ root, limits: LIMITS, now: NOW });

    expect(existsSync(`${root}/.agents/local/events/.flow-ids/ACME/1`)).toBe(true);
  });
});

describe('EventRetention.run: the cap marker', () => {
  const crowded = (): { root: string; live: number } => {
    const root = createProject({ files: {} });

    seedRows({
      root,
      rows: Array.from({ length: 40 }, () => ({ ts: ago(1), type: 'flow-alias', pad: 3000 })),
    });

    return { root, live: EventRetention.plan({ root, limits: LIMITS, now: NOW }).liveBytes };
  };

  test('set when the file holds more than twice maxBytes, and it stays while the rows cannot go', () => {
    const { root, live } = crowded();
    const limits = { maxBytes: Math.floor(live / 2) - 1, maxAgeDays: 30 };

    expect(EventRetention.plan({ root, limits, now: NOW }).isCapped).toBe(true);
    expect(EventRetention.run({ root, limits, now: NOW })).toEqual({ rows: 0, bytes: 0 });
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
    const { root, live } = crowded();

    EventRetention.run({
      root,
      limits: { maxBytes: Math.floor(live / 2) - 1, maxAgeDays: 30 },
      now: NOW,
    });

    expect(capMarker({ root })).toBeDefined();

    EventRetention.run({ root, limits: LIMITS, now: NOW + 1 });

    expect(capMarker({ root })).toBeUndefined();
  });
});
