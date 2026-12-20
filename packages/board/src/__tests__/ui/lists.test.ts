import { describe, expect, test } from 'bun:test';
import type { IFlowEvent, IFoldedFlow } from '../../../../cli/src/events/fold/types.ts';
import type { IFlowView } from '../../ui/common/types.ts';
import { BoardLists, BoardTabs, TAB_STATES } from '../../ui/state/lists.ts';
import type { TBoardTab } from '../../ui/state/lists.ts';
import { BoardView } from '../../ui/state/view.ts';
import { realDayData } from '../real-day.helper.ts';
import { sampleData } from '../sample-data.helper.ts';

// Local noon of a fixed day: the day's lines run for two hours before it, and done flows count back a week from it.
const NOW = new Date(2026, 10, 3, 12).getTime();

const data = realDayData({ now: NOW });

const views = BoardView.flowsOf({ data });

const idsOf = (opts: { tab: TBoardTab; agent?: string; search?: string }): string[] => {
  return BoardLists.rowsOf({
    views,
    query: { tab: opts.tab, agent: opts.agent ?? null, search: opts.search ?? '' },
    now: NOW,
  }).map((row) => {
    return row.id;
  });
};

const HOUR = 60 * 60_000;

const at = (hoursAgo: number): string => {
  return new Date(NOW - hoursAgo * HOUR).toISOString();
};

const event = (opts: Partial<IFlowEvent> & { flowId: string; ts: string }): IFlowEvent => {
  return {
    id: `${opts.flowId}:${opts.ts}:${opts.action ?? 'commit'}`,
    action: 'commit',
    actor: 'api-lead',
    summary: 'work',
    source: 'cli',
    ...opts,
  };
};

const viewOf = (
  opts: Partial<IFoldedFlow> & { id: string; events: IFlowEvent[]; ask?: IFlowEvent },
): IFlowView => {
  const { ask, ...rest } = opts;
  const flow: IFoldedFlow = {
    title: opts.id,
    named: true,
    state: 'doing',
    closed: false,
    holder: 'api-lead',
    lastId: opts.events.at(-1)?.id ?? '',
    ciRuns: 0,
    reviewRounds: 0,
    ...rest,
  };
  const last = opts.events.at(-1) ?? event({ flowId: opts.id, ts: at(0) });

  return {
    flow,
    holder: flow.holder,
    evs: opts.events,
    last,
    ...(ask === undefined ? {} : { lastAsk: ask }),
    noWork: false,
  };
};

describe('BoardLists.rowsOf: the tabs of the work table', () => {
  test('each tab holds its states, asks first then the newest update; Unsorted and a done flow older than a week are not listed', () => {
    expect(
      BoardTabs.values().map((tab) => {
        return idsOf({ tab });
      }),
    ).toEqual([
      ['VULZ-ACME-2', 'VULZ-ACME-8', 'VULZ-ACME-1', 'VULZ-ACME-9', 'VULZ-ACME-7'],
      ['VULZ-ACME-5'],
      [],
      ['VULZ-ACME-3', 'VULZ-ACME-6', 'VULZ-ACME-4'],
    ]);

    const boardTabs = BoardTabs.values();

    for (const tab of boardTabs) {
      const rows = BoardLists.rowsOf({ views, query: { tab, agent: null, search: '' }, now: NOW });

      expect(
        rows.every((row) => {
          return TAB_STATES[tab].includes(row.state);
        }),
      ).toBe(true);
      expect(
        rows.map((row) => {
          return row.id;
        }),
      ).not.toContain('Unsorted');
    }

    expect(TAB_STATES).toEqual({
      running: ['doing', 'ask'],
      paused: ['waiting'],
      todo: ['todo'],
      done: ['done', 'dropped'],
    });
  });

  test('a flow that asks leads its tab even when another moved later; the rest are newest first', () => {
    const rows = BoardLists.rowsOf({
      views,
      query: { tab: BoardTabs.RUNNING, agent: null, search: '' },
      now: NOW,
    });
    const [first, ...rest] = rows;
    const updated = rest.map((row) => {
      return row.updated;
    });

    expect(first?.state).toBe('ask');
    expect(
      rest.some((row) => {
        return row.updated > (first?.updated ?? '');
      }),
    ).toBe(true);
    expect(updated).toEqual([...updated].sort().reverse());
  });

  test('a todo flow is in the todo tab, a dropped one in the done tab with the done ones, however old', () => {
    const own = [
      viewOf({ id: 'F-1', state: 'todo', events: [event({ flowId: 'F-1', ts: at(1) })] }),
      viewOf({
        id: 'F-2',
        state: 'dropped',
        closed: true,
        events: [event({ flowId: 'F-2', ts: at(24 * 30) })],
      }),
      viewOf({
        id: 'F-3',
        state: 'done',
        closed: true,
        events: [event({ flowId: 'F-3', ts: at(2) })],
      }),
    ];

    const tabOf = (tab: TBoardTab): string[] => {
      return BoardLists.rowsOf({
        views: own,
        query: { tab, agent: null, search: '' },
        now: NOW,
      }).map((row) => {
        return row.id;
      });
    };

    expect(BoardTabs.values().map(tabOf)).toEqual([[], [], ['F-1'], ['F-3', 'F-2']]);
  });

  test('the agent keeps the flows it holds or has a line in', () => {
    expect(
      BoardTabs.values().map((tab) => {
        return idsOf({ tab, agent: 'pnt-forge-1' });
      }),
    ).toEqual([['VULZ-ACME-9'], ['VULZ-ACME-5'], [], ['VULZ-ACME-3']]);
    // `acme-web` holds VULZ-ACME-7 and wrote lines in VULZ-ACME-2 and VULZ-ACME-8.
    expect(idsOf({ tab: BoardTabs.RUNNING, agent: 'acme-web' })).toEqual([
      'VULZ-ACME-2',
      'VULZ-ACME-8',
      'VULZ-ACME-7',
    ]);
  });

  test('the search is case-blind over the code, the title and the holder', () => {
    expect(idsOf({ tab: BoardTabs.RUNNING, search: 'LAYOUT' })).toEqual(['VULZ-ACME-2']);
    expect(idsOf({ tab: BoardTabs.RUNNING, search: 'acme-8' })).toEqual(['VULZ-ACME-8']);
    expect(idsOf({ tab: BoardTabs.RUNNING, search: 'pnt-web' })).toEqual(['VULZ-ACME-8']);
    expect(idsOf({ tab: BoardTabs.RUNNING, search: '  ' })).toHaveLength(5);
    expect(idsOf({ tab: BoardTabs.DONE, search: 'layout' })).toEqual([]);
  });
});

