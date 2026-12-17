import { ExitCodes, ProjectLayout } from '../common/index.ts';
import { ActiveTransports } from '../transports/active.ts';
import { TransportTypes } from '../transports/constants.ts';
import { EventConstants, EventFlags } from './common/index.ts';
import type { IEvent } from './common/index.ts';
import { FlowId } from './flow-id.ts';
import { ProjectKey } from './project-key.ts';

/** Where the line of `vulcan event add` goes: an existing flow, a new one, or none. */
export class FlowPlacement {
  /**
   * The flow a line belongs to. A flow named with `--flow` must exist (an id is never made up by hand). A flow line that
   * names none starts a new flow with the next number; any other line without `--flow` goes to the flow its branch names,
   * when that exists. The exit code comes back when the line cannot be written.
   */
  static async of(opts: {
    flow: string | undefined;
    known: IEvent[];
    key: string | undefined;
    isFlow: boolean;
    root: string;
    explicit: boolean;
  }): Promise<{ ok: true; flowId: string | undefined } | { ok: false; code: number }> {
    const { flow, known, key } = opts;

    if (flow !== undefined && FlowId.exists({ events: known, id: flow, key })) {
      return { ok: true, flowId: flow };
    }

    if (flow !== undefined && opts.explicit) {
      const recent = FlowId.recent({ events: known, key, count: EventConstants.FLOW_RECENT_COUNT });

      process.stderr.write(
        `event: no flow ${flow} in the log. ${recent.length === 0 ? 'The log has no flow yet' : `Recent flows: ${recent.join(', ')}`}. Make a new flow with: ${ProjectLayout.VULCAN_COMMAND} flow add ${EventFlags.TITLE} '<what this work is>'\n`,
      );

      return { ok: false, code: ExitCodes.USAGE };
    }

    if (!opts.isFlow) {
      // The branch names a flow the log does not have: the line is kept, under no flow, and the writer is told.
      if (flow !== undefined) {
        process.stderr.write(
          `event: the branch names ${flow}, which has no line in the log: this line carries no flow\n  make one: ${ProjectLayout.VULCAN_COMMAND} flow add --title '<what this work is>', or name a flow with ${EventFlags.FLOW} <id>\n`,
        );
      }

      return { ok: true, flowId: undefined };
    }

    if (key === undefined) {
      process.stderr.write(
        `event: the project has no key for its flows: set project.key in the config (${ProjectKey.MESSAGE}) and run vulcan project sync\n`,
      );

      return { ok: false, code: ExitCodes.USAGE };
    }

    const flowId = await FlowPlacement.numbered({ root: opts.root, key });

    return { ok: true, flowId };
  }

  /**
   * The id of a new flow. Only a project that ships to an http server here loads the allocator, which asks the allocating
   * entry for the number; every other project counts on its own.
   */
  private static async numbered(opts: { root: string; key: string }): Promise<string> {
    const { active } = ActiveTransports.read({ root: opts.root });

    if (
      !active.some((one) => {
        return one.type === TransportTypes.HTTP;
      })
    ) {
      return FlowId.next(opts);
    }

    const { FlowAllocator } = await import('../transports/allocator.ts');
    const made = await FlowAllocator.next(opts);

    if (made.note !== undefined) {
      process.stderr.write(`flow: ${made.id} is ${made.note}\n`);
    }

    return made.id;
  }
}
