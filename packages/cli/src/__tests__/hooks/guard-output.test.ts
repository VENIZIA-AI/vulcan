import { describe, expect, test } from 'bun:test';
import { GuardOutput } from '../../hooks/guard-pipeline/index.ts';

const ask = { decision: 'ask' as const, reason: 'why' };

const deny = { decision: 'deny' as const, reason: 'no' };

describe('GuardOutput.render', () => {
  test('Claude and omp: nothing for an allow, permissionDecision for the rest', () => {
    for (const agent of ['claude', 'omp']) {
      expect(GuardOutput.render({ agent, outcome: undefined })).toBeUndefined();
      expect(
        JSON.parse(GuardOutput.render({ agent, outcome: ask }) ?? '').hookSpecificOutput,
      ).toMatchObject({
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: 'why',
      });
      expect(
        JSON.parse(GuardOutput.render({ agent, outcome: deny }) ?? '').permissionDecision,
      ).toBe('deny');
    }
  });

  test('Antigravity: always a decision, an allow with no reason', () => {
    expect(GuardOutput.render({ agent: 'antigravity', outcome: undefined })).toBe(
      '{"decision":"allow"}',
    );
    expect(GuardOutput.render({ agent: 'antigravity', outcome: ask })).toBe(
      '{"decision":"ask","reason":"why"}',
    );
    expect(GuardOutput.render({ agent: 'antigravity', outcome: deny })).toBe(
      '{"decision":"deny","reason":"no"}',
    );
  });

  test('Codex: nothing for an allow, and an ask is a deny that says a human must confirm', () => {
    expect(GuardOutput.render({ agent: 'codex', outcome: undefined })).toBeUndefined();

    const asked = JSON.parse(GuardOutput.render({ agent: 'codex', outcome: ask }) ?? '');

    // Only the nested shape: the top-level fields were never printed to Codex.
    expect(Object.keys(asked)).toEqual(['hookSpecificOutput']);
    expect(asked.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(asked.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(asked.hookSpecificOutput.permissionDecisionReason).toContain('why');
    expect(asked.hookSpecificOutput.permissionDecisionReason).toContain(
      'a human must confirm this',
    );
    expect(
      JSON.parse(GuardOutput.render({ agent: 'codex', outcome: deny }) ?? '').hookSpecificOutput
        .permissionDecisionReason,
    ).toBe('no');
  });
});
