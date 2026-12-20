import { EventConstants, EventTypes } from './common/index.ts';
import type { IEvent } from './common/index.ts';

/**
 * A flow that was given another id: a temporary one that got its number, or a number another flow already had. A `flow-alias`
 * line says it (`flowId` the old id, `ref` the new one). Lines already written are never changed, so a reader puts them under
 * the new id in memory. The alias lines themselves stay as written, so any list of lines holds what is needed to resolve an id.
 */
export class FlowAliases {
  /** Every old id of `events` with the id it ends at, a chain followed to its last link. */
  static of(opts: { events: IEvent[] }): ReadonlyMap<string, string> {
    const direct = new Map<string, string>();

    for (const { type, flowId, ref, project } of opts.events) {
      if (
        type === EventTypes.ALIAS &&
        flowId !== undefined &&
        ref !== undefined &&
        FlowAliases.isPair({ from: flowId, to: ref, project })
      ) {
        direct.set(flowId, ref);
      }
    }

    return new Map(
      [...direct.keys()].flatMap((from) => {
        const to = FlowAliases.endOf({ direct, from });

        return to === undefined ? [] : [[from, to]];
      }),
    );
  }

  /** Where the pairs lead from `from`; `undefined` when they go round, which moves nothing. */
  private static endOf(opts: {
    direct: ReadonlyMap<string, string>;
    from: string;
  }): string | undefined {
    const seen = new Set([opts.from]);
    let to = opts.from;
    let next = opts.direct.get(to);

    while (next !== undefined) {
      if (seen.has(next)) {
        return undefined;
      }

      seen.add(next);
      to = next;
      next = opts.direct.get(to);
    }

    return to;
  }

  /** Whether the pair `from` to `to` would make the pairs of `events` go round. */
  static closesCycle(opts: { events: IEvent[]; from: string; to: string }): boolean {
    let next: string | undefined = opts.to;
    const direct = new Map(
      opts.events.flatMap(({ type, flowId, ref }) => {
        return type === EventTypes.ALIAS && flowId !== undefined && ref !== undefined
          ? [[flowId, ref]]
          : [];
      }),
    );
    const seen = new Set<string>();

    while (next !== undefined && !seen.has(next)) {
      if (next === opts.from) {
        return true;
      }

      seen.add(next);
      next = direct.get(next);
    }

    return false;
  }

  /** A flow id with a number a flow can have: 1 to 999,999,999, written without leading zeros. */
  static isNumber(opts: { id: string }): boolean {
    return EventConstants.FLOW_NUMBERED.test(opts.id) && EventConstants.FLOW_BOUNDED.test(opts.id);
  }

  /** Two flow ids of one project, the second a numbered one: a line cannot move another project's flow. */
  static isPair(opts: { from: string; to: string; project?: string }): boolean {
    const { from, to, project } = opts;

    return (
      from !== to &&
      EventConstants.FLOW_EXACT.test(from) &&
      FlowAliases.isNumber({ id: to }) &&
      (project === undefined ||
        [from, to].every((id) => {
          return id.startsWith(`${EventConstants.FLOW_PREFIX}-${project}-`);
        }))
    );
  }

  static resolve(opts: { events: IEvent[]; id: string }): string {
    return FlowAliases.of(opts).get(opts.id) ?? opts.id;
  }

  /** The lines with each old id, in `flowId` and in `queue`, put under its new one. */
  static apply(opts: { events: IEvent[]; aliases: ReadonlyMap<string, string> }): IEvent[] {
    const { aliases } = opts;

    if (aliases.size === 0) {
      return opts.events;
    }

    return opts.events.map((event) => {
      if (event.type === EventTypes.ALIAS) {
        return event;
      }

      const flowId = event.flowId === undefined ? undefined : aliases.get(event.flowId);
      const isQueued =
        event.queue?.some((id) => {
          return aliases.has(id);
        }) === true;

      if (flowId === undefined && !isQueued) {
        return event;
      }

      return {
        ...event,
        ...(flowId === undefined ? {} : { flowId }),
        ...(isQueued
          ? {
              queue: [
                ...new Set(
                  event.queue?.map((id) => {
                    return aliases.get(id) ?? id;
                  }),
                ),
              ],
            }
          : {}),
      };
    });
  }
}
