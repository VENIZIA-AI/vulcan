import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { EventLog, EventStore, FlowState, FlowSteps, VulzLogger } from '../../events/index.ts';
import type { IEvent, TFlowState } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(30_000);

const A = 'VULZ-ACME-1';

const BEFORE_RANGE = '1969-12-31T23:59:59.999Z';

const NOW = Date.now();

const ago = (minutes: number): string => {
  return new Date(NOW - minutes * 60_000).toISOString();
};

const text = (opts: { id: string; ts: string; state: string; at: string; by?: string }): string => {
  return JSON.stringify({
    id: opts.id,
    ts: opts.ts,
    actor: 'a',
    type: 'flow',
    summary: 's',
    source: 'cli',
    flowId: A,
    said: { state: opts.state, by: opts.by ?? 'a', at: opts.at },
  });
};

const read = (lines: string[]): IEvent[] => {
  return lines.flatMap((line) => {
    return EventLog.parse({ line }) ?? [];
  });
};

const isOver = (lines: string[]): boolean => {
  return FlowState.isOver({ events: read(lines), flowId: A, key: 'ACME' });
};

/** Lines in log order, ten minutes apart, each with its statement. */
const logOf = (...said: [TFlowState, string?][]): string[] => {
  return said.map(([state, at], index) => {
    const ts = ago(60 - index * 10);

    return text({ id: `e${index}`, ts, state, at: at ?? ts });
  });
};

describe('a statement with a time out of range may refuse a commit, never open one', () => {
  test.each([
    '1969-12-31T23:59:59.998Z',
    BEFORE_RANGE,
    '9999-01-01T00:00:00.000Z',
    '+010000-01-01T00:00:00.000Z',
    '+275760-09-13T00:00:00.000Z',
    '-000001-01-01T00:00:00.000Z',
  ])('%s is read just before the range, with its state and its author', (at) => {
    const [event] = read([text({ id: 'i', ts: ago(1), state: 'done', at, by: 'lane' })]);

    expect(event?.said).toEqual({ state: 'done', by: 'lane', at: BEFORE_RANGE });
  });

  test.each([
    ['done', 'soon'],
    ['running', '+010000-01-01T00:00:00.000Z'],
    ['running', ago(1)],
  ])('state %s at %s is no statement', (state, at) => {
    const [event] = read([text({ id: 'i', ts: ago(1), state, at })]);

    expect(event?.id).toBe('i');
    expect(event?.said).toBeUndefined();
  });

  test('a flow whose only statement is done at 9999 is over', () => {
    expect(isOver(logOf(['done', '9999-06-01T00:00:00.000Z']))).toBe(true);
  });

  test('doing, then done with a bad time: doing holds', () => {
    expect(isOver(logOf(['doing'], ['done', '+010000-01-01T00:00:00.000Z']))).toBe(false);
  });

  test('done with a bad time, then doing said now: doing holds', () => {
    expect(isOver(logOf(['done', '9999-06-01T00:00:00.000Z'], ['doing']))).toBe(false);
  });

  test('a valid doing, then done with year 9999 after it: doing holds', () => {
    expect(isOver(logOf(['doing'], ['done', '9999-06-01T00:00:00.000Z']))).toBe(false);
  });

  test('a bad todo repeated after a valid doing does not become newer', () => {
    const bad = '+010000-01-01T00:00:00.000Z';

    expect(isOver(logOf(['todo', bad], ['doing'], ['todo', bad]))).toBe(false);
  });

  test('a bad statement on a line with a bad time of its own still holds alone', () => {
    const at = '9999-06-01T00:00:00.000Z';

    expect(isOver([text({ id: 'e', ts: at, state: 'done', at })])).toBe(true);
  });

  test.each(['1970-01-01T00:00:00.000Z', '9998-12-31T23:59:59.999Z'])(
    'a valid statement at %s wins over a bad one, in both line orders',
    (valid) => {
      const real = text({ id: 'r', ts: ago(30), state: 'doing', at: valid });

      for (const bad of ['1969-01-01T00:00:00.000Z', '+010000-01-01T00:00:00.000Z']) {
        const other = text({ id: 'b', ts: ago(20), state: 'done', at: bad });

        expect(isOver([real, other])).toBe(false);
        expect(isOver([other, real])).toBe(false);
      }
    },
  );

  test('two valid statements of one moment: the later line holds', () => {
    const at = ago(30);

    expect(isOver(logOf(['doing', at], ['done', at]))).toBe(true);
    expect(isOver(logOf(['done', at], ['doing', at]))).toBe(false);
  });

  test('of two bad statements that refuse, the later line holds', () => {
    const lines = logOf(
      ['done', '+010000-01-01T00:00:00.000Z'],
      ['waiting', '9999-06-01T00:00:00.000Z'],
    );

    expect(FlowSteps.newestSaid({ lines: read(lines) })?.state).toBe('waiting');
  });

  test('a later line copies it as it is, and flow set states a valid time after it', () => {
    const root = createProject({
      files: {
        '.agents/local/vulcan.manifest.json': JSON.stringify({
          project: { key: 'ACME' },
          events: { log: true },
        }),
      },
    });

    const saidOf = () => {
      return FlowSteps.lastLine({
        events: EventStore.readAll({ root }).events,
        flowId: A,
        key: 'ACME',
      })?.said;
    };

    const run = (...args: string[]) => {
      return runCli({
        args: ['flow', 'set', A, ...args],
        cwd: root,
        env: { ...hermeticEnv(), VULCAN_ACTOR: 'a' },
      }).code;
    };

    const [bad] = read([
      text({ id: 'bad-line', ts: ago(5), state: 'waiting', at: '+010000-01-01T00:00:00.000Z' }),
    ]);

    if (bad === undefined) {
      throw new Error('the line was not read');
    }

    VulzLogger.commit({ source: 'cli', root, events: [bad] });
    expect(run('--title', 'New')).toBe(0);
    expect(saidOf()).toEqual({ state: 'waiting', by: 'a', at: BEFORE_RANGE });
    expect(run('doing')).toBe(0);
    expect(saidOf()?.state).toBe('doing');
    expect(Date.parse(saidOf()?.at ?? '')).toBeGreaterThanOrEqual(NOW);
  });
});

