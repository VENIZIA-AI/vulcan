import { EventConstants, EventTypes } from './common/index.ts';
import type { IEvent, IEventItem, IFlowSaid } from './common/index.ts';
import { EventFlow } from './flow.ts';
import { FlowAliases } from './flow-aliases.ts';
import { FlowId } from './flow-id.ts';
import { EventLog } from './log.ts';

/**
 * The steps of a flow, changed without restating its lists. A flow line is whole (the newest wins and a field left
 * out is dropped), so a change to one step is a copy of the last flow line with the new steps; the log format stays.
 */
export class FlowSteps {
  /**
   * The newest `flow` line of the flow, or `undefined` when the log has none. A line that has no `steps` (the writer
   * leaves the field out when there is none) keeps the list of the newest line before it that has them, so a title-only
   * line does not empty the list. The same goes for `order`: a line without it keeps the newest earlier one, and `null`
   * (written by `--order none`) is the one value that clears it.
   */
  static lastLine(opts: { events: IEvent[]; flowId: string; key?: string }): IEvent | undefined {
    // The caller may hold the id the flow had before it got its number.
    const wanted = FlowAliases.resolve({
      events: opts.events,
      id: FlowId.canon({ id: opts.flowId, key: opts.key }),
    });
    const lines = opts.events.filter((event) => {
      return (
        event.type === EventTypes.FLOW &&
        event.flowId !== undefined &&
        FlowId.canon({ id: event.flowId, key: opts.key }) === wanted
      );
    });
    const last = lines.at(-1);

    if (last === undefined) {
      return undefined;
    }

    const steps =
      last.steps ??
      lines.findLast((event) => {
        return event.steps !== undefined;
      })?.steps;
    const order =
      last.order ??
      lines.findLast((event) => {
        return event.order !== undefined;
      })?.order;

    const said = FlowSteps.newestSaid({ lines });

    return {
      ...last,
      ...(steps === undefined ? {} : { steps }),
      ...(order === undefined ? {} : { order }),
      ...(said === undefined ? {} : { said }),
    };
  }

  /**
   * The stated state that holds among lines of one flow: the one stated last, whatever line carries it. A line that
   * repeats an older statement, or one written by a release that knows no state, never takes its place.
   */
  static newestSaid(opts: { lines: { said?: IFlowSaid }[] }): IFlowSaid | undefined {
    return opts.lines.reduce<IFlowSaid | undefined>((best, { said }) => {
      return said !== undefined && (best === undefined || said.at >= best.at) ? said : best;
    }, undefined);
  }

  /**
   * The flow of the work being done, the one resolution every hook shares: the flow the branch at `cwd` names, else the one
   * the session `session` last opened or updated that is not over. `undefined` when neither is found.
   */
  static flowOf(opts: {
    events: IEvent[];
    cwd: string;
    session?: string;
    isOver: (flowId: string) => boolean;
  }): string | undefined {
    const branch = EventFlow.fromBranch({ cwd: opts.cwd });

    // A branch keeps the id it was made with, also after that flow got another one.
    return branch === undefined
      ? FlowSteps.lastOpenedBy({ events: opts.events, session: opts.session, isOver: opts.isOver })
      : FlowAliases.resolve({ events: opts.events, id: branch });
  }

  /**
   * The flow of the newest `flow` line the session `session` wrote at or before `before` (any time without it). Only the
   * session counts, never the actor: two sessions may have one name.
   */
  static lastNamedBy(opts: {
    events: IEvent[];
    session: string;
    before?: number;
  }): string | undefined {
    const { before } = opts;

    return opts.events.findLast((event) => {
      return (
        event.type === EventTypes.FLOW &&
        event.session === opts.session &&
        event.flowId !== undefined &&
        (before === undefined || Date.parse(event.ts) <= before)
      );
    })?.flowId;
  }

