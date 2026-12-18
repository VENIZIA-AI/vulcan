import { describe, expect, test } from 'bun:test';
import { BoardRules } from '../ui/state/rules.ts';

describe('BoardRules.label: the rules lookups of one agent, as read over shown', () => {
  test('read of the sessions told to look, as a count and a share', () => {
    expect(BoardRules.label({ share: { agent: 'claude', shown: 4, read: 3, readers: 3 } })).toBe(
      'claude 3/4 (75%)',
    );
  });

  test('an agent with no rules-shown line is n/a, whatever it read', () => {
    expect(
      BoardRules.label({ share: { agent: 'antigravity', shown: 0, read: 0, readers: 2 } }),
    ).toBe('antigravity n/a');
  });

  test('none read is 0/N, not n/a', () => {
    expect(BoardRules.label({ share: { agent: 'omp', shown: 2, read: 0, readers: 0 } })).toBe(
      'omp 0/2 (0%)',
    );
  });

  test('the whole line joins the agents, and is empty with no rows', () => {
    expect(BoardRules.line({ shares: [] })).toBe('');
    expect(
      BoardRules.line({
        shares: [
          { agent: 'claude', shown: 1, read: 1, readers: 1 },
          { agent: 'antigravity', shown: 0, read: 0, readers: 1 },
        ],
      }),
    ).toBe('claude 1/1 (100%) · antigravity n/a');
  });
});
