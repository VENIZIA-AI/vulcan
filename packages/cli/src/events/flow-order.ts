import { BoardConstants } from '../board/common/index.ts';
import type { IBoardFlow } from '../board/common/index.ts';
import { StatedLines } from '../board/stated-lines.ts';
import { EventConstants, EventFlags, EventTypes, FlowQueue } from './common/index.ts';
import type { IEvent } from './common/index.ts';
import { FlowId } from './flow-id.ts';
import { EventLog } from './log.ts';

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
  /** The flows as the board shows them from this log: what a move orders and the command prints. */
  static shownOf(opts: {
    dir: string;
    key?: string;
    skip?: Set<string>;
    /** Lines not written yet, read as if they were. */
    pending?: IEvent[];
  }): IBoardFlow[] {
    const since = Date.now() - BoardConstants.DEFAULT_DAYS * BoardConstants.DAY_MS;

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
      .filter((flow) => flow.place !== undefined)
      .sort((left, right) => (left.place ?? 0) - (right.place ?? 0))
      .map((flow) => flow.id);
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
    const canon = (one: string): string => FlowId.canon({ id: one, key: opts.key });
    const id = canon(opts.id);
    const move = {
      ...opts.move,
      ...(opts.move.after === undefined ? {} : { after: canon(opts.move.after) }),
    };
    const open = ids.filter((one) => one !== id);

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

  /** Writes the move to the log of `dir`; returns the order written. */
  static write(opts: {
    dir: string;
    id: string;
    move: IFlowMove;
    command: string;
    key?: string;
    actor: string;
    source: string;
    /** Called after each line is written, before the log is read again: for a test. */
    onWritten?: () => void;
  }): TFlowOrder {
    const { dir, id, key } = opts;
    // Every line of the log, this move's own included: a new order line is timed after all of them.
    let all = EventLog.read({ dir }).events;
    const mine = new Set<string>();
    let result: TFlowOrder = { ok: true, ids: [] };

    for (let attempt = 0; attempt < FlowQueue.TRIES; attempt++) {
      // The order lines that were there before this one is worked out and written.
      const seen = new Set(
        all.flatMap((event) => (event.type === EventTypes.QUEUE ? [event.id] : [])),
      );

      result = FlowOrder.moved({
        ids: FlowOrder.idsOf({ dir, key, skip: mine }),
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

      const newest = all.findLast((event) => event.type === EventTypes.QUEUE);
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

      EventLog.append({ dir, event: line });
      mine.add(line.id);
      opts.onWritten?.();

      const after = EventLog.read({ dir }).events;
      // The move holds when no order line it has not worked with is in the log, wherever its time puts it.
      const isAlone = after.every(
        (event) => event.type !== EventTypes.QUEUE || mine.has(event.id) || seen.has(event.id),
      );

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
