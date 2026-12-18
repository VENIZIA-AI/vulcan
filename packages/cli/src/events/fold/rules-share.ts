import { EventTypes } from '../common/index.ts';
import type { IEvent } from '../common/index.ts';
import type { IRulesShare } from './types.ts';

/** The agents the board tells apart, in the order it lists them; an actor with no prefix of its own is Claude Code. */
const AGENTS: readonly { agent: string; prefix?: string }[] = [
  { agent: 'claude' },
  { agent: 'omp', prefix: 'omp:' },
  { agent: 'antigravity', prefix: 'antigravity:' },
];

/** Whether the rules were looked up: per agent, the sessions that were told to and the ones that did, from the `rules-shown` and `rules-read` lines. */
export class RulesShare {
  /**
   * One row per agent that has such a line. A session is an actor, counted once: `shown` the sessions with a `rules-shown`,
   * `read` those of them with a `rules-read` too (so `read / shown` is at most 1), `readers` every session with a `rules-read`
   * (an agent with no `rules-shown`, Antigravity, has only these). A read through the atlas server has no session and is not here.
   */
  static of(opts: { events: IEvent[] }): IRulesShare[] {
    const shown = new Map<string, Set<string>>();
    const readers = new Map<string, Set<string>>();

    for (const line of opts.events) {
      const sessions =
        line.type === EventTypes.RULES_SHOWN
          ? shown
          : line.type === EventTypes.RULES_READ
            ? readers
            : undefined;

      if (sessions !== undefined) {
        const agent = RulesShare.agentOf({ actor: line.actor });

        sessions.set(agent, (sessions.get(agent) ?? new Set<string>()).add(line.actor));
      }
    }

    return AGENTS.flatMap(({ agent }) => {
      const told = shown.get(agent) ?? new Set<string>();
      const read = readers.get(agent) ?? new Set<string>();

      return told.size + read.size === 0
        ? []
        : [
            {
              agent,
              shown: told.size,
              read: [...told].filter((actor) => {
                return read.has(actor);
              }).length,
              readers: read.size,
            },
          ];
    });
  }

  private static agentOf(opts: { actor: string }): string {
    return (
      AGENTS.find(({ prefix }) => {
        return prefix !== undefined && opts.actor.startsWith(prefix);
      })?.agent ?? 'claude'
    );
  }
}
