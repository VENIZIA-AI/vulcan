import type { Database } from 'bun:sqlite';
import { JsonValue } from '../common/index.ts';
import { RecordValue } from '../common/record.ts';
import { AliasStore } from './alias-store.ts';
import { EventTypes, FlowStates } from './common/index.ts';
import type { IKeepRow, IKeptRow } from './common/index.ts';
import { FlowAliases } from './flow-aliases.ts';
import { StatedLines } from './fold/stated-lines.ts';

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
    { newest: IPlaced; stated?: IPlaced & { at: string; isClosed: boolean } }
  >();

  constructor(opts: { db: Database }) {
    this.renamed = FlowAliases.of({ events: AliasStore.lines(opts) });
  }

  see(row: IKeepRow): void {
    const { seq, project, bytes, type, flowId } = row;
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

      // A statement is what the board's reader takes for one: any other `said` is not there.
      const said = row.said === null ? undefined : JsonValue.parse({ text: row.said });
      const at = StatedLines.heldAt({ said });

      if (
        at !== undefined &&
        (stated === undefined ||
          at > stated.at ||
          (at === stated.at && placed.order >= stated.order))
      ) {
        const state = RecordValue.isRecord(said) ? said.state : undefined;
        const isClosed = state === FlowStates.DONE || state === FlowStates.DROPPED;

        flow.stated = { ...placed, at, isClosed };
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
      if (stated !== undefined) {
        keep(stated);
      }

      if (stated?.isClosed !== true) {
        keep(newest);
      }
    }

    return [...kept.values()];
  }
}
