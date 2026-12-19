import { describe, expect, test } from 'bun:test';
import { FlowFold } from '../../../../cli/src/events/fold/fold.ts';
import { EventLog } from '../../../../cli/src/events/log.ts';
import { line } from '../../../../cli/src/__tests__/helpers/log-lines.helper.ts';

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
