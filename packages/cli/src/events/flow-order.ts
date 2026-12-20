import { EventConstants, EventFlags, EventTypes } from './common/index.ts';
import type { IEvent, TEventSource } from './common/index.ts';
import { FlowId } from './flow-id.ts';
import { FlowFoldConstants } from './fold/constants.ts';
import { StatedLines } from './fold/stated-lines.ts';
import type { IFoldedFlow } from './fold/types.ts';
import { EventLog } from './log.ts';
import { EventStore } from './store.ts';
import { VulzLogger } from './vulz-logger.ts';

/** Where a flow moves to in the work order. */
export interface IFlowMove {
  flag: string;
  /** The flow `--after` names. */
  after?: string;
}

export type TFlowOrder = { ok: true; ids: string[] } | { ok: false; message: string };

/**
 * The work order of the open flows, and one move in it. A move writes the whole list; when another list came in while
 * it was written, the move is made again on that one, so two moves at the same time both hold.
 */
export class FlowOrder {
  /** How often a move is made again on a newer order that came in while it was written. */
  private static readonly TRIES = 3;

  /** The flows as the board shows them from this log: what a move orders and the command prints. */
  static shownOf(opts: {
    root: string;
    key?: string;
    skip?: Set<string>;
    /** Lines not written yet, read as if they were. */
    pending?: IEvent[];
  }): IFoldedFlow[] {
    const since = Date.now() - FlowFoldConstants.DEFAULT_DAYS * EventConstants.DAY_MS;

    return StatedLines.shown({
      events: [...StatedLines.read({ ...opts, since }).events, ...(opts.pending ?? [])],
      since,
      owner: '',
      ...(opts.key === undefined ? {} : { key: opts.key }),
    }).flows;
  }

  /** The ids of the flows that have a place, in their order. */
  static idsOf(opts: Parameters<typeof FlowOrder.shownOf>[0]): string[] {
    return FlowOrder.shownOf(opts)
      .filter((flow) => {
        return flow.place !== undefined;
      })
      .sort((left, right) => {
        return (left.place ?? 0) - (right.place ?? 0);
      })
      .map((flow) => {
        return flow.id;
      });
  }

  /** The order with `id` moved; or why it cannot be. */
  static moved(opts: {
    ids: string[];
    id: string;
    move: IFlowMove;
    command: string;
    key?: string;
  }): TFlowOrder {
    const { ids, command } = opts;

    const canon = (one: string): string => {
      return FlowId.canon({ id: one, key: opts.key });
    };

    const id = canon(opts.id);
    const move = {
      ...opts.move,
      ...(opts.move.after === undefined ? {} : { after: canon(opts.move.after) }),
    };
    const open = ids.filter((one) => {
      return one !== id;
    });

    if (!ids.includes(id)) {
      return {
        ok: false,
        message: `${id} is over, or older than the board shows, so it has no place in the order\n  ${command} doing ${move.flag}${move.after === undefined ? '' : ` ${move.after}`}`,
      };
    }

    if (move.flag === EventFlags.TOP) {
      return { ok: true, ids: [id, ...open] };
    }

    if (move.flag === EventFlags.END) {
      return { ok: true, ids: [...open, id] };
    }

    const at = open.indexOf(move.after ?? '');

    if (at === -1) {
      return {
        ok: false,
        message: `${EventFlags.AFTER} needs another open flow${open.length === 0 ? '' : `, one of: ${open.slice(0, EventConstants.FLOW_RECENT_COUNT).join(', ')}`}\n  ${command} ${EventFlags.TOP}`,
      };
    }

    return { ok: true, ids: [...open.slice(0, at + 1), id, ...open.slice(at + 1)] };
  }

  /** Writes the move to the log of the project at `root`; returns the order written. */
  static write(opts: {
    root: string;
    id: string;
    move: IFlowMove;
    command: string;
    key?: string;
    actor: string;
    source: TEventSource;
    /** Called after each line is written, before the log is read again: for a test. */
    onWritten?: () => void;
  }): TFlowOrder {
    const { root, id, key } = opts;
    // Every line of the log, this move's own included: a new order line is timed after all of them.
    let all = EventStore.readAll({ root }).events;
    const mine = new Set<string>();
    let result: TFlowOrder = { ok: true, ids: [] };

    for (let attempt = 0; attempt < FlowOrder.TRIES; attempt++) {
      // The order lines that were there before this one is worked out and written.
      const seen = new Set(
        all.flatMap((event) => {
          return event.type === EventTypes.QUEUE ? [event.id] : [];
        }),
      );

      result = FlowOrder.moved({
        ids: FlowOrder.idsOf({ root, key, skip: mine }),
        id,
        move: opts.move,
        command: opts.command,
        key,
      });

      if (!result.ok) {
        return mine.size === 0
          ? result
          : FlowOrder.unsettled({ written: mine.size, why: result.message });
      }

      const newest = all.findLast((event) => {
        return event.type === EventTypes.QUEUE;
      });
      const now = EventLog.timeAfter({ now: Date.now(), ts: newest?.ts });

      if (!EventLog.isLineTime({ time: now })) {
        const why = 'no later time is left after the newest order line';

        return mine.size === 0
          ? { ok: false, message: `${why}: nothing was written` }
          : FlowOrder.unsettled({ written: mine.size, why });
      }

      const line = EventLog.build({
        now,
        type: EventTypes.QUEUE,
        summary: `${id} ${opts.move.flag}`,
        actor: opts.actor,
        source: opts.source,
        queue: result.ids,
      });

      VulzLogger.commit({ root, source: opts.source, events: [line] });
      mine.add(line.id);
      opts.onWritten?.();

      const after = EventStore.readAll({ root }).events;
      // The move holds when no order line it has not worked with is in the log, wherever its time puts it.
      const isAlone = after.every((event) => {
        return event.type !== EventTypes.QUEUE || mine.has(event.id) || seen.has(event.id);
      });

      if (isAlone) {
        return result;
      }

      // Another list came in: the move is made again on the newest one.
      all = after;
    }

    return FlowOrder.unsettled({
      written: mine.size,
      why: `other moves kept coming in\n  ${opts.command} ${opts.move.flag}${opts.move.after === undefined ? '' : ` ${opts.move.after}`}`,
    });
  }

  private static unsettled(opts: { written: number; why: string }): TFlowOrder {
    return {
      ok: false,
      message: `the move may not hold: ${opts.written} order line(s) were written, then ${opts.why}`,
    };
  }
}
