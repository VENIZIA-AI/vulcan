import { describe, expect, test } from 'bun:test';
import { BoardLists, BoardTabs } from '../../ui/state/lists.ts';
import type { IWorkQuery, TBoardTab } from '../../ui/state/lists.ts';
import { BoardWork } from '../../ui/state/work.ts';
import { EventLog } from '../../../../cli/src/events/index.ts';
import type { IEvent, TFlowState } from '../../../../cli/src/events/index.ts';
import { FlowFold } from '../../../../cli/src/events/fold/fold.ts';

const ID = 'VULZ-ACME-1';

const DAY = 24 * 60 * 60 * 1000;

const stated = (state: TFlowState, at: number) => {
  return {
    state,
    by: 'a',
    at: new Date(at).toISOString(),
  };
};

describe('the page', () => {
  test('a flow just stated done is in the done tab, however quiet it was', () => {
    const now = Date.now();
    const commit = EventLog.build({
      type: 'commit',
      summary: 'c',
      actor: 'a',
      source: 'cli',
      flowId: ID,
      now: now - 18 * DAY,
    });
    const [read] = FlowFold.fold({
      events: FlowFold.fromLog({ events: [commit] }).events,
      owner: 'o',
    }).flows;

    if (read === undefined) {
      throw new Error('no flow');
    }

    const flow = { ...read, state: 'done' as const, closed: true, said: stated('done', now) };
    const [first] = flow.events;
    const views =
      first === undefined
        ? []
        : [{ flow, holder: 'a', evs: flow.events, last: first, noWork: false }];
    const query: IWorkQuery = { tab: BoardTabs.DONE, agent: null, search: '' };

    expect(BoardLists.viewsOf({ views, query, now })).toHaveLength(1);
  });
});

describe('the page words of a flow', () => {
  const NOW = Date.now();

  const flowOf = (lines: IEvent[]) => {
    const [flow] = FlowFold.fold({
      events: FlowFold.fromLog({ events: lines }).events,
      owner: 'o',
    }).flows;

    if (flow === undefined) {
      throw new Error('no flow');
    }

    return flow;
  };

  const line = (opts: { state: TFlowState; steps?: IEvent['steps'] }) => {
    return EventLog.build({
      type: 'flow',
      summary: 't',
      actor: 'a',
      source: 'cli',
      flowId: ID,
      said: stated(opts.state, NOW - 60_000),
      ...(opts.steps === undefined ? {} : { steps: opts.steps }),
    });
  };

  test('the current step is the first open one; who stated the state and how long ago', () => {
    const flow = flowOf([
      line({
        state: 'doing',
        steps: [
          { text: 'one', done: true },
          { text: 'two', done: false },
        ],
      }),
    ]);

    expect(BoardWork.stepOf({ flow })).toEqual({ at: 2, text: '2/2: two' });
    expect(
      BoardWork.saidNote({
        flow,
        now: NOW,
        t: (key) => {
          return key;
        },
      }),
    ).toBe('a · 1 phút');
  });

  test('a dropped flow is listed in the done tab only', () => {
    const flow = flowOf([line({ state: 'dropped' })]);
    const [last] = flow.events;
    const views =
      last === undefined ? [] : [{ flow, holder: 'a', evs: flow.events, last, noWork: false }];

    const listed = (tab: TBoardTab) => {
      return BoardLists.viewsOf({ views, query: { tab, agent: null, search: '' }, now: NOW })
        .length;
    };

    expect(BoardTabs.values().map(listed)).toEqual([0, 0, 0, 1]);
    expect(BoardTabs.values()).toEqual(['running', 'paused', 'todo', 'done']);
  });
});