  /**
   * The newest flow the session `session` wrote a `flow` line for that is not over. Only the session counts, never the
   * actor, and with no session id there is none: a line without a session is nobody's.
   */
  static lastOpenedBy(opts: {
    events: IEvent[];
    session?: string;
    isOver: (flowId: string) => boolean;
  }): string | undefined {
    const { events, session, isOver } = opts;

    if (session === undefined || session === '') {
      return undefined;
    }

    return FlowSteps.newestOpen({
      events,
      isOwn: (event) => {
        return event.session === session;
      },
      isOver,
    });
  }

  /**
   * The newest flow of the actor name that is not over, for the commit guard alone when its hook has no session id (the
   * adapters of Codex, Antigravity, omp and pi send none). Two sessions may share a name, so nothing is written from it:
   * a wrong guess only lets a commit through.
   */
  static lastOpenedByActor(opts: {
    events: IEvent[];
    actor: string;
    isOver: (flowId: string) => boolean;
  }): string | undefined {
    const { events, actor, isOver } = opts;

    return FlowSteps.newestOpen({
      events,
      isOwn: (event) => {
        return event.actor === actor;
      },
      isOver,
    });
  }

  private static newestOpen(opts: {
    events: IEvent[];
    isOwn: (event: IEvent) => boolean;
    isOver: (flowId: string) => boolean;
  }): string | undefined {
    const seen = new Set<string>();

    const newestFirst = [...opts.events].reverse();

    for (const event of newestFirst) {
      if (
        event.type !== EventTypes.FLOW ||
        !opts.isOwn(event) ||
        event.flowId === undefined ||
        seen.has(event.flowId)
      ) {
        continue;
      }

      seen.add(event.flowId);

      if (!opts.isOver(event.flowId)) {
        return event.flowId;
      }

      // A session names a handful of flows a day; the search stops before it becomes a scan of the log.
      if (seen.size >= EventConstants.LAST_OPENED_CHECKS) {
        return undefined;
      }
    }

    return undefined;
  }

  /** A flow line that repeats `last` whole with `steps` (and `next` or `context` when given): what the log keeps as the change. */
  static continued(opts: {
    last: IEvent;
    steps: IEventItem[];
    actor: string;
    source: string;
    next?: string;
    context?: string;
    /** The other fields of the flow, each only when it changes; an empty value clears it. */
    title?: string;
    why?: string;
    ref?: string;
    checks?: IEventItem[];
    apps?: string[];
    due?: string;
    /** A newly stated state; left out, the line repeats the one of `last`. */
    said?: IFlowSaid;
    /** The steps and checks this change removes. */
    removed?: string[];
    /** The highest number a step or check of the flow was given; left out, the one `last` carries. */
    used?: number;
    /** The agent session that writes this line; never the one of `last`. */
    session?: string;
    now?: number;
  }): IEvent {
    const { last } = opts;
    const ref = opts.ref ?? last.ref;
    const why = opts.why ?? last.why;
    const context = opts.context ?? last.context;
    const next = opts.next ?? last.next;
    const checks = opts.checks ?? last.checks;
    const apps = opts.apps ?? last.apps;
    const due = opts.due ?? last.due;
    const said = opts.said ?? last.said;
    const used = opts.used ?? last.used;
    // A number an earlier release gave is copied: it orders the flows until the first move writes the order.
    const order = last.order;

    return EventLog.build({
      type: EventTypes.FLOW,
      summary: opts.title ?? last.summary,
      actor: opts.actor,
      source: opts.source,
      ...(last.flowId === undefined ? {} : { flowId: last.flowId }),
      ...(ref === undefined ? {} : { ref }),
      ...(why === undefined ? {} : { why }),
      ...(context === undefined ? {} : { context }),
      ...(next === undefined ? {} : { next }),
      steps: opts.steps,
      ...(checks === undefined ? {} : { checks }),
      ...(apps === undefined ? {} : { apps }),
      ...(due === undefined ? {} : { due }),
      ...(said === undefined ? {} : { said }),
      ...(opts.removed === undefined ? {} : { removed: opts.removed }),
      ...(used === undefined ? {} : { used }),
      ...(order === undefined ? {} : { order }),
      ...(opts.session === undefined ? {} : { session: opts.session }),
      ...(opts.now === undefined ? {} : { now: opts.now }),
    });
  }
}
