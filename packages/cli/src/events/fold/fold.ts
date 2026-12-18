import { EventStatuses, FlowStateRules, FlowStates } from '../common/index.ts';
import type { IEvent, IFlowSaid, TFlowState } from '../common/index.ts';
import { FlowSteps } from '../flow-steps.ts';
import { FlowLineReader } from './line-reader.ts';
import { RulesShare } from './rules-share.ts';
import { FlowTokens } from './tokens.ts';
import { FlowActions, FlowFoldConstants, FlowOutcomes, FlowSources } from './constants.ts';
import type {
  IRulesShare,
  IFlowAgent,
  IFlowDecision,
  IFlowEvent,
  IFoldedFlow,
  IFlowTokens,
  TFlowItem,
} from './types.ts';

/** By time only: lines of one moment keep the order they were given in (the order of the log), which `sort` keeps. */
const byTime = (left: IFlowEvent, right: IFlowEvent): number => {
  return left.ts.localeCompare(right.ts);
};

const byText = (left: string, right: string): number => {
  return left < right ? -1 : left > right ? 1 : 0;
};

/** The digits that end a flow id, without leading zeros; none counts as 0. */
const numberIn = (id: string): string => {
  return (/-(\d+)$/.exec(id)?.[1] ?? '').replace(/^0+/, '');
};

/** By the number in the id, of any length, then by the id itself: the same on every machine and for any days shown. */
const byNumber = (left: IFoldedFlow, right: IFoldedFlow): number => {
  const first = numberIn(left.id);
  const second = numberIn(right.id);

  return first.length - second.length || byText(first, second) || byText(left.id, right.id);
};

/** The states whose flows the work order numbers. */
const NUMBERED: string[] = [FlowStates.TODO, FlowStates.DOING];

/** What the lines of a flow with no stated state say of it. */
interface ILineState {
  state: TFlowState;
  closed: boolean;
}

/** The rules that turn lines of the event log, and of GitHub, into flows with a state, a holder and attempts. Pure: no clock, no file, no network. */
export class FlowFold {
  /**
   * The lines of the event log as the page draws them, and what the session lines say of each agent. A session
   * line only moves an agent; it is not part of any flow. A line with no flow id is in `Unsorted`.
   */
  static fromLog(opts: { events: IEvent[] }): {
    events: IFlowEvent[];
    agents: Record<string, IFlowAgent>;
    /** The tokens by flow id as the lines carry it (`Unsorted` for a line with none): see `FlowTokens`. */
    tokens: Record<string, IFlowTokens>;
    rules: IRulesShare[];
    /** The newest work order the log states; absent when none does. */
    queue?: string[];
  } {
    const events: IFlowEvent[] = [];
    const agents: Record<string, IFlowAgent> = {};
    const sorted = [...opts.events].sort((left, right) => {
      return left.ts.localeCompare(right.ts);
    });

    for (const line of sorted) {
      FlowLineReader.moveAgent({ agents, line });

      const mapped = FlowLineReader.eventOf({ line });

      if (mapped !== undefined) {
        events.push(mapped);
      }
    }

    const queue = sorted.findLast((line) => {
      return line.queue !== undefined;
    })?.queue;

    return {
      events,
      agents,
      tokens: FlowTokens.of({ events: opts.events, unflowed: FlowFoldConstants.UNSORTED }),
      rules: RulesShare.of({ events: opts.events }),
      ...(queue === undefined ? {} : { queue }),
    };
  }

