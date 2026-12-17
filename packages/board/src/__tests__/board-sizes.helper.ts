import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { FlowFold } from '../../../cli/src/events/fold/fold.ts';
import { EventLog } from '../../../cli/src/events/index.ts';
import { line, sampleLines } from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';

const HOUR = 60;

/** The sample day with what the size checks need on the page: steps, tokens, a pull request link and an earlier agent. */
export class BoardSizesSample {
  static of(opts: { base: number }): IBoardData {
    const { base } = opts;

    const usage = (entry: { flow: string; actor: string; agent?: string; out: number }) => {
      return EventLog.build({
        type: 'usage',
        summary: 'tokens',
        actor: entry.actor,
        source: 'claude-hook',
        flowId: entry.flow,
        usage: {
          model: 'claude-sonnet-5-5',
          ...(entry.agent === undefined ? {} : { agent: entry.agent }),
          input: 12_345,
          output: entry.out,
          cacheRead: 91_234_567,
          cacheWrite: 890_123,
          thinking: Math.floor(entry.out / 3),
        },
        mark: { offset: 1 },
        now: base + 88 * 60_000,
      });
    };

    const log = FlowFold.fromLog({
      events: [
        line({
          base: base - 48 * HOUR * 60_000,
          minute: 0,
          kind: 'session-start',
          actor: 'pnt-old-1',
          summary: 'startup claude-sonnet-5-5',
        }),
        ...sampleLines({ base }),
        EventLog.build({
          type: 'flow',
          summary: 'Event log: the kinds of line, the log file and what the board reads from it',
          actor: 'pnt-vulcan-1',
          source: 'cli',
          flowId: 'F-1',
          context: 'The board needs one place that holds what every agent did.',
          next: 'waiting for the review',
          steps: [
            { text: 'write the kinds', done: true },
            { text: 'open the pull request', done: false },
          ],
          apps: ['acme-api', 'acme-web'],
          due: new Date(base + 30 * HOUR * 60_000).toISOString().slice(0, 10),
          order: 1,
          now: base + 87 * 60_000,
        }),
        usage({ flow: 'F-1', actor: 'pnt-vulcan-1', out: 4_210_000 }),
        usage({ flow: 'F-1', actor: 'pnt-vulcan-1', agent: 'Explore', out: 90_000 }),
      ],
    });
    const { flows, decisions } = FlowFold.fold({ events: log.events, owner: 'Ana' });

    return {
      title: 'Acme Board',
      owner: 'Ana',
      key: 'acme',
      shapes: {},
      generatedAt: new Date(base + 100 * 60_000).toISOString(),
      since: new Date(base - 60_000).toISOString(),
      flows: flows.map((flow) => {
        return {
          ...flow,
          events: flow.events.map((event) => {
            return event.action === 'pr'
              ? { ...event, link: 'https://github.com/acme/app/pull/662' }
              : event;
          }),
          ...(log.tokens[flow.id] === undefined ? {} : { tokens: log.tokens[flow.id] }),
        };
      }),
      decisions,
      agents: log.agents,
      sources: ['event log: 22 line(s) in .agents/local/events'],
    };
  }
}
