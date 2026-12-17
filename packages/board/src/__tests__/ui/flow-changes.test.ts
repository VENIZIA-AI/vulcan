import { describe, expect, test } from 'bun:test';
import type { IFlowEvent } from '../../../../cli/src/events/fold/types.ts';
import { BoardFlowChanges } from '../../ui/state/flow-changes.ts';

const translate = (key: string): string => {
  return key;
};

const flowLine = (minute: number, more: Partial<IFlowEvent> = {}): IFlowEvent => {
  return {
    id: `line-${minute}`,
    flowId: 'F-1',
    ts: `2026-12-11T08:0${minute}:00.000Z`,
    action: 'flow',
    actor: 'ignis',
    summary: 'Fix the winston exit',
    source: 'cli',
    isTitle: true,
    ...more,
  };
};

const said = (state: 'doing' | 'done') => {
  return { state, by: 'ignis', at: '2026-12-11T08:00:00.000Z' };
};

describe('BoardFlowChanges', () => {
  const events = [
    flowLine(1, { said: said('doing'), steps: [{ text: 'a', done: false }] }),
    flowLine(2, { said: said('doing'), steps: [{ text: 'a', done: false }] }),
    flowLine(3, { steps: [{ text: 'a', done: true }], next: 'merge' }),
    flowLine(4, { said: said('done'), next: 'merge' }),
  ];

  test('each line says only what it changed, and a line that changed nothing is left out', () => {
    expect(
      BoardFlowChanges.linesOf({ events, translate }).map((line) => {
        return line.summary;
      }),
    ).toEqual([
      'Fix the winston exit · st.doing · col.steps 0/1',
      'col.steps 1/1 · dt.next: merge',
      'st.doing → st.done',
    ]);
  });

  test('a step edited or one done while another reopens is a change, though the count stays', () => {
    const lines = BoardFlowChanges.linesOf({
      events: [
        flowLine(1, {
          steps: [
            { text: 'a', done: true },
            { text: 'b', done: false },
          ],
        }),
        flowLine(2, {
          steps: [
            { text: 'a', done: false },
            { text: 'b', done: true },
          ],
        }),
        flowLine(3, {
          steps: [
            { text: 'a', done: false },
            { text: 'c', done: true },
          ],
        }),
      ],
      translate,
    });

    expect(lines).toHaveLength(3);
  });

  test('clearing the next step is a change', () => {
    const lines = BoardFlowChanges.linesOf({
      events: [flowLine(1, { next: 'merge' }), flowLine(2, {})],
      translate,
    });

    expect(
      lines.map((line) => {
        return line.summary;
      }),
    ).toEqual(['Fix the winston exit · dt.next: merge', 'dt.next: -']);
  });

  test('a line that is not a flow line stays as it is', () => {
    const commit = flowLine(5, { id: 'c', action: 'commit', isTitle: false, summary: 'commit' });

    expect(BoardFlowChanges.linesOf({ events: [commit], translate })).toEqual([commit]);
  });
});
