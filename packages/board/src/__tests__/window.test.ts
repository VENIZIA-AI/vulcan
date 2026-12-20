import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { join } from 'node:path';
import { hermeticEnv } from '../../../cli/src/__tests__/helpers/hermetic.helper.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { runCli } from '../../../cli/src/__tests__/helpers/run.helper.ts';
import { StatedLines } from '../../../cli/src/events/fold/stated-lines.ts';
import type { IFlowEvent, IFoldedFlow } from '../../../cli/src/events/fold/types.ts';
import { EventLog, EventStore, FlowOrder } from '../../../cli/src/events/index.ts';
import type { IEvent, TFlowState } from '../../../cli/src/events/index.ts';
import { BoardCommand } from '../commands/board.command.ts';

afterAll(removeProjects);

setDefaultTimeout(30_000);

const DAY = 24 * 60 * 60 * 1000;

const NOW = Date.now();

const SINCE = NOW - 7 * DAY;

const A = 'VULZ-ACME-1';

const B = 'VULZ-ACME-2';

const C = 'VULZ-ACME-3';

interface ILineOptions {
  ago: number;
  id?: string;
  type?: IEvent['type'];
  state?: TFlowState;
  saidAt?: string;
  by?: string;
  title?: string;
  next?: string;
  steps?: IEvent['steps'];
  order?: number;
  queue?: string[];
}

const line = (opts: ILineOptions): IEvent => {
  const now = NOW - opts.ago;
  const by = opts.by ?? 'a';

  return EventLog.build({
    type: opts.type ?? 'flow',
    summary: opts.title ?? 't',
    actor: by,
    source: 'cli',
    now,
    ...(opts.id === undefined ? {} : { flowId: opts.id }),
    ...(opts.next === undefined ? {} : { next: opts.next }),
    ...(opts.steps === undefined ? {} : { steps: opts.steps }),
    ...(opts.order === undefined ? {} : { order: opts.order }),
    ...(opts.queue === undefined ? {} : { queue: opts.queue }),
    ...(opts.state === undefined
      ? {}
      : { said: { state: opts.state, by, at: opts.saidAt ?? new Date(now).toISOString() } }),
  });
};

const hostLine = (opts: {
  ago: number;
  id: string;
  action: string;
  status?: string;
}): IFlowEvent => {
  return {
    id: `gh:${opts.id}:${opts.ago}`,
    flowId: opts.id,
    ts: new Date(NOW - opts.ago).toISOString(),
    action: opts.action,
    actor: 'CI',
    summary: 'host',
    source: 'github',
    ...(opts.status === undefined ? {} : { status: opts.status }),
  };
};

const project = (events: IEvent[] = []): { root: string } => {
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
    },
  });

  // The lines are put in as an older writer left them, flows of other projects among them: no facade is asked.
  using store = EventStore.open({ root });

  store.append({ project: 'ACME', events });

  return { root };
};

/** A line put into the database as it is, as an older or a damaged writer could have left it. */
const insertRaw = (opts: { root: string; text: string }): void => {
  using db = new Database(EventStore.fileOf({ root: opts.root }));

  db.run('INSERT INTO event (line) VALUES (?)', [opts.text]);
};

/** The real path of the page, over the database. */
const page = (at: { root: string }, host: IFlowEvent[] = []): IFoldedFlow[] => {
  return BoardCommand.collect({
    root: at.root,
    since: SINCE,
    args: { repos: [], noGithub: false },
    github: { events: host, note: '' },
    readGitUser: () => {
      return undefined;
    },
  }).flows;
};

const flowOf = (flows: IFoldedFlow[], id: string): IFoldedFlow | undefined => {
  return flows.find((flow) => {
    return flow.id === id;
  });
};

const visible = (flows: IFoldedFlow[]) => {
  return flows
    .filter((flow) => {
      return flow.place !== undefined;
    })
    .sort((left, right) => {
      return (left.place ?? 0) - (right.place ?? 0);
    })
    .map((flow) => {
      return [flow.id, flow.state, flow.order];
    });
};

/** A real move; returns the order it printed. */
const move = (at: { root: string }, ...args: string[]): { code: number; order: string } => {
  const result = runCli({
    args: ['flow', 'set', ...args],
    cwd: at.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'a' },
  });

  return { code: result.code, order: /order: (.*)/.exec(result.stderr)?.[1] ?? result.stderr };
};

const numbered = (flows: IFoldedFlow[]): string => {
  return flows
    .flatMap((flow) => {
      return flow.order === undefined ? [] : [{ id: flow.id, order: flow.order }];
    })
    .sort((left, right) => {
      return left.order - right.order;
    })
    .map(({ id, order }) => {
      return `${order} ${id}`;
    })
    .join(', ');
};

