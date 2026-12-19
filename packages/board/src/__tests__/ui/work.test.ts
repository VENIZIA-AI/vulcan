import { describe, expect, test } from 'bun:test';
import type { IFlowEvent, IFoldedFlow } from '../../../../cli/src/events/fold/types.ts';
import { BoardUiConstants } from '../../ui/common/constants.ts';
import type { IFlowView } from '../../ui/common/types.ts';
import { BoardLists, BoardTabs } from '../../ui/state/lists.ts';
import type { TBoardTab } from '../../ui/state/lists.ts';
import { BoardWork } from '../../ui/state/work.ts';

const NOW = Date.parse('2026-11-23T12:00:00.000Z');

const HOUR = 60 * 60_000;

const at = (hoursAgo: number): string => {
  return new Date(NOW - hoursAgo * HOUR).toISOString();
};

const event = (opts: Partial<IFlowEvent> & { ts: string }): IFlowEvent => {
  return {
    id: `${opts.ts}:${opts.action ?? 'commit'}`,
    flowId: 'F-1',
    action: 'commit',
    actor: 'api-lead',
    summary: 'work',
    source: 'cli',
    ...opts,
  };
};

const flowOf = (opts: Partial<IFoldedFlow> & { id: string; events: IFlowEvent[] }): IFoldedFlow => {
  return {
    title: opts.id,
    named: true,
    state: 'doing',
    closed: false,
    holder: 'api-lead',
    lastId: opts.events.at(-1)?.id ?? '',
    ciRuns: 0,
    reviewRounds: 0,
    steps: [
      { text: 'one', done: true },
      { text: 'two', done: false },
    ],
    ...opts,
  };
};

const viewOf = (flow: IFoldedFlow): IFlowView => {
  return {
    flow,
    holder: flow.holder,
    evs: flow.events,
    last: flow.events.at(-1) ?? event({ ts: at(0) }),
    noWork: false,
  };
};

/** The ids of a tab of the work table, in its order. */
const tabOf = (opts: { views: IFlowView[]; tab: TBoardTab; agent?: string }): string[] => {
  return BoardLists.rowsOf({
    views: opts.views,
    query: { tab: opts.tab, agent: opts.agent ?? null, search: '' },
    now: NOW,
  }).map((row) => {
    return row.id;
  });
};

describe('BoardWork.isStale: a flow with an open step and no line for two hours', () => {
  test('the limit is a named constant of two hours', () => {
    expect(BoardUiConstants.STALE_HOURS).toBe(2);
  });

  test('stale from two hours on, not before', () => {
    const old = flowOf({ id: 'F-1', events: [event({ ts: at(2) })] });
    const fresh = flowOf({ id: 'F-1', events: [event({ ts: at(1.9) })] });

    expect(BoardWork.isStale({ flow: old, now: NOW })).toBe(true);
    expect(BoardWork.isStale({ flow: fresh, now: NOW })).toBe(false);
  });

  test('not stale with every step done, with no steps, when it waits on the owner or when it is over', () => {
    const events = [event({ ts: at(5) })];

    expect(
      BoardWork.isStale({
        flow: flowOf({ id: 'F-1', events, steps: [{ text: 'one', done: true }] }),
        now: NOW,
      }),
    ).toBe(false);
    expect(
      BoardWork.isStale({ flow: flowOf({ id: 'F-1', events, steps: undefined }), now: NOW }),
    ).toBe(false);
    expect(
      BoardWork.isStale({
        flow: flowOf({ id: 'F-1', events, state: 'done', closed: true }),
        now: NOW,
      }),
    ).toBe(false);
    expect(
      BoardWork.isStale({
        flow: flowOf({ id: 'F-1', events, state: 'waiting', closed: true }),
        now: NOW,
      }),
    ).toBe(false);
    expect(BoardWork.isStale({ flow: flowOf({ id: 'F-1', events, state: 'ask' }), now: NOW })).toBe(
      false,
    );
    expect(
      BoardWork.isStale({ flow: flowOf({ id: 'F-1', events, state: 'waiting' }), now: NOW }),
    ).toBe(true);
  });

  test('a step ticked on the flow line counts as a line; plumbing does not', () => {
    const work = event({ ts: at(5) });
    const ticked = flowOf({
      id: 'F-1',
      events: [work, event({ ts: at(0.5), action: 'flow', isTitle: true })],
    });
    const plumbing = flowOf({
      id: 'F-1',
      events: [work, event({ ts: at(0.5), action: 'agent', plumbing: true })],
    });

    expect(BoardWork.lastAt({ flow: ticked })).toBe(at(0.5));
    expect(BoardWork.isStale({ flow: ticked, now: NOW })).toBe(false);
    expect(BoardWork.lastAt({ flow: plumbing })).toBe(at(5));
    expect(BoardWork.isStale({ flow: plumbing, now: NOW })).toBe(true);
  });
});

