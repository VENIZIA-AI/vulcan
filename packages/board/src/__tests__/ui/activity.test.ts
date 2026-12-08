import { describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../../cli/src/board/common/index.ts';
import { FlowFold } from '../../../../cli/src/events/fold/fold.ts';
import { BoardLanguages } from '../../ui/common/constants.ts';
import { DICTIONARY } from '../../ui/i18n/dictionary.ts';
import { BoardCards } from '../../ui/state/cards.ts';
import { BoardView } from '../../ui/state/view.ts';
import { EventLog } from '../../../../cli/src/events/log.ts';
import { line } from '../../../../cli/src/__tests__/helpers/log-lines.helper.ts';

/** The page's translate step (ARDOR i18n over `BoardConfiguration`): a key with no entry in the language is its own text. */
const en = (key: string): string => DICTIONARY[BoardLanguages.EN][key] ?? key;
const commit = line({
  minute: 0,
  kind: 'commit',
  actor: 'api-lead',
  flow: 'F-1',
  summary: 'the bucket',
  ref: 'abc1234',
});
const usage = EventLog.build({
  type: 'usage',
  summary: 'tokens',
  actor: 'api-lead',
  source: 'claude-hook',
  flowId: 'F-1',
  now: Date.parse(commit.ts) + 40 * 60_000,
});

describe('an agent card: state and latest from the newest line of any type', () => {
  test('a usage line hours after the last summary makes the agent working now, with the usage as its latest', () => {
    const { agents } = FlowFold.fromLog({ events: [commit, usage] });

    expect(agents['api-lead']).toMatchObject({
      state: 'working',
      checkedAt: usage.ts,
      current: 'the bucket',
      latest: { type: 'usage', ts: usage.ts },
    });
  });

  test('a subagent stop and a sent message are each the newest activity, with the other end of the message', () => {
    const stop = line({ minute: 50, kind: 'subagent-stop', actor: 'api-lead', summary: 'Explore' });
    const sent = line({
      minute: 55,
      kind: 'msg-sent',
      actor: 'api-lead',
      flow: 'F-1',
      summary: 'ready for review',
      ref: 'to:web-lead',
    });

    expect(FlowFold.fromLog({ events: [commit, stop] }).agents['api-lead'].latest).toMatchObject({
      type: 'subagent-stop',
      summary: 'Explore',
    });
    expect(FlowFold.fromLog({ events: [commit, stop, sent] }).agents['api-lead']).toMatchObject({
      checkedAt: sent.ts,
      latest: { type: 'msg-sent', peer: 'web-lead', summary: 'ready for review' },
    });
  });

  test('the harness waiting for a prompt is not activity', () => {
    const prompt = line({
      minute: 70,
      kind: 'needs-owner',
      actor: 'api-lead',
      flow: 'F-1',
      summary: 'idle_prompt',
    });

    expect(FlowFold.fromLog({ events: [commit, prompt] }).agents['api-lead']).toMatchObject({
      checkedAt: commit.ts,
      latest: { type: 'commit' },
    });
  });
});

describe('a message shows once on the agents pane, under its sender', () => {
  test('the sender card has it as its latest message; the receiver card does not repeat it', () => {
    const sent = line({
      minute: 5,
      kind: 'msg-sent',
      actor: 'web-lead',
      flow: 'F-1',
      summary: 'design review at 3 pm',
      ref: 'to:api-lead',
    });
    const log = FlowFold.fromLog({ events: [commit, sent] });
    const { flows } = FlowFold.fold({ events: log.events, owner: 'Ana' });
    const data: IBoardData = {
      title: 't',
      owner: 'Ana',
      key: 'k',
      shapes: {},
      generatedAt: sent.ts,
      since: commit.ts,
      flows,
      decisions: {},
      agents: log.agents,
      sources: [],
    };
    const views = BoardView.flowsOf({ data, showAll: false });
    const events = BoardView.eventsOf({ data, showAll: false });
    const now = Date.parse(sent.ts);
    const rows = BoardView.rowsOf({ data, flows: views, events, translate: en, now });

    const cardOf = (name: string) => {
      const row = rows.find((one) => one.n === name);

      if (row === undefined) {
        throw new Error(`no row for ${name}`);
      }

      return BoardCards.agentOf({ data, events, views, row, doc: data.agents[name], now });
    };

    expect(cardOf('api-lead').message).toBeUndefined();
    // The sender's newest line is the message itself, so it is its Latest, not a second row.
    expect(cardOf('web-lead').activity).toMatchObject({ type: 'msg-sent', peer: 'api-lead' });
    expect(cardOf('web-lead').message).toBeUndefined();
  });
});