describe('a stated flow does not age out', () => {
  test('its newest older line gives state, title and steps', () => {
    const at = project([
      line({ id: A, ago: 20 * DAY, title: 'Old', state: 'todo' }),
      line({
        id: A,
        ago: 9 * DAY,
        title: 'New title',
        steps: [{ text: 's', done: false }],
        state: 'waiting',
        by: 'boss',
      }),
    ]);
    const flow = flowOf(page(at), A);

    expect(flow).toMatchObject({ title: 'New title', state: 'waiting' });
    expect(flow?.steps).toHaveLength(1);
  });

  test('the holder comes from the lines kept: an older doing line is not read', () => {
    const lines = [
      line({ id: A, ago: 10 * DAY, state: 'doing', by: 'lane' }),
      line({ id: A, ago: 9 * DAY, state: 'waiting', by: 'boss' }),
    ];

    expect(flowOf(page(project(lines)), A)?.holder).toBe('boss');
    expect(flowOf(page(project(lines.slice(0, 1))), A)?.holder).toBe('lane');
  });

  test('a newest line with no statement keeps the older statement', () => {
    const at = project([
      line({ id: A, ago: 10 * DAY, state: 'waiting' }),
      line({ id: A, ago: 9 * DAY, title: 'by an older release' }),
    ]);

    expect(flowOf(page(at), A)).toMatchObject({
      state: 'waiting',
      title: 'by an older release',
    });
  });

  test('older lines under the old and the present id are lines of one flow', () => {
    const at = project([
      line({ id: 'F-1', ago: 10 * DAY, state: 'waiting' }),
      line({ id: A, ago: 9 * DAY, title: 'by an older release' }),
    ]);

    expect(page(at)).toHaveLength(1);
    expect(flowOf(page(at), A)).toMatchObject({
      state: 'waiting',
      title: 'by an older release',
    });
  });

  test('an ask older than the days shown points at the oldest line kept, not the first one', () => {
    const said = new Date(NOW - 20 * DAY).toISOString();
    const first = line({ id: A, ago: 20 * DAY, state: 'ask', saidAt: said, next: 'A or B?' });
    const last = line({ id: A, ago: 9 * DAY, state: 'ask', saidAt: said, next: 'A or B?' });
    const flow = flowOf(page(project([first, last])), A);

    expect(flow).toMatchObject({ state: 'ask', next: 'A or B?', askId: last.id });
    expect(
      flow?.events.map((event) => {
        return event.id;
      }),
    ).toEqual([last.id]);
  });

  test.each(['done', 'dropped'] as const)(
    'a %s flow is hidden, and shows closed with a new host line or a line under its old id',
    (state) => {
      const closed = line({ id: A, ago: 10 * DAY, state });

      expect(page(project([closed]))).toEqual([]);
      expect(
        flowOf(page(project([closed]), [hostLine({ id: A, ago: DAY, action: 'ci' })]), A),
      ).toMatchObject({ state, closed: true });
      expect(
        flowOf(page(project([closed, line({ type: 'commit', id: 'F-1', ago: DAY })])), A),
      ).toMatchObject({ state, closed: true });
    },
  );

  test('a flow with no stated state ages out, and an older line of it changes nothing', () => {
    const old = line({ id: A, ago: 9 * DAY });
    const recent = [line({ id: B, ago: DAY }), line({ type: 'commit', id: B, ago: 1000 })];

    expect(
      page(project([old, ...recent])).map((flow) => {
        return flow.id;
      }),
    ).toEqual([B]);

    const [flow] = page(project([line({ id: B, ago: 9 * DAY, title: 'older' }), ...recent]));

    expect(flow).toMatchObject({ state: 'doing', title: 't' });
    expect(flow?.events).toHaveLength(2);
  });
});

