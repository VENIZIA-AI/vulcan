import { describe, expect, test } from 'bun:test';
import { FlowFold } from '../../events/fold/fold.ts';
import { line } from '../helpers/log-lines.helper.ts';

const harnessOf = (opts: { sources: string[] }): string | undefined => {
  const lines = opts.sources.map((source, index) => {
    return line({
      minute: index,
      kind: 'session-start',
      actor: 'pnt-vulcan-1',
      summary: 'startup',
      source,
    });
  });

  return FlowFold.fromLog({ events: lines }).agents['pnt-vulcan-1']?.harness;
};

describe('the harness a session start names', () => {
  test.each([
    ['claude-hook', 'Claude Code'],
    ['omp-hook', 'omp'],
    ['antigravity-hook', 'Antigravity'],
  ])('a start from %s is %s', (source, harness) => {
    expect(harnessOf({ sources: [source] })).toBe(harness);
  });

  test('a start from another hook replaces the harness of an earlier one', () => {
    expect(harnessOf({ sources: ['claude-hook', 'omp-hook'] })).toBe('omp');
    expect(harnessOf({ sources: ['omp-hook', 'claude-hook'] })).toBe('Claude Code');
  });

  test('a start from no hook keeps the harness it had', () => {
    expect(harnessOf({ sources: ['antigravity-hook', 'cli'] })).toBe('Antigravity');
    expect(harnessOf({ sources: ['cli'] })).toBeUndefined();
  });
});
