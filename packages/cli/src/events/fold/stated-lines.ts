import { JSONValue } from '../../common/index.ts';
import { RecordValue } from '../../common/record.ts';
import { EventTypes } from '../common/index.ts';
import type { IEvent } from '../common/index.ts';
import { FlowAliases } from '../flow-aliases.ts';
import { FlowId } from '../flow-id.ts';
import { FlowItems } from '../flow-items.ts';
import { EventLog } from '../log.ts';
import { EventStore } from '../store.ts';
import { EventText } from '../text.ts';
import { FlowFoldConstants } from './constants.ts';
import { FlowFold } from './fold.ts';
import type { IFlowEvent, IFoldedFlow } from './types.ts';

/** An older line not yet cleaned: only what puts it in its group and its place is read from it. */
interface ILine {
  text: string;
  ts: string;
  id: string;
}

/** The older lines of one flow: all of them in log order, and those with a statement by the time stated. */
interface IOlderFlow {
  lines: ILine[];
  stated: (ILine & { at: string })[];
}

/** By time only: the store gives lines of one moment in the order they were written, and a sort keeps that. */
const inLogOrder = (left: Pick<ILine, 'ts'>, right: Pick<ILine, 'ts'>): number => {
  return left.ts.localeCompare(right.ts);
};

/** What the page and the work order are made of: the lines of the days shown, and the little they need from before. */
export class StatedLines {
  /** The first of the lines, from the last back, that is a line once cleaned and carries what is asked. */
  private static newest(opts: {
    lines: ILine[];
    has?: (event: IEvent) => boolean;
  }): IEvent | undefined {
    for (let at = opts.lines.length - 1; at >= 0; at--) {
      const event = EventLog.parse({ line: opts.lines[at]?.text ?? '' });

      if (event !== undefined && (opts.has?.(event) ?? true)) {
        return event;
      }
    }

    return undefined;
  }

  /**
   * The time of the statement as the log reader holds it, or nothing when it reads none: the reader's own rule, asked
   * of a line that carries the statement alone, so no long text is cleaned to choose a line.
   */
  private static heldAt(opts: { said: unknown }): string | undefined {
    const { said } = opts;

    if (
      !RecordValue.isRecord(said) ||
      typeof said.state !== 'string' ||
      typeof said.by !== 'string' ||
      typeof said.at !== 'string'
    ) {
      return undefined;
    }

    // Only the three texts go on: a value nested deep in a hand-written line is never written out again.
    const line = JSON.stringify({
      id: '',
      ts: new Date(0).toISOString(),
      actor: '',
      type: EventTypes.FLOW,
      summary: '',
      source: '',
      said: { state: said.state, by: '', at: said.at },
    });

    return EventLog.parse({ line })?.said?.at;
  }

  /** The `flow` lines of each flow and the `queue` lines before `since`, grouped by their raw JSON. */
  private static older(opts: {
    store: EventStore;
    since: number;
    key?: string;
    skip?: Set<string>;
  }): {
    flows: Map<string, IOlderFlow>;
    queue: ILine[];
  } {
    const flows = new Map<string, IOlderFlow>();
    const queue: ILine[] = [];

    const olderLines = opts.store.olderLines({ before: opts.since });

    for (const text of olderLines) {
      const raw = JSONValue.parse({ text });

      if (!RecordValue.isRecord(raw)) {
        continue;
      }

      const { type, ts, id, flowId = '', said } = raw;

      if (
        (type !== EventTypes.FLOW && type !== EventTypes.QUEUE) ||
        typeof ts !== 'string' ||
        typeof id !== 'string' ||
        typeof flowId !== 'string' ||
        !(Date.parse(ts) < opts.since) ||
        opts.skip?.has(id)
      ) {
        continue;
      }

      const line = { text, ts, id };

      if (type === EventTypes.QUEUE) {
        queue.push(line);
        continue;
      }

      const flow = FlowId.canon({
        id: EventText.stripControl({ text: flowId }),
        key: opts.key,
      });
      const group = flows.get(flow) ?? { lines: [], stated: [] };
      const at = flowId === '' ? undefined : StatedLines.heldAt({ said });

      flows.set(flow, group);
      group.lines.push(line);

      if (at !== undefined) {
        group.stated.push({ ...line, at });
      }
    }

    return { flows, queue: queue.sort(inLogOrder) };
  }

