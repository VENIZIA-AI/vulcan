import { ConstClass } from '@venizia/ignis-helpers/common';
import type { TConstValue } from '@venizia/ignis-helpers/common';
import { BoardStates, FlowFoldConstants } from '@venizia/vulcan/board/shared';
import type { IBoardData, IFlowEvent } from '@venizia/vulcan/board/shared';
import { BoardUiConstants } from '../common/constants.ts';
import type { IFlowView } from '../common/types.ts';
import { BoardAgentInfo } from './agent-info.ts';
import { BoardTime } from './time.ts';
import { BoardView } from './view.ts';
import { BoardWork } from './work.ts';

/** The tabs of the work pane, each a set of states. */
export class BoardTabs extends ConstClass {
  static readonly RUNNING = 'running';
  static readonly PAUSED = 'paused';
  static readonly TODO = 'todo';
  static readonly DONE = 'done';
}

export type TBoardTab = TConstValue<typeof BoardTabs>;

/** The states each tab holds, and its word. */
export const TAB_STATES: Record<TBoardTab, string[]> = {
  running: [BoardStates.DOING, BoardStates.ASK],
  paused: [BoardStates.WAITING],
  todo: [BoardStates.TODO],
  done: [BoardStates.DONE, BoardStates.DROPPED],
};

export const TAB_LABELS: Record<TBoardTab, string> = {
  running: 'tab.running',
  paused: 'tab.paused',
  todo: 'tab.todo',
  done: 'tab.done',
};

/** What narrows the work list: a tab, an agent and the words of the search box. */
export interface IWorkQuery {
  tab: TBoardTab;
  agent: string | null;
  search: string;
}

/** One row of the work table, a plain record the list provider answers. */
export interface IWorkRow {
  id: string;
  state: string;
  title: string;
  holder: string;
  steps?: { done: number; total: number };
  tokens?: number;
  updated: string;
  stale: boolean;
  /** The number as the column shows it, and `full` with the repository, shown on hover. */
  pr?: { label: string; full: string; href?: string; ci: string | null };
}

/** What makes a need a risk and not a request: checks that failed, a flow its rules blocked, a flow gone quiet. */
export class NeedRisks extends ConstClass {
  static readonly RED = 'red';
  static readonly BLOCKED = 'blocked';
  static readonly STALE = 'stale';
}

export type TNeedRisk = TConstValue<typeof NeedRisks>;

/** One thing that needs the owner: a flow that asks, an open pull request whose checks passed, or a risk. */
export interface INeedRow {
  id: string;
  flow: string;
  agent: string;
  text: string;
  since: string;
  /** For a pull request: its number, and the command that merges it when it is on GitHub. */
  pr?: { n: number; repo?: string; merge?: string };
  /** Set for a flow or a pull request that needs a look though nobody asked: red checks, blocked, quiet. */
  risk?: TNeedRisk;
}

const TICKER_ACTIONS = new Set(['merge', 'release', 'msg', 'commit', 'pr', 'decision']);

const TICKER_LINES = 14;

/** The lists the panes draw from the flows: the work rows, what waits on the owner, and the latest lines. */
export class BoardLists {
  /** Whether a text holds the search words; the search is case-blind and an empty one holds everything. */
  static isMatch(opts: { search: string; texts: (string | undefined)[] }): boolean {
    const search = opts.search.trim().toLowerCase();

    return (
      search === '' ||
      opts.texts.some((text) => {
        return text?.toLowerCase().includes(search) === true;
      })
    );
  }

  /** The flows of a tab, for an agent and a search: the work list without its order. */
  static viewsOf(opts: { views: IFlowView[]; query: IWorkQuery; now: number }): IFlowView[] {
    const { query, now } = opts;

    const isInvolved = (view: IFlowView): boolean => {
      return query.agent === null || BoardView.involves({ view, name: query.agent });
    };

    // The work items: no Unsorted, done only for `DONE_DAYS`; the dropped flows come last.
    return opts.views
      .filter((view) => {
        return (
          view.flow.id !== FlowFoldConstants.UNSORTED &&
          (view.flow.state !== BoardStates.DONE ||
            BoardTime.isWithin({
              // A flow just stated done may have had no other line for long.
              iso: [view.last.ts, view.flow.said?.at ?? ''].sort().at(-1) ?? view.last.ts,
              now,
              days: BoardUiConstants.DONE_DAYS,
            })) &&
          view.flow.state !== BoardStates.DROPPED &&
          isInvolved(view)
        );
      })
      .concat(
        opts.views.filter((view) => {
          return view.flow.state === BoardStates.DROPPED && isInvolved(view);
        }),
      )
      .filter((view) => {
        return (
          TAB_STATES[query.tab].includes(view.flow.state) &&
          BoardLists.isMatch({
            search: query.search,
            texts: [view.flow.id, view.flow.title, view.holder],
          })
        );
      });
  }

  /** The rows of a tab: a flow that asks first, then the newest update. */
  static rowsOf(opts: { views: IFlowView[]; query: IWorkQuery; now: number }): IWorkRow[] {
    return BoardLists.viewsOf(opts)
      .map((view) => {
        return { view, updated: BoardWork.updatedAt({ view }) };
      })
      .sort((left, right) => {
        return (
          Number(right.view.flow.state === BoardStates.ASK) -
            Number(left.view.flow.state === BoardStates.ASK) ||
          right.updated.localeCompare(left.updated)
        );
      })
      .map(({ view, updated }) => {
        return BoardLists.rowOf({ view, updated, now: opts.now });
      });
  }