describe('BoardLists.needsOf: what waits on the owner', () => {
  const asked = (opts: {
    id: string;
    hoursAgo: number;
    actor: string;
    closed?: boolean;
  }): IFlowView => {
    const ask = event({
      flowId: opts.id,
      ts: at(opts.hoursAgo),
      action: 'note',
      actor: opts.actor,
      summary: `which way for ${opts.id}?`,
      needsOwner: true,
    });

    return viewOf({
      id: opts.id,
      state: 'ask',
      closed: opts.closed === true,
      holder: 'Ana',
      events: [ask],
      ask,
    });
  };

  const pulled = (opts: {
    id: string;
    hoursAgo: number;
    pr: number;
    ci: string;
    merged?: boolean;
  }) => {
    const ref = { repo: 'acme/api', pr: opts.pr };
    const events = [
      event({ flowId: opts.id, ts: at(opts.hoursAgo + 1), action: 'pr', ref }),
      event({ flowId: opts.id, ts: at(opts.hoursAgo + 0.5), action: 'ci', status: opts.ci, ref }),
      ...(opts.merged === true
        ? [event({ flowId: opts.id, ts: at(opts.hoursAgo), action: 'merge', ref })]
        : [event({ flowId: opts.id, ts: at(opts.hoursAgo), summary: 'more work' })]),
    ];

    return viewOf({ id: opts.id, events });
  };

  const own = [
    asked({ id: 'F-1', hoursAgo: 1, actor: 'web-lead' }),
    pulled({ id: 'F-2', hoursAgo: 2, pr: 7, ci: 'pass' }),
    pulled({ id: 'F-3', hoursAgo: 9, pr: 9, ci: 'pass' }),
    pulled({ id: 'F-4', hoursAgo: 3, pr: 11, ci: 'fail' }),
    pulled({ id: 'F-5', hoursAgo: 4, pr: 12, ci: 'pass', merged: true }),
    asked({ id: 'F-6', hoursAgo: 5, actor: 'api-lead' }),
    asked({ id: 'F-7', hoursAgo: 6, actor: 'api-lead', closed: true }),
    asked({ id: 'Unsorted', hoursAgo: 7, actor: 'api-lead' }),
    viewOf({
      id: 'F-8',
      state: 'waiting',
      holder: 'Ana',
      events: [event({ flowId: 'F-8', ts: at(0.5) })],
    }),
    viewOf({
      id: 'F-9',
      state: 'doing',
      holder: 'Ana',
      steps: [{ text: 'last step', done: false }],
      events: [event({ flowId: 'F-9', ts: at(5) })],
    }),
    viewOf({
      id: 'F-10',
      state: 'doing',
      holder: 'Ana',
      steps: [{ text: 'last step', done: false }],
      events: [event({ flowId: 'F-10', ts: at(1) })],
    }),
  ];

  const needs = (opts: { agent?: string; search?: string } = {}) => {
    return BoardLists.needsOf({
      views: own,
      agent: opts.agent ?? null,
      search: opts.search ?? '',
      now: NOW,
    });
  };

  test('each flow that asks, oldest first, then each open pull request whose checks passed, then the risks', () => {
    expect(
      needs().map((need) => {
        return need.id;
      }),
    ).toEqual([
      'ask:F-6',
      'ask:F-1',
      'merge:F-3:acme/api#9',
      'merge:F-2:acme/api#7',
      'red:F-4:acme/api#11',
      'stale:F-9',
      'blocked:F-8',
    ]);
    expect(
      needs().filter((need) => {
        return need.risk !== undefined;
      }),
    ).toMatchObject([
      { risk: 'red', pr: { n: 11, repo: 'acme/api' } },
      { risk: 'stale', text: 'F-9' },
      { risk: 'blocked', text: 'F-8' },
    ]);
    expect(
      needs().find((need) => {
        return need.id === 'red:F-4:acme/api#11';
      })?.pr?.merge,
    ).toBeUndefined();
    expect(needs()[0]).toMatchObject({
      flow: 'F-6',
      agent: 'api-lead',
      text: 'which way for F-6?',
      since: at(5),
    });
    expect(needs()[3]).toMatchObject({ text: 'acme/api#7', pr: { n: 7, repo: 'acme/api' } });
  });

  test('the agent and the search narrow it', () => {
    expect(
      needs({ agent: 'web-lead' }).map((need) => {
        return need.id;
      }),
    ).toEqual(['ask:F-1']);
    expect(
      needs({ search: 'API#9' }).map((need) => {
        return need.id;
      }),
    ).toEqual(['merge:F-3:acme/api#9']);
    expect(
      needs({ search: 'F-6' }).map((need) => {
        return need.id;
      }),
    ).toEqual(['ask:F-6']);
  });

  test('the real day has its one question and no pull request ready to merge', () => {
    expect(
      BoardLists.needsOf({ views, agent: null, search: '', now: NOW }).map((need) => {
        return need.id;
      }),
    ).toEqual(['ask:VULZ-ACME-2']);
  });
});

