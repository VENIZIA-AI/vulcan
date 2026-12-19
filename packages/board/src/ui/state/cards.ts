import { FlowFoldConstants } from '@venizia/vulcan/board/shared';
import type { IBoardData, IFlowEvent } from '@venizia/vulcan/board/shared';
import { BoardUiConstants } from '../common/constants.ts';
import type { IAgentRow, IFlowView } from '../common/types.ts';
import { BoardAgentInfo } from './agent-info.ts';
import { BoardTime } from './time.ts';

const SENTENCE_END = /[.!?](\s|$)/;

const NOW_MAX = 140;

const RECENT_DEPLOYS = 3;

/** What a work item card says beyond the flow itself. */
export interface IItemCard {
  /** The first sentence of the next step, else the reason. */
  now: string;
  /** What a flow that waits on someone waits for: its next step, else the question asked of the owner. */
  waiting: string | undefined;
  steps: { done: number; total: number };
  checks: { done: number; total: number };
  /** The holder first, then everyone who wrote a line of the flow. */
  people: string[];
  updates: number;
  deploys: string[];
}

/** What an agent card says beyond its row. */
export interface IAgentCard {
  prs: number;
  pending: number;
  /** The messages it has not answered: who sent each, when, and its words; the newest last. */
  unanswered: { id: string; from: string; ts: string; summary: string }[];
  today: number;
  role?: string;
  /** The agent it works under, from `board.agents`. */
  lane?: string;
}

/** The facts the cards print, worked out from the flows and the lines: nothing is made up, and a fact there is none of is left out. */
export class BoardCards {
  /** The first sentence of `text`, cut at 140 characters. */
  static sentenceOf(opts: { text: string | undefined }): string {
    const text = (opts.text ?? '').trim();
    const end = SENTENCE_END.exec(text);
    const first = end === null ? text : text.slice(0, end.index + 1);

    return first.length > NOW_MAX ? `${first.slice(0, NOW_MAX - 1).trimEnd()}…` : first;
  }

  static itemOf(opts: { view: IFlowView }): IItemCard {
    const { view } = opts;
    const { flow } = view;

    const count = (items: { done: boolean }[] | undefined): { done: number; total: number } => {
      return {
        done: (items ?? []).filter((item) => {
          return item.done;
        }).length,
        total: (items ?? []).length,
      };
    };

    const who = view.evs
      .filter((event) => {
        return !event.plumbing && !BoardUiConstants.NOT_AGENTS.has(event.actor);
      })
      .map((event) => {
        return event.actor;
      });

    return {
      now: BoardCards.sentenceOf({ text: flow.next ?? flow.why }),
      waiting:
        flow.state === 'ask' || flow.state === 'waiting'
          ? (flow.next ?? view.lastAsk?.summary)
          : undefined,
      steps: count(flow.steps),
      checks: count(flow.checks),
      people: [...new Set([view.holder, ...who])],
      updates: view.evs.filter((event) => {
        return event.action === 'flow';
      }).length,
      deploys: [
        ...new Set(
          view.evs
            .filter((event) => {
              return event.action === 'release';
            })
            .map((event) => {
              return event.summary;
            }),
        ),
      ].slice(-RECENT_DEPLOYS),
    };
  }

  /** Whole days from today to the due day: negative when it is past. Local days, as a person counts them. */
  static daysLeft(opts: { due: string; now: number }): number {
    const today = new Date(opts.now);

    today.setHours(0, 0, 0, 0);

    return Math.round(
      (new Date(`${opts.due}T00:00:00`).getTime() - today.getTime()) / FlowFoldConstants.DAY_MS,
    );
  }

  static agentOf(opts: {
    data: IBoardData;
    events: IFlowEvent[];
    row: IAgentRow;
    now: number;
  }): IAgentCard {
    const { data, events, row, now } = opts;
    const mine = events.filter((event) => {
      return event.actor === row.n && !event.plumbing;
    });
    const info = BoardAgentInfo.of({ data, events, name: row.n });

    return {
      prs: info.open.length,
      pending: info.pending.length,
      unanswered: info.pending.map((waiting) => {
        return {
          id: waiting.id,
          from: BoardAgentInfo.endsOf({ message: waiting }).sender ?? '',
          ts: waiting.ts,
          summary: waiting.summary,
        };
      }),
      today: mine.filter((event) => {
        return BoardTime.isSameDay({ iso: event.ts, now });
      }).length,
      role: data.roles?.[row.n],
      lane: data.lanes?.[row.n],
    };
  }
}