  /**
   * The flows of a set of lines and the last decision of each. A stated state holds over every other line: only a
   * newer statement changes it. A flow with none is read from its lines: it asks the owner while its last ask has no
   * later decision and no later progress, waits while its newest CI run or review failed and nothing was committed
   * since, and otherwise is waiting, dropped, done or being done by its last line.
   */
  static fold(opts: { events: IFlowEvent[]; owner: string; queue?: string[] }): {
    flows: IFoldedFlow[];
    decisions: Record<string, IFlowDecision>;
  } {
    const byFlow = new Map<string, IFlowEvent[]>();

    for (const event of opts.events) {
      byFlow.set(event.flowId, [...(byFlow.get(event.flowId) ?? []), event]);
    }

    const flows: IFoldedFlow[] = [];
    const decisions: Record<string, IFlowDecision> = {};

    for (const [id, lines] of byFlow) {
      // Plumbing (a session, a subagent, the harness waiting) and the lines that name the flow are carried along as
      // lines of the flow; they never move it by being there. A `flow` line sets the title and the rest of the heading,
      // the newest by time winning, and carries the stated state.
      const quiet = lines.filter((event) => {
        return event.plumbing === true || event.isTitle === true;
      });
      const core = lines.filter((event) => {
        return event.plumbing !== true && event.isTitle !== true;
      });
      const titles = [...lines].sort(byTime).filter((event) => {
        return event.isTitle === true;
      });
      const last = titles.at(-1);
      // A flow line with no steps, or no order, keeps those of the newest one before it that has them.
      const steps =
        last?.steps ??
        titles.findLast((event) => {
          return event.steps !== undefined;
        })?.steps;
      const order =
        last?.order ??
        titles.findLast((event) => {
          return event.order !== undefined;
        })?.order;
      // The reason and the next step too: a line from `vulcan event --type flow` or an earlier release can leave them out.
      const why =
        last?.why ??
        titles.findLast((event) => {
          return event.why !== undefined;
        })?.why;
      const next =
        last?.next ??
        titles.findLast((event) => {
          return event.next !== undefined;
        })?.next;
      const named =
        last === undefined
          ? undefined
          : {
              ...last,
              ...(steps === undefined ? {} : { steps }),
              ...(order === undefined ? {} : { order }),
              ...(why === undefined ? {} : { why }),
              ...(next === undefined ? {} : { next }),
            };

      const stated = FlowFold.statedOf({ lines: titles, owner: opts.owner });

      if (core.length === 0) {
        flows.push({ ...FlowFold.quietFlow({ id, lines: quiet, named }), ...stated });
        continue;
      }

      const events = FlowFold.prepare({ lines: core });
      const decision = FlowFold.lastDecision({ events });

      if (decision !== undefined) {
        decisions[id] = decision;
      }

      const flow = FlowFold.flowOf({ id, events, owner: opts.owner, titles });

      flows.push({
        ...flow,
        ...FlowFold.headingOf({ named }),
        ...(quiet.length === 0 ? {} : { events: [...flow.events, ...quiet].sort(byTime) }),
        ...stated,
      });
    }

    return { flows: FlowFold.ordered({ flows, queue: opts.queue }), decisions };
  }

  /**
   * The ids of the open flows in their work order: the order the log states, then the flows it does not name, by the
   * number in their id. With none stated, the numbers older `flow` lines gave come first. A flow that is over has no place.
   */
  static orderOf(opts: { flows: IFoldedFlow[]; queue?: string[] }): string[] {
    const open = opts.flows.filter((flow) => {
      return flow.named && !flow.closed;
    });
    const listed =
      opts.queue ??
      open
        .filter((flow) => {
          return flow.order !== undefined;
        })
        .sort((left, right) => {
          return (left.order ?? 0) - (right.order ?? 0) || byNumber(left, right);
        })
        .map((flow) => {
          return flow.id;
        });
    const known = new Set(
      open.map((flow) => {
        return flow.id;
      }),
    );
    const kept = listed.filter((id) => {
      return known.has(id);
    });
    const rest = open
      .filter((flow) => {
        return !kept.includes(flow.id);
      })
      .sort(byNumber)
      .map((flow) => {
        return flow.id;
      });

    return [...kept, ...rest];
  }

  /** Every flow with its place in the work order, and a number for those to do or being done. */
  private static ordered(opts: { flows: IFoldedFlow[]; queue?: string[] }): IFoldedFlow[] {
    const places = new Map(
      FlowFold.orderOf(opts).map((id, place) => {
        return [id, place];
      }),
    );
    const numbered = opts.flows
      .filter((flow) => {
        return places.has(flow.id) && NUMBERED.includes(flow.state);
      })
      .sort((left, right) => {
        return (places.get(left.id) ?? 0) - (places.get(right.id) ?? 0);
      })
      .map((flow) => {
        return flow.id;
      });

    return opts.flows.map(({ order: _old, ...flow }) => {
      const place = places.get(flow.id);
      const number = numbered.indexOf(flow.id) + 1;

      return {
        ...flow,
        ...(place === undefined ? {} : { place }),
        ...(number === 0 ? {} : { order: number }),
      };
    });
  }

