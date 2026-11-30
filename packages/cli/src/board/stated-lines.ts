import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RecordValue } from '../common/record.ts';
import { FallbackUtility } from '../common/utilities/fallback.utility.ts';
import { EventConstants, EventTypes } from '../events/common/index.ts';
import type { IEvent } from '../events/common/index.ts';
import { FlowId } from '../events/flow-id.ts';
import { FlowItems } from '../events/flow-items.ts';
import { EventLog } from '../events/log.ts';
import { EventText } from '../events/text.ts';
import type { IBoardEvent, IBoardFlow } from './common/index.ts';
import { BoardFold } from './fold.ts';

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

const inLogOrder = (left: Omit<ILine, 'text'>, right: Omit<ILine, 'text'>): number =>
  left.ts === right.ts ? left.id.localeCompare(right.id) : left.ts.localeCompare(right.ts);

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
  private static older(opts: { dir: string; since: number; key?: string; skip?: Set<string> }): {
    flows: Map<string, IOlderFlow>;
    queue: ILine[];
  } {
    const flows = new Map<string, IOlderFlow>();
    const queue: ILine[] = [];
    // A day file holds the local day of its lines: one day later covers a writer in another zone.
    const last = EventLog.dayOf({ time: opts.since + EventConstants.DAY_MS });
    const names = existsSync(opts.dir) ? readdirSync(opts.dir).sort() : [];

    for (const name of names) {
      if (!EventConstants.DAY_FILE.test(name) || name.slice(0, last.length) > last) {
        continue;
      }

      for (const text of readFileSync(join(opts.dir, name), 'utf8').split('\n')) {
        const raw = FallbackUtility.parseJson({ text });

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
    }

    return { flows, queue: queue.sort(inLogOrder) };
  }

  /**
   * Every line since `since`, the newest older work order, and of each flow with a stated state at most two older
   * `flow` lines: the newest, and the one that states what holds. A flow line is whole, so nothing else is read from
   * them. They are chosen before they are cleaned; `skipped` and `count` are of the days shown.
   */
  static read(opts: {
    dir: string;
    since: number;
    key?: string;
    /** Ids of lines to leave out. */
    skip?: Set<string>;
  }): { events: IEvent[]; skipped: number; count: number } {
    const read = EventLog.read({ dir: opts.dir, since: opts.since });
    const recent = read.events.filter((event) => opts.skip?.has(event.id) !== true);
    const older = StatedLines.older(opts);
    const stated = new Set(
      recent.flatMap(({ said, flowId }) =>
        said === undefined || flowId === undefined
          ? []
          : [FlowId.canon({ id: flowId, key: opts.key })],
      ),
    );
    const kept = [StatedLines.newest({ lines: older.queue })];

    for (const [flow, group] of older.flows) {
      const holding = StatedLines.newest({
        lines: group.stated.sort((left, right) =>
          left.at === right.at ? inLogOrder(left, right) : left.at.localeCompare(right.at),
        ),
        has: (event) => event.said !== undefined,
      });

      if (holding === undefined && !stated.has(flow)) {
        continue;
      }

      const newest = StatedLines.newest({ lines: group.lines.sort(inLogOrder) });

      kept.push(newest, ...(holding?.id === newest?.id ? [] : [holding]));
    }

    const events = [...kept.flatMap((event) => event ?? []), ...recent].sort(inLogOrder);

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
    host?: IBoardEvent[];
  }): ReturnType<typeof BoardFold.fold> &
    Pick<ReturnType<typeof BoardFold.fromLog>, 'agents' | 'tokens'> {
    const canon = (id: string): string => FlowId.canon({ id, key: opts.key });
    const recent = BoardFold.fromLog({
      events: opts.events.filter((event) => Date.parse(event.ts) >= opts.since),
    });
    const all = BoardFold.fromLog({ events: opts.events });
    const { flows, decisions } = BoardFold.fold({
      events: [...all.events, ...(opts.host ?? [])].map((event) => ({
        ...event,
        flowId: canon(event.flowId),
      })),
      owner: opts.owner,
      ...(all.queue === undefined ? {} : { queue: all.queue.map(canon) }),
    });
    const moving = new Set(
      [...recent.events, ...(opts.host ?? [])].map((event) => canon(event.flowId)),
    );
    const isShown = (flow: IBoardFlow): boolean =>
      flow.said === undefined || !flow.closed || moving.has(flow.id);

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
    };
  }
}