const BAD = '+010000-01-01T00:00:00.000Z';

const LATE = '9999-06-01T00:00:00.000Z';

const flowText = (opts: {
  id: string;
  minutes: number;
  said?: [TFlowState, string?];
  flowId?: string;
}): string => {
  const ts = ago(opts.minutes);

  return JSON.stringify({
    id: opts.id,
    ts,
    actor: 'a',
    type: 'flow',
    summary: 's',
    source: 'cli',
    flowId: opts.flowId ?? A,
    session: 's1',
    steps: [{ text: 'one', done: false }],
    ...(opts.said === undefined
      ? {}
      : { said: { state: opts.said[0], by: 'a', at: opts.said[1] ?? ts } }),
  });
};

const other = (opts: { minutes: number; type: 'decision' | 'pr'; flowId?: string }): string => {
  return JSON.stringify({
    id: `${opts.type}${opts.minutes}${opts.flowId ?? ''}`,
    ts: ago(opts.minutes),
    actor: 'a',
    type: opts.type,
    summary: 's',
    source: 'cli',
    flowId: opts.flowId ?? A,
    ...(opts.type === 'decision' ? { status: 'park' } : { ref: 'merged:3' }),
  });
};

const park = (minutes: number, flowId?: string): string => {
  return other({ minutes, type: 'decision', ...(flowId === undefined ? {} : { flowId }) });
};

describe('a statement with a bad time, by its state', () => {
  test.each([
    ['todo', true],
    ['waiting', true],
    ['done', true],
    ['dropped', true],
    ['doing', false],
    ['ask', false],
  ] as const)('%s alone: kept %s', (state, isKept) => {
    for (const at of [BAD, LATE, '1969-01-01T00:00:00.000Z']) {
      const lines = [flowText({ id: 'e', minutes: 30, said: [state, at] })];
      const [event] = read(lines);

      expect(event?.said?.at).toBe(isKept ? BEFORE_RANGE : undefined);
      expect(event?.steps).toEqual([{ text: 'one', done: false }]);
      expect(event?.summary).toBe('s');
      expect(isOver(lines)).toBe(isKept);
    }
  });

  test.each(['ask', 'doing'] as const)(
    'the two cases of the run: a bad %s with a parked flow refuses',
    (state) => {
      const stated = flowText({ id: 'e', minutes: 30, said: [state, BAD] });

      expect(isOver([stated, park(20)])).toBe(true);
      expect(isOver([park(40), stated])).toBe(true);
    },
  );

  test.each(['ask', 'doing'] as const)('control: a valid %s holds over a park', (state) => {
    expect(isOver([flowText({ id: 'e', minutes: 30, said: [state] }), park(20)])).toBe(false);
  });

  test.each(['ask', 'doing'] as const)('a bad %s opens nothing, in any mix', (state) => {
    const open = (id: string, minutes: number, at = BAD) => {
      return flowText({ id, minutes, said: [state, at] });
    };

    const done = (id: string, minutes: number, at?: string) => {
      return flowText({
        id,
        minutes,
        said: ['done', ...(at === undefined ? [] : [at])] as [TFlowState, string?],
      });
    };

    // With a valid statement that refuses, in both line orders.
    expect(isOver([done('v', 40), open('b', 30)])).toBe(true);
    expect(isOver([open('b', 40), done('v', 30)])).toBe(true);
    // With a bad statement that refuses, in both line orders.
    expect(isOver([done('r', 40, LATE), open('b', 30)])).toBe(true);
    expect(isOver([open('b', 40), done('r', 30, LATE)])).toBe(true);
    // A flow the old rules show as merged, or parked; and a line that copies the statement.
    expect(isOver([other({ minutes: 40, type: 'pr' }), open('b', 30)])).toBe(true);
    expect(isOver([open('b', 40), park(30), open('copy', 20)])).toBe(true);
    // With nothing else the lines decide, and they show it as open.
    expect(isOver([open('b', 40), open('c', 30, LATE)])).toBe(false);
  });

  test('a bad ask of one flow does not change which other flow of the session is picked', () => {
    const lines = [
      flowText({ id: 'v', minutes: 50, said: ['doing'], flowId: 'VULZ-ACME-2' }),
      flowText({ id: 'b', minutes: 30, said: ['ask', BAD] }),
      park(20),
    ];
    const events = read(lines).sort((left, right) => {
      return left.ts.localeCompare(right.ts);
    });
    const picked = FlowSteps.lastOpenedBy({
      events,
      session: 's1',
      isOver: (flowId) => {
        return FlowState.isOver({ events, flowId, key: 'ACME' });
      },
    });

    expect(picked).toBe('VULZ-ACME-2');
  });

  test('a bad ask is not shown as asking, and an older valid ask stays until a valid answer', () => {
    const stateOf = (lines: string[]) => {
      return FlowSteps.newestSaid({ lines: read(lines) })?.state;
    };

    expect(stateOf([flowText({ id: 'b', minutes: 30, said: ['ask', BAD] })])).toBeUndefined();
    expect(
      stateOf([
        flowText({ id: 'v', minutes: 40, said: ['ask'] }),
        flowText({ id: 'b', minutes: 30, said: ['doing', BAD] }),
      ]),
    ).toBe('ask');
  });
});