describe('reading older lines', () => {
  const read = (root: string) => {
    return StatedLines.read({ root, since: SINCE, key: 'ACME' });
  };

  test('of each stated flow at most two flow lines, and the newest order; nothing else', () => {
    const statement = line({ id: A, ago: 12 * DAY, state: 'todo' });
    const newest = line({ id: A, ago: 10 * DAY, title: 'by an older release' });
    const queue = line({ type: 'queue', ago: 11 * DAY, queue: [A] });
    const recent = line({ type: 'commit', id: A, ago: DAY });
    const { root } = project([
      line({ id: A, ago: 20 * DAY, state: 'todo' }),
      statement,
      newest,
      line({ type: 'queue', ago: 15 * DAY, queue: [B] }),
      queue,
      line({ type: 'commit', id: A, ago: 9 * DAY }),
      line({ id: B, ago: 9 * DAY }),
      recent,
    ]);
    const found = read(root);

    expect(
      found.events.map((event) => {
        return event.id;
      }),
    ).toEqual(
      [statement, queue, newest, recent].map((event) => {
        return event.id;
      }),
    );
    expect(found.count).toBe(1);
  });

  test('a picked line that is no line is passed over for the next one', () => {
    const good = line({ id: A, ago: 12 * DAY, state: 'waiting' });
    const { root } = project([good]);
    const bad = line({ id: A, ago: 9 * DAY, state: 'done' });

    insertRaw({ root, text: JSON.stringify({ ...bad, project: 'ACME', actor: 7 }) });

    expect(
      read(root).events.map((event) => {
        return event.id;
      }),
    ).toEqual([good.id]);
  });

  test('odd ids and long values neither throw nor keep a good line out', () => {
    const good = line({ id: A, ago: 9 * DAY, state: 'waiting' });
    const { root } = project([good]);
    const odd = ['__proto__', 'constructor', 'x'.repeat(60_000)].map((flowId, at) => {
      return JSON.stringify({ ...good, id: `odd-line-${at}`, project: 'ACME', flowId });
    });
    const protoLine = `{"id":"proto-line","project":"ACME","ts":"${good.ts}","type":"flow","actor":"a","__proto__":{"type":"flow"}}`;

    for (const text of [...odd, protoLine]) {
      insertRaw({ root, text });
    }

    expect(
      read(root).events.some((event) => {
        return event.id === good.id;
      }),
    ).toBe(true);
  });

  test('what is no event line, or is over the size of one, is refused by the database and never read', () => {
    const { root } = project([line({ id: A, ago: 9 * DAY, state: 'waiting' })]);
    const huge = JSON.stringify({ id: 'huge-line', project: 'ACME', flowId: 'x'.repeat(100_000) });

    for (const text of ['null', '[]', 'not json', huge]) {
      expect(
        () => {
          return insertRaw({ root, text });
        },
        text.slice(0, 20),
      ).toThrow();
    }

    expect(read(root).skipped).toBe(0);
  });

  test('the same events as the log reader, and its count of bad lines', () => {
    const { root } = project([line({ id: A, ago: DAY, state: 'waiting' })]);
    const odd = JSON.stringify({
      id: 'odd-event-1',
      ts: new Date(NOW - DAY).toISOString(),
      project: 'ACME',
      type: 'flow',
      actor: 'a',
    });

    insertRaw({ root, text: odd });

    const found = read(root);
    const plain = EventStore.readAll({ root, since: SINCE });

    expect(found.events).toEqual(plain.events);
    expect(found.skipped).toBe(plain.skipped);
    expect(found.skipped).toBe(1);
    expect(read(join(root, 'missing'))).toEqual({ events: [], skipped: 0, count: 0 });
  });
});

