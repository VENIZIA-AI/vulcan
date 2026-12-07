import { FlowFold } from './fold/fold.ts';
import type { IFoldedFlow } from './fold/types.ts';
import { FlowStateRules, FlowStates } from './common/index.ts';
import type { IEvent } from './common/index.ts';
import { FlowAliases } from './flow-aliases.ts';
import { FlowId } from './flow-id.ts';

/**
 * What the board's own fold says of a flow, asked of the log, so the command, the hooks and the page cannot disagree.
 * It reaches the board, so the event hook loads it only when it needs it. A merge only the GitHub reader sees is not
 * in the log, so it is not seen here.
 */
export class FlowState {
  /**
   * Whether a commit or a pull request may not go on this flow: its stated state does not pass one, or, for a flow with
   * no stated state, the old rules show it as over. The git guard asks this (V-P-13).
   */
  static isOver(opts: { events: IEvent[]; flowId: string; key?: string }): boolean {
    const flow = FlowState.flowOf(opts);

    if (flow?.said !== undefined) {
      return !FlowStateRules.OF[flow.said.state].passesCommit;
    }

    return flow?.closed === true;
  }

  /** Whether the flow is over: done or dropped as stated, or as the old rules say. The other hooks ask this. */
  static isClosed(opts: { events: IEvent[]; flowId: string; key?: string }): boolean {
    return FlowState.flowOf(opts)?.closed === true;
  }

  /** The ids of the flows whose stated state is `doing`, as the flow fold sees them. */
  static doingOf(opts: { events: IEvent[]; key?: string }): string[] {
    const lines = FlowFold.fromLog({ events: opts.events }).events.map((event) => ({
      ...event,
      flowId: FlowId.canon({ id: event.flowId, key: opts.key }),
    }));

    return FlowFold.fold({ events: lines, owner: '' })
      .flows.filter((flow) => flow.said?.state === FlowStates.DOING)
      .map((flow) => flow.id);
  }

  private static flowOf(opts: {
    events: IEvent[];
    flowId: string;
    key?: string;
  }): IFoldedFlow | undefined {
    // The caller may hold the id the flow had before it got its number.
    const wanted = FlowAliases.resolve({
      events: opts.events,
      id: FlowId.canon({ id: opts.flowId, key: opts.key }),
    });
    const lines = FlowFold.fromLog({ events: opts.events }).events.map((event) => ({
      ...event,
      flowId: FlowId.canon({ id: event.flowId, key: opts.key }),
    }));

    return FlowFold.fold({ events: lines, owner: '' }).flows.find((flow) => flow.id === wanted);
  }
}