describe('the work table order', () => {
  const views = [
    viewOf(flowOf({ id: 'F-2', title: 'Beta', events: [event({ ts: at(1) })], due: '2026-11-30' })),
    viewOf(flowOf({ id: 'F-10', title: 'alpha', state: 'ask', events: [event({ ts: at(3) })] })),
    viewOf(
      flowOf({ id: 'F-3', title: 'Gamma', events: [event({ ts: at(0.2) })], due: '2026-11-25' }),
    ),
  ];

  test('by default: needs you first, then the latest update first', () => {
    expect(tabOf({ views, tab: BoardTabs.RUNNING })).toEqual(['F-10', 'F-3', 'F-2']);
  });

  test('within a tab: needs you first, then the latest update; the work order does not move a row, and a parked or done flow is in its own tab', () => {
    const ordered = [
      viewOf(flowOf({ id: 'F-1', order: 2, place: 2, events: [event({ ts: at(5) })] })),
      viewOf(flowOf({ id: 'F-2', events: [event({ ts: at(1) })] })),
      viewOf(
        flowOf({
          id: 'F-3',
          order: 1,
          state: 'waiting',
          closed: true,
          events: [event({ ts: at(1) })],
        }),
      ),
      viewOf(flowOf({ id: 'F-4', order: 1, place: 1, events: [event({ ts: at(9) })] })),
      viewOf(flowOf({ id: 'F-5', order: 1, place: 1, events: [event({ ts: at(2) })] })),
      viewOf(flowOf({ id: 'F-6', state: 'ask', events: [event({ ts: at(8) })] })),
      viewOf(
        flowOf({
          id: 'F-7',
          order: 9,
          state: 'done',
          closed: true,
          events: [event({ ts: at(1) })],
        }),
      ),
    ];

    expect(tabOf({ views: ordered, tab: BoardTabs.RUNNING })).toEqual([
      'F-6',
      'F-2',
      'F-5',
      'F-1',
      'F-4',
    ]);
    expect(tabOf({ views: ordered, tab: BoardTabs.PAUSED })).toEqual(['F-3']);
    expect(tabOf({ views: ordered, tab: BoardTabs.DONE })).toEqual(['F-7']);
  });
});

describe('BoardWork: tokens', () => {
  test('read is input, cache reads and cache writes', () => {
    expect(
      BoardWork.readOf({ counts: { input: 1, output: 2, cacheRead: 30, cacheWrite: 400 } }),
    ).toBe(431);
    expect(BoardWork.readOf({ counts: { input: 0, output: 5, cacheRead: 0, cacheWrite: 0 } })).toBe(
      0,
    );
    expect(
      BoardWork.cacheShareOf({ counts: { input: 0, output: 5, cacheRead: 0, cacheWrite: 0 } }),
    ).toBeUndefined();
  });
});

describe('the work tabs: one set for every tab, then the agent', () => {
  const views = [
    viewOf(flowOf({ id: 'F-1', repo: 'shop/api', events: [event({ ts: at(3) })] })),
    viewOf(
      flowOf({
        id: 'F-2',
        repo: 'shop/web',
        state: 'waiting',
        holder: 'web-lead',
        events: [event({ ts: at(0.5), actor: 'web-lead', flowId: 'F-2' })],
      }),
    ),
    viewOf(flowOf({ id: 'F-3', state: 'done', closed: true, events: [event({ ts: at(24 * 8) })] })),
    viewOf(flowOf({ id: 'Unsorted', events: [event({ ts: at(1) })] })),
  ];

  test('no Unsorted, and Done only for the last week', () => {
    expect(
      BoardTabs.values().map((tab) => {
        return tabOf({ views, tab });
      }),
    ).toEqual([['F-1'], ['F-2'], [], []]);
  });

  test('by agent: the flows it holds or has a line in', () => {
    expect(
      BoardTabs.values().map((tab) => {
        return tabOf({ views, tab, agent: 'web-lead' });
      }),
    ).toEqual([[], ['F-2'], [], []]);
    expect(
      BoardTabs.values().map((tab) => {
        return tabOf({ views, tab, agent: 'api-lead' });
      }),
    ).toEqual([['F-1'], [], [], []]);
  });
});

describe('BoardWork: when a flow was updated', () => {
  test('a flow of plumbing only is updated at its last line, never at nothing', () => {
    const quiet = viewOf(
      flowOf({ id: 'F-9', events: [event({ ts: at(1), action: 'agent', plumbing: true })] }),
    );

    expect(BoardWork.lastAt({ flow: quiet.flow })).toBe('');
    expect(BoardWork.updatedAt({ view: quiet })).toBe(at(1));
  });
});

describe('the current step of a numbered flow', () => {
  test('shows its number, its text and its place among the steps', () => {
    const flow = flowOf({
      id: 'F-1',
      events: [event({ ts: at(0) })],
      steps: [
        { text: 'Token', done: true, n: 1 },
        { text: 'Docs', done: false, n: 4 },
      ],
    });

    expect(BoardWork.stepOf({ flow })).toEqual({ at: 2, text: '4: Docs (2/2)' });
  });
});