  /**
   * What a stated state sets on its flow, over what the lines say; nothing for a flow with none. The holder is who
   * stated `doing` last, else who stated the state; a flow that asks is held by the owner, and its ask is the line
   * that states it.
   */
  private static statedOf(opts: { lines: IFlowEvent[]; owner: string }): Partial<IFoldedFlow> {
    const said = FlowSteps.newestSaid({ lines: opts.lines });

    if (said === undefined) {
      return {};
    }

    const doing = FlowSteps.newestSaid({
      lines: opts.lines.filter((line) => {
        return line.said?.state === FlowStates.DOING;
      }),
    });
    const isAsk = said.state === FlowStates.ASK;
    const asked = isAsk ? FlowFold.statingLine({ lines: opts.lines, said }) : undefined;

    return {
      said,
      state: said.state,
      closed: FlowStateRules.OF[said.state].isClosed,
      holder: isAsk ? opts.owner : (doing ?? said).by,
      askId: asked,
    };
  }

  /** The id of the first line that carries a statement: the one that made it. */
  private static statingLine(opts: { lines: IFlowEvent[]; said: IFlowSaid }): string | undefined {
    return opts.lines.find((line) => {
      return line.said?.at === opts.said.at;
    })?.id;
  }

  /** Sorts a flow's lines and gives every CI run and review its attempt. */
  private static prepare(opts: { lines: IFlowEvent[] }): IFlowEvent[] {
    const runs = new Map<string, number>();

    return [...opts.lines].sort(byTime).map((event) => {
      if (event.action !== FlowActions.CI && event.action !== FlowActions.REVIEW) {
        return event;
      }

      const key = `${event.action}:${event.check ?? ''}`;
      const attempt = event.attempt ?? (runs.get(key) ?? 0) + 1;

      runs.set(key, attempt);

      return { ...event, attempt };
    });
  }

  private static lastDecision(opts: { events: IFlowEvent[] }): IFlowDecision | undefined {
    const decided = [...opts.events].reverse().find((event) => {
      return event.action === FlowActions.DECISION;
    });
    const choice = decided?.choice;

    if (decided === undefined || choice === undefined) {
      return undefined;
    }

    return {
      choice:
        choice === EventStatuses.PARK
          ? 'later'
          : choice === EventStatuses.REJECT
            ? 'reject'
            : 'approve',
      at: decided.ts,
    };
  }

  private static flowOf(opts: {
    id: string;
    events: IFlowEvent[];
    owner: string;
    titles: IFlowEvent[];
  }): IFoldedFlow {
    const { id, events } = opts;
    // A CI line after its pull request was closed is noise.
    const closedPrs = new Map<string, string>();

    for (const event of events) {
      if (event.status === FlowOutcomes.CLOSED && event.ref?.pr !== undefined) {
        closedPrs.set(`${event.ref.repo ?? ''}#${event.ref.pr}`, event.ts);
      }
    }

    const live = events.filter((event) => {
      const at =
        event.action === FlowActions.CI && event.ref?.pr !== undefined
          ? closedPrs.get(`${event.ref.repo ?? ''}#${event.ref.pr}`)
          : undefined;

      return at === undefined || event.ts <= at;
    });
    const last = live.at(-1) ?? events[events.length - 1];
    const ask = [...events].reverse().find((event) => {
      return event.needsOwner === true;
    });
    const { state, closed } = FlowFold.stateOf({ events, live, last, ask });
    const repo = events.find((event) => {
      return event.ref?.repo !== undefined;
    })?.ref?.repo;

    return {
      id,
      title: FlowFold.titleOf({ id, events }),
      named: false,
      ...(repo === undefined ? {} : { repo }),
      state,
      closed,
      holder: FlowFold.holderOf({ events, titles: opts.titles, state, owner: opts.owner }),
      lastId: last.id,
      ...(ask === undefined ? {} : { askId: ask.id }),
      ciRuns: events.filter((event) => {
        return event.action === FlowActions.CI;
      }).length,
      reviewRounds: new Set(
        events
          .filter((event) => {
            return event.action === FlowActions.REVIEW;
          })
          .map((event) => {
            return event.attempt ?? 1;
          }),
      ).size,
      events,
    };
  }