describe('BoardLists.tickerOf: what just happened', () => {
  const KEPT = ['merge', 'release', 'msg', 'commit', 'pr', 'decision'];

  test('only merges, releases, messages, commits, pull requests and decisions, never plumbing, newest first', () => {
    const sample = sampleData();
    const events = BoardView.eventsOf({ data: sample });
    const newest =
      events
        .map((one) => {
          return one.ts;
        })
        .sort()
        .at(-1) ?? '';
    const later = new Date(Date.parse(newest) + 60_000).toISOString();
    const note = event({ flowId: 'F-1', ts: later, action: 'note', id: 'note' });
    const plumbing = event({
      flowId: 'F-1',
      ts: later,
      action: 'msg',
      id: 'plumbing',
      plumbing: true,
    });
    const ticker = BoardLists.tickerOf({
      data: sample,
      events: [...events, note, plumbing],
      agent: null,
      search: '',
    });
    const times = ticker.map((one) => {
      return one.ts;
    });

    expect(ticker.length).toBeGreaterThan(0);
    expect(
      ticker.every((one) => {
        return KEPT.includes(one.action) && !one.plumbing;
      }),
    ).toBe(true);
    expect(
      ticker.map((one) => {
        return one.id;
      }),
    ).not.toContain('note');
    expect(
      ticker.map((one) => {
        return one.id;
      }),
    ).not.toContain('plumbing');
    expect(times).toEqual([...times].sort().reverse());
  });

  test('at most fourteen lines, the newest ones', () => {
    const events = BoardView.eventsOf({ data });
    const kept = events
      .filter((one) => {
        return KEPT.includes(one.action) && !one.plumbing;
      })
      .map((one) => {
        return one.ts;
      })
      .sort()
      .reverse();
    const ticker = BoardLists.tickerOf({ data, events, agent: null, search: '' });

    expect(kept.length).toBeGreaterThan(14);
    expect(ticker).toHaveLength(14);
    expect(
      ticker.map((one) => {
        return one.ts;
      }),
    ).toEqual(kept.slice(0, 14));
  });

  test('the agent keeps its own lines and the lines of the flows it holds; the search narrows them', () => {
    const events = BoardView.eventsOf({ data });
    const holders = new Map(
      data.flows.map((flow) => {
        return [flow.id, flow.holder];
      }),
    );
    const mine = BoardLists.tickerOf({ data, events, agent: 'acme-api', search: '' });

    expect(mine.length).toBeGreaterThan(0);
    expect(
      mine.every((one) => {
        return one.actor === 'acme-api' || holders.get(one.flowId) === 'acme-api';
      }),
    ).toBe(true);
    expect(
      mine.some((one) => {
        return one.actor !== 'acme-api';
      }),
    ).toBe(true);

    const found = BoardLists.tickerOf({ data, events, agent: null, search: 'VULZ-ACME-6' });

    expect(found.length).toBeGreaterThan(0);
    expect(
      found.every((one) => {
        return one.flowId === 'VULZ-ACME-6' || /VULZ-ACME-6/i.test(one.summary);
      }),
    ).toBe(true);
  });
});
