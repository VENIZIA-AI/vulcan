import { describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../../cli/src/board/common/index.ts';
import type { IFlowEvent } from '../../../../cli/src/events/fold/types.ts';
import { BoardAgentInfo } from '../../ui/state/agent-info.ts';
import { sampleData } from '../sample-data.helper.ts';

const sample = sampleData({ base: Date.UTC(2026, 11, 11, 8) });

const flow = sample.flows.find((one) => {
  return one.id !== 'Unsorted';
});

describe('BoardAgentInfo.of: the open pull requests of an agent', () => {
  test('one the code host lists under a login counts for the agent that holds its flow, until it is merged', () => {
    if (flow === undefined) {
      throw new Error('the sample day has no flow');
    }

    const data: IBoardData = { ...sample, flows: [{ ...flow, holder: 'ignis' }] };
    const opened: IFlowEvent = {
      id: 'gh:a/b#7:pr',
      flowId: flow.id,
      ts: '2026-12-11T08:00:00.000Z',
      action: 'pr',
      actor: 'octocat',
      status: 'open',
      summary: '#7 a fix',
      source: 'github',
      ref: { repo: 'a/b', pr: 7 },
    };
    const merged: IFlowEvent = { ...opened, id: 'gh:a/b#7:merge', action: 'merge', status: 'done' };

    const countOf = (name: string, events: IFlowEvent[]) => {
      return BoardAgentInfo.of({ data, events, name }).open.length;
    };

    expect(countOf('ignis', [opened])).toBe(1);
    expect(countOf('ardor', [opened])).toBe(0);
    expect(countOf('ignis', [opened, merged])).toBe(0);
  });
});
