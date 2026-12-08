import { EventTypes, FlowStates } from './common/index.ts';
import type { IEvent, IKeepRow, IKeptRow } from './common/index.ts';
import { FlowAliases } from './flow-aliases.ts';

/** A row with where it stands among the rows of one flow or queue: by the time its line says, then its id. */
interface IPlaced extends IKeptRow {
  order: string;
}

/**
 * The rows no retention removes, told one row at a time: every alias, the newest queue of a project, and of each flow the line
 * that states where it is. An open flow keeps its newest `flow` line too. "Newest" is judged as the board folds, by the time a
 * line says and not by when it was stored, and a flow is one under every id it had. The statement that closed a flow stays
 * for ever: without it an older line, sent or stored again, would be all there is of the flow and say it is open.
 */
export class RetentionKeeps {
  private readonly renamed: ReadonlyMap<string, string>;
  private readonly aliases: IKeptRow[] = [];
  private readonly queues = new Map<string, IPlaced>();
  private readonly flows = new Map<
    string,
    { newest: IPlaced; stated?: IPlaced & { at: string; state: string | null } }
  >();

  /** `aliases` are the alias lines of the log, oldest first. */
  constructor(opts: { aliases: IEvent[] }) {
    this.renamed = FlowAliases.of({ events: opts.aliases });
  }

  see(row: IKeepRow): void {
    const { seq, project, bytes, type, flowId, at, state } = row;
    const placed: IPlaced = { seq, project, bytes, order: `${row.ts} ${row.id}` };

    if (type === EventTypes.ALIAS) {
      this.aliases.push({ seq, project, bytes });
    } else if (type === EventTypes.QUEUE) {
      const held = this.queues.get(project);

      if (held === undefined || placed.order >= held.order) {
        this.queues.set(project, placed);
      }
    } else if (type === EventTypes.FLOW && flowId !== null) {
      const key = `${project} ${this.renamed.get(flowId) ?? flowId}`;
      const flow = this.flows.get(key) ?? { newest: placed };
      const { stated } = flow;

      if (placed.order >= flow.newest.order) {
        flow.newest = placed;
      }

      if (
        at !== null &&
        (stated === undefined ||
          at > stated.at ||
          (at === stated.at && placed.order >= stated.order))
      ) {
        flow.stated = { ...placed, at, state };
      }

      this.flows.set(key, flow);
    }
  }

  /** What stays, of the rows seen so far; each position once. */
  rows(): IKeptRow[] {
    const kept = new Map<number, IKeptRow>();

    const keep = ({ seq, project, bytes }: IKeptRow): void => {
      kept.set(seq, { seq, project, bytes });
    };

    this.aliases.forEach(keep);
    this.queues.forEach(keep);

    for (const { newest, stated } of this.flows.values()) {
      const isClosed = stated?.state === FlowStates.DONE || stated?.state === FlowStates.DROPPED;

      if (stated !== undefined) {
        keep(stated);
      }

      if (!isClosed) {
        keep(newest);
      }
    }

    return [...kept.values()];
  }
}
