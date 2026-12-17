import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { FlowFold } from '../../../cli/src/events/fold/fold.ts';
import { sampleLines } from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';

/** The data of the sample day, with the ids made from the times so that nothing changes between runs. */
export const sampleData = (opts: { base?: number } = {}): IBoardData => {
  const log = FlowFold.fromLog({ events: sampleLines(opts) });
  const { flows, decisions } = FlowFold.fold({ events: log.events, owner: 'Ana' });

  const idOf = (event: { flowId: string; ts: string; action: string }): string => {
    return `${event.flowId}:${event.ts}:${event.action}`;
  };

  return {
    title: 'Acme Board',
    owner: 'Ana',
    key: 'acme',
    shapes: {},
    generatedAt: '2026-11-03T10:00:00.000Z',
    since: '2026-10-27T10:00:00.000Z',
    flows: flows.map((flow) => {
      const events = flow.events.map((event) => {
        return { ...event, id: idOf(event) };
      });
      const ask = flow.events.find((event) => {
        return event.needsOwner === true;
      });
      const last = events.at(-1);

      return {
        ...flow,
        events,
        lastId: last === undefined ? flow.lastId : last.id,
        ...(ask === undefined ? {} : { askId: idOf(ask) }),
      };
    }),
    decisions,
    agents: Object.fromEntries(
      Object.entries(log.agents).map(([name, agent]) => {
        return [
          name,
          agent.latest === undefined
            ? agent
            : {
                ...agent,
                latest: { ...agent.latest, id: `${name}:${agent.latest.ts}:${agent.latest.type}` },
              },
        ];
      }),
    ),
    sources: ['event log: 18 line(s) in .agents/local/events', 'github: left out (--no-github)'],
  };
};