  /** The heading a `flow` line gives: title, reason, context and next step. The newest line wins as a whole, except the steps, the order, the reason and the next step: each is the newest one stated, so a line that leaves it out keeps it. */
  private static headingOf(opts: { named: IFlowEvent | undefined }): {
    title?: string;
    named: boolean;
    why?: string;
    context?: string;
    next?: string;
    steps?: TFlowItem[];
    checks?: TFlowItem[];
    apps?: string[];
    due?: string;
    order?: number;
    tracker?: string;
  } {
    const { named } = opts;

    return named === undefined
      ? { named: false }
      : {
          title: named.summary,
          named: true,
          ...(named.why === undefined ? {} : { why: named.why }),
          ...(named.context === undefined ? {} : { context: named.context }),
          ...(named.next === undefined ? {} : { next: named.next }),
          ...(named.steps === undefined ? {} : { steps: named.steps }),
          ...(named.checks === undefined ? {} : { checks: named.checks }),
          ...(named.apps === undefined ? {} : { apps: named.apps }),
          ...(named.due === undefined ? {} : { due: named.due }),
          ...(named.order === undefined || named.order === null ? {} : { order: named.order }),
          ...(named.tracker === undefined ? {} : { tracker: named.tracker }),
        };
  }

  /**
   * A flow with no line of work: only plumbing and `flow` lines. With no stated state it is being done (a closed group
   * would hide what was just asked for), held by whoever wrote last; plumbing shows only when the page shows all
   * events, a `flow` line always.
   */
  private static quietFlow(opts: {
    id: string;
    lines: IFlowEvent[];
    named: IFlowEvent | undefined;
  }): IFoldedFlow {
    const events = [...opts.lines].sort(byTime);
    const last = events[events.length - 1];

    return {
      id: opts.id,
      title: opts.id,
      ...FlowFold.headingOf({ named: opts.named }),
      state: FlowStates.DOING,
      closed: false,
      holder: last.actor,
      lastId: last.id,
      ciRuns: 0,
      reviewRounds: 0,
      events,
    };
  }

  private static stateOf(opts: {
    events: IFlowEvent[];
    live: IFlowEvent[];
    last: IFlowEvent;
    ask: IFlowEvent | undefined;
  }): ILineState {
    const { events, live, last, ask } = opts;

    // Positions in the sorted lines, not times: an ask and its answer written in the same moment keep their order.
    if (ask !== undefined) {
      const later = events.slice(events.indexOf(ask) + 1);
      const isAnswered =
        later.some((event) => {
          return event.action === FlowActions.DECISION;
        }) ||
        later.some((event) => {
          return FlowFoldConstants.PROGRESS_ACTIONS.includes(event.action);
        }) ||
        later.some((event) => {
          return event.status === FlowOutcomes.DONE || event.status === FlowOutcomes.PARKED;
        });

      if (!isAnswered) {
        return { state: FlowStates.ASK, closed: false };
      }
    }

    // A merge or a deploy is Done until something reopens it: a commit, a fix or another pull request after it.
    const merged = events.findLastIndex((event) => {
      return (
        event.action === FlowActions.MERGE ||
        event.action === FlowActions.RELEASE ||
        event.status === FlowOutcomes.DONE
      );
    });

    if (
      merged >= 0 &&
      !events.slice(merged + 1).some((event) => {
        return FlowFold.reopens({ event });
      })
    ) {
      return { state: FlowStates.DONE, closed: true };
    }

    // A park or reject holds until work starts again after it.
    const parked = events.findLastIndex((event) => {
      return (
        event.action === FlowActions.DECISION &&
        (event.status === FlowOutcomes.PARKED || event.status === FlowOutcomes.DROPPED)
      );
    });

    if (
      parked >= 0 &&
      events.findLastIndex((event) => {
        return event.action === FlowActions.DECISION;
      }) === parked &&
      !events.slice(parked + 1).some((event) => {
        return FlowFoldConstants.PROGRESS_ACTIONS.includes(event.action);
      })
    ) {
      return {
        state:
          events[parked].status === FlowOutcomes.DROPPED ? FlowStates.DROPPED : FlowStates.WAITING,
        closed: true,
      };
    }

    if (FlowFold.isBlocked({ live })) {
      return { state: FlowStates.WAITING, closed: false };
    }

    switch (last.status) {
      case FlowOutcomes.PARKED: {
        return { state: FlowStates.WAITING, closed: true };
      }

      case FlowOutcomes.DROPPED: {
        return { state: FlowStates.DROPPED, closed: true };
      }

      case FlowOutcomes.FAIL:
      case FlowOutcomes.BLOCKED: {
        return { state: FlowStates.WAITING, closed: false };
      }

      default: {
        return { state: FlowStates.DOING, closed: false };
      }
    }
  }