  /**
   * Every line since `since`, the newest older work order, and of each flow with a stated state at most two older
   * `flow` lines: the newest, and the one that states what holds. A flow line is whole, so nothing else is read from
   * them. They are chosen before they are cleaned; `skipped` and `count` are of the days shown.
   */
  static read(opts: {
    root: string;
    since: number;
    key?: string;
    /** Ids of lines to leave out. */
    skip?: Set<string>;
    /** `false`: read the file as it is, never migrate it (`EventStore.openRead`). */
    migrate?: false;
  }): { events: IEvent[]; skipped: number; count: number } {
    using store = EventStore.openRead(opts);

    if (store === undefined) {
      return { events: [], skipped: 0, count: 0 };
    }

    const read = store.read({ since: opts.since });
    const recent = read.events.filter((event) => {
      return opts.skip?.has(event.id) !== true;
    });
    const older = StatedLines.older({ ...opts, store });
    const stated = new Set(
      recent.flatMap(({ said, flowId }) => {
        return said === undefined || flowId === undefined
          ? []
          : [FlowId.canon({ id: flowId, key: opts.key })];
      }),
    );
    const kept = [StatedLines.newest({ lines: older.queue })];

    for (const [flow, group] of older.flows) {
      const holding = StatedLines.newest({
        lines: group.stated.sort((left, right) => {
          return left.at === right.at ? inLogOrder(left, right) : left.at.localeCompare(right.at);
        }),
        has: (event) => {
          return event.said !== undefined;
        },
      });

      if (holding === undefined && !stated.has(flow)) {
        continue;
      }

      const newest = StatedLines.newest({ lines: group.lines.sort(inLogOrder) });

      // The holding line was written no later than the newest one.
      kept.push(...(holding?.id === newest?.id ? [] : [holding]), newest);
    }

    const events = [
      ...kept.flatMap((event) => {
        return event ?? [];
      }),
      ...recent,
    ].sort(inLogOrder);

    return { events, skipped: read.skipped, count: recent.length };
  }

  /**
   * What the board shows of the lines `read` gave, the one rule for the page and the command line. Flow ids are in
   * their present form. A stated flow that is over is shown only while it has a line, here or at the code host, since
   * `since`. Agents and tokens are those of the days shown.
   */
  static shown(opts: {
    events: IEvent[];
    since: number;
    owner: string;
    key?: string;
    /** The lines of the code host, read since `since`. */
    host?: IFlowEvent[];
  }): ReturnType<typeof FlowFold.fold> &
    Pick<ReturnType<typeof FlowFold.fromLog>, 'agents' | 'tokens' | 'rules'> {
    // A line of the code host names the flow by the id its branch was made with.
    const aliases = FlowAliases.of({ events: opts.events });

    const canon = (id: string): string => {
      const shownAs = FlowId.canon({ id, key: opts.key });

      return aliases.get(shownAs) ?? shownAs;
    };

    // A pull request that names no flow is on the flow whose log has the commit its branch points to.
    const committed = new Map<string, string>(
      opts.events.flatMap(({ type, ref, flowId }): [string, string][] => {
        return type === EventTypes.COMMIT && ref !== undefined && flowId !== undefined
          ? [[ref, flowId]]
          : [];
      }),
    );
    const host = (opts.host ?? []).map((event) => {
      const flowId =
        event.flowId === FlowFoldConstants.UNSORTED
          ? committed.get(event.ref?.head ?? '')
          : undefined;

      return flowId === undefined ? event : { ...event, flowId };
    });

    const recent = FlowFold.fromLog({
      events: opts.events.filter((event) => {
        return Date.parse(event.ts) >= opts.since;
      }),
    });
    const all = FlowFold.fromLog({ events: opts.events });
    const { flows, decisions } = FlowFold.fold({
      events: [...all.events, ...host].map((event) => {
        return {
          ...event,
          flowId: canon(event.flowId),
        };
      }),
      owner: opts.owner,
      ...(all.queue === undefined ? {} : { queue: all.queue.map(canon) }),
    });
    const moving = new Set(
      [...recent.events, ...host].map((event) => {
        return canon(event.flowId);
      }),
    );

    const isShown = (flow: IFoldedFlow): boolean => {
      return flow.said === undefined || !flow.closed || moving.has(flow.id);
    };

    return {
      flows: flows.filter(isShown).map((flow) => {
        const { steps, checks } = FlowItems.numbered(flow);

        return {
          ...flow,
          ...(flow.steps === undefined ? {} : { steps }),
          ...(flow.checks === undefined ? {} : { checks }),
        };
      }),
      decisions,
      agents: recent.agents,
      tokens: recent.tokens,
      rules: recent.rules,
    };
  }
}