describe('one order for the page and the command line', () => {
  const lines = (): IEvent[] => {
    return [
      line({ id: A, ago: 20 * DAY, state: 'doing' }),
      line({ id: B, ago: 3 * DAY, state: 'waiting' }),
      line({ id: C, ago: 2 * DAY, state: 'todo' }),
      line({ id: 'VULZ-ACME-4', ago: 9 * DAY }),
      line({ id: 'VULZ-ACME-5', ago: DAY }),
    ];
  };

  test('the same day files give the same flows, order, numbers and states', () => {
    const at = project(lines());
    const expected = [
      [A, 'doing', 1],
      [B, 'waiting', undefined],
      [C, 'todo', 2],
      ['VULZ-ACME-5', 'doing', 3],
    ];

    expect(visible(page(at))).toEqual(expected);
    expect(visible(FlowOrder.shownOf({ root: at.root, key: 'ACME' }))).toEqual(expected);
  });

  test('a move prints the order the page then shows', () => {
    const at = project(lines());
    const moved = move(at, C, '--top');

    expect(moved.code).toBe(0);
    expect(moved.order).toBe(numbered(page(at)));
    expect(visible(page(at))[0]).toEqual([C, 'todo', 1]);
  });

  test('a commit older than the first line of a stated flow reaches neither', () => {
    const at = project([
      line({ type: 'commit', id: B, ago: 30 * DAY }),
      line({ type: 'decision', id: B, ago: 30 * DAY }),
      line({ id: A, ago: 20 * DAY, state: 'doing' }),
      line({ id: B, ago: 10 * DAY, state: 'doing' }),
    ]);
    const expected = [
      [A, 'doing', 1],
      [B, 'doing', 2],
    ];

    expect(visible(page(at))).toEqual(expected);
    expect(visible(FlowOrder.shownOf({ root: at.root, key: 'ACME' }))).toEqual(expected);
    expect(move(at, B, '--top').order).toBe(`1 ${B}, 2 ${A}`);
  });

  test('a flow closed before the days shown is reopened and moved in one command', () => {
    const at = project([
      line({ id: A, ago: 20 * DAY, state: 'doing' }),
      line({ id: B, ago: 19 * DAY, state: 'done' }),
    ]);
    const moved = move(at, B, 'doing', '--top');

    expect(moved.code).toBe(0);
    expect(moved.order).toBe(`1 ${B}, 2 ${A}`);
    expect(moved.order).toBe(numbered(page(at)));
  });

  test('older order numbers hold until the first move', () => {
    const at = project([
      line({ id: A, ago: 9 * DAY, order: 2, state: 'doing' }),
      line({ id: B, ago: 8 * DAY, order: 1, state: 'doing' }),
    ]);

    expect(visible(page(at))).toEqual([
      [B, 'doing', 1],
      [A, 'doing', 2],
    ]);
  });

  test('a flow only the host sees as merged is numbered by the command line, not by the page', () => {
    const at = project([line({ id: A, ago: 2 * DAY }), line({ id: B, ago: DAY })]);
    const merged = hostLine({ id: A, ago: 1000, action: 'merge', status: 'done' });

    expect(visible(page(at, [merged]))).toEqual([[B, 'doing', 1]]);
    expect(visible(FlowOrder.shownOf({ root: at.root, key: 'ACME' }))).toEqual([
      [A, 'doing', 1],
      [B, 'doing', 2],
    ]);
  });
});

describe('flows the order does not name go by the number in their id', () => {
  const ids = [
    'VULZ-ACME-100000000000000000000',
    'VULZ-ZED-2',
    'VULZ-ACME-99999999999999999999',
    'VULZ-ACME-10',
    'VULZ-ACME-02',
    'VULZ-ACME-2',
  ];
  const sorted = [
    'VULZ-ACME-02',
    'VULZ-ACME-2',
    'VULZ-ZED-2',
    'VULZ-ACME-10',
    'VULZ-ACME-99999999999999999999',
    'VULZ-ACME-100000000000000000000',
  ];

  const order = (events: IEvent[]) => {
    return FlowOrder.idsOf({ root: project(events).root, key: 'ACME' });
  };

  test('by number of any length, then by the id', () => {
    expect(
      order(
        ids.map((id, at) => {
          return line({ id, ago: DAY - at, state: 'todo' });
        }),
      ),
    ).toEqual(sorted);
  });

  test('older order numbers come first, and equal ones go by the same rule', () => {
    const events = [
      line({ id: 'VULZ-ACME-1', ago: DAY, state: 'todo' }),
      line({ id: 'VULZ-ACME-10', ago: 2 * DAY, state: 'todo', order: 1 }),
      line({ id: 'VULZ-ACME-9', ago: DAY, state: 'todo', order: 1 }),
    ];

    expect(order(events)).toEqual(['VULZ-ACME-9', 'VULZ-ACME-10', 'VULZ-ACME-1']);
  });
});

describe('the times a statement may carry', () => {
  const text = (said: string): string => {
    return JSON.stringify({
      id: 'i',
      ts: new Date().toISOString(),
      actor: 'a',
      type: 'flow',
      summary: 's',
      source: 'cli',
      said: { state: 'done', by: 'a', at: said },
    });
  };

  test.each(['1970-01-01T00:00:00.000Z', '9998-12-31T23:59:59.999Z'])('%s is read', (at) => {
    expect(EventLog.parse({ line: text(at) })?.said?.at).toBe(at);
  });

  const stated = (at: number) => {
    return project([
      line({ id: A, ago: DAY, state: 'waiting', saidAt: new Date(at).toISOString() }),
    ]);
  };

  test('after the last moment a change is refused and writes nothing', () => {
    const at = stated(Date.UTC(9999, 0, 1) - 1);
    const result = move(at, A, 'dropped');

    expect(result.code).toBe(2);
    expect(result.order).toContain('no later time is left');
    expect(EventStore.readAll({ root: at.root }).events).toHaveLength(1);
  });

  test('one moment earlier the change is written and read', () => {
    const at = stated(Date.UTC(9999, 0, 1) - 2);

    expect(move(at, A, 'dropped').code).toBe(0);
    expect(flowOf(FlowOrder.shownOf({ root: at.root, key: 'ACME' }), A)?.state).toBe('dropped');
  });
});