  /** Work that starts again after a merge. */
  private static reopens(opts: { event: IFlowEvent }): boolean {
    const { event } = opts;

    return (
      event.action === FlowActions.COMMIT ||
      event.action === FlowActions.FIX ||
      (event.action === FlowActions.PR && event.status !== FlowOutcomes.CLOSED)
    );
  }

  /** The newest CI run or review failed and nothing was committed or merged since. */
  private static isBlocked(opts: { live: IFlowEvent[] }): boolean {
    const judged = [...opts.live].reverse().find((event) => {
      return event.action === FlowActions.CI || event.action === FlowActions.REVIEW;
    });

    if (judged === undefined || judged.status !== FlowOutcomes.FAIL) {
      return false;
    }

    return !opts.live.some((event) => {
      return (
        event.ts > judged.ts &&
        (event.action === FlowActions.COMMIT ||
          event.action === FlowActions.FIX ||
          event.action === FlowActions.MERGE ||
          event.status === FlowOutcomes.DONE)
      );
    });
  }

  /**
   * Who holds the flow. A flow that asks is held by the owner. Otherwise the lines of the agents decide, never the logins of
   * a code host; with only host lines, the writer of the newest `flow` line holds it, and with none the host's own actor.
   */
  private static holderOf(opts: {
    events: IFlowEvent[];
    titles: IFlowEvent[];
    state: TFlowState;
    owner: string;
  }): string {
    if (opts.state === FlowStates.ASK) {
      return opts.owner;
    }

    const own = opts.events.filter((event) => {
      return !FlowSources.HOSTS.has(event.source);
    });
    const writer =
      own.length === 0
        ? opts.titles.findLast((event) => {
            return !FlowSources.HOSTS.has(event.source);
          })?.actor
        : undefined;

    if (writer !== undefined) {
      return writer;
    }

    const reversed = [...(own.length === 0 ? opts.events : own)].reverse();
    const work = reversed.find((event) => {
      return FlowFoldConstants.WORK_ACTIONS.includes(event.action) && event.actor !== opts.owner;
    });
    const named = reversed.find((event) => {
      return (
        event.action === FlowActions.MSG &&
        event.to !== undefined &&
        !event.to.includes(':') &&
        event.to !== opts.owner
      );
    });

    if (named !== undefined && (work === undefined || named.ts > work.ts)) {
      return named.to ?? named.actor;
    }

    const fallback =
      work ??
      reversed.find((event) => {
        return event.actor !== FlowFoldConstants.CI_ACTOR && event.action !== FlowActions.REVIEW;
      }) ??
      reversed[0];

    return fallback.action === FlowActions.ASSIGN && fallback.to !== undefined
      ? fallback.to
      : fallback.actor;
  }

  private static titleOf(opts: { id: string; events: IFlowEvent[] }): string {
    if (opts.id === FlowFoldConstants.UNSORTED) {
      return FlowFoldConstants.UNSORTED;
    }

    const pr = opts.events.find((event) => {
      return event.action === FlowActions.PR && FlowSources.HOSTS.has(event.source);
    });

    return (pr ?? opts.events[0]).summary;
  }
}