  private static rowOf(opts: { view: IFlowView; updated: string; now: number }): IWorkRow {
    const { flow } = opts.view;
    const steps = flow.steps ?? [];
    const pr = BoardAgentInfo.prsOf({ events: opts.view.evs })
      .filter((one) => {
        return !one.closed;
      })
      .at(-1);
    const tokens =
      flow.tokens === undefined
        ? undefined
        : BoardWork.readOf({ counts: flow.tokens }) + flow.tokens.output;

    return {
      id: flow.id,
      state: flow.state,
      title: flow.title,
      holder: opts.view.holder,
      ...(steps.length === 0
        ? {}
        : {
            steps: {
              done: steps.filter((step) => {
                return step.done;
              }).length,
              total: steps.length,
            },
          }),
      ...(tokens === undefined ? {} : { tokens }),
      updated: opts.updated,
      stale: BoardWork.isStale({ flow, now: opts.now }),
      ...(pr === undefined
        ? {}
        : {
            pr: {
              label: BoardAgentInfo.labelOf({ pr: { ...pr, repo: undefined } }),
              full: BoardAgentInfo.labelOf({ pr }),
              href: BoardAgentInfo.prHref({ pr }),
              ci: pr.merged ? 'merged' : pr.ci,
            },
          }),
    };
  }

  /**
   * What needs the owner, oldest first within each kind: the flows that ask, the open pull requests whose checks passed,
   * then the risks: a pull request with red checks, a flow its rules blocked, a flow quiet for `STALE_HOURS`.
   */
  static needsOf(opts: {
    views: IFlowView[];
    agent: string | null;
    search: string;
    now: number;
  }): INeedRow[] {
    const views = opts.views.filter((view) => {
      return (
        view.flow.id !== FlowFoldConstants.UNSORTED &&
        !view.flow.closed &&
        (opts.agent === null || BoardView.involves({ view, name: opts.agent }))
      );
    });
    const asks = views
      .filter((view) => {
        return view.flow.state === BoardStates.ASK;
      })
      .map((view) => {
        return {
          id: `ask:${view.flow.id}`,
          flow: view.flow.id,
          agent: view.flow.said?.by ?? view.lastAsk?.actor ?? view.holder,
          text: BoardView.askOf({ view }) ?? view.flow.title,
          since: view.lastAsk?.ts ?? view.last.ts,
        };
      });
    const merges = views.flatMap((view) => {
      return BoardAgentInfo.prsOf({ events: view.evs })
        .filter((pr) => {
          return !pr.merged && !pr.closed && pr.ci === 'pass';
        })
        .map((pr) => {
          return {
            id: `merge:${view.flow.id}:${BoardAgentInfo.labelOf({ pr })}`,
            flow: view.flow.id,
            agent: view.holder,
            text: BoardAgentInfo.labelOf({ pr }),
            since: view.last.ts,
            pr: { n: pr.n, repo: pr.repo, merge: BoardAgentInfo.mergeOf({ pr }) },
          };
        });
    });

    const reds = views.flatMap((view) => {
      return BoardAgentInfo.prsOf({ events: view.evs })
        .filter((pr) => {
          return !pr.merged && !pr.closed && pr.ci === 'fail';
        })
        .map((pr): INeedRow => {
          return {
            id: `red:${view.flow.id}:${BoardAgentInfo.labelOf({ pr })}`,
            flow: view.flow.id,
            agent: view.holder,
            text: BoardAgentInfo.labelOf({ pr }),
            since: view.last.ts,
            pr: { n: pr.n, repo: pr.repo },
            risk: NeedRisks.RED,
          };
        });
    });
    const quiet = views
      .filter((view) => {
        return view.flow.state !== BoardStates.ASK;
      })
      .flatMap((view): INeedRow[] => {
        const { flow } = view;
        const isBlocked =
          flow.state === BoardStates.WAITING && flow.said === undefined && !flow.closed;

        return isBlocked || BoardWork.isStale({ flow, now: opts.now })
          ? [
              {
                id: `${isBlocked ? 'blocked' : 'stale'}:${flow.id}`,
                flow: flow.id,
                agent: view.holder,
                text: flow.title,
                since: BoardWork.updatedAt({ view }),
                risk: isBlocked ? NeedRisks.BLOCKED : NeedRisks.STALE,
              },
            ]
          : [];
      });

    return [
      ...asks.sort(BoardLists.oldestFirst),
      ...merges.sort(BoardLists.oldestFirst),
      ...reds.sort(BoardLists.oldestFirst),
      ...quiet.sort(BoardLists.oldestFirst),
    ].filter((need) => {
      return BoardLists.isMatch({ search: opts.search, texts: [need.flow, need.text, need.agent] });
    });
  }

  /** The newest lines of note across the flows (merges, releases, messages, commits, pull requests, decisions). */
  static tickerOf(opts: {
    data: IBoardData;
    events: IFlowEvent[];
    agent: string | null;
    search: string;
  }): IFlowEvent[] {
    const holders = new Map(
      opts.data.flows.map((flow) => {
        return [flow.id, flow.holder];
      }),
    );

    return opts.events
      .filter((event) => {
        return (
          !event.plumbing &&
          TICKER_ACTIONS.has(event.action) &&
          (opts.agent === null ||
            event.actor === opts.agent ||
            holders.get(event.flowId) === opts.agent) &&
          BoardLists.isMatch({
            search: opts.search,
            texts: [event.flowId, event.summary, event.actor],
          })
        );
      })
      .sort((left, right) => {
        return BoardView.byTime(right, left);
      })
      .slice(0, TICKER_LINES);
  }

  private static oldestFirst(left: INeedRow, right: INeedRow): number {
    return left.since.localeCompare(right.since);
  }
}
