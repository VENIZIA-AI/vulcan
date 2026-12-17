import { describe, expect, test } from 'bun:test';
import { GuardFailure, GuardTools } from '../../hooks/guard-pipeline/index.ts';
import { NOT_REPAIRS, REPAIRS } from '../helpers/repair-lines.helper.ts';

const call = (opts: { tool: string; command?: string }) => {
  return {
    tool: opts.tool,
    command: opts.command,
    filePath: undefined,
    cwd: '/p',
  };
};

describe('GuardFailure.decide, a guard that started and did not finish', () => {
  test('a shell call is denied, held or not', () => {
    for (const isHeld of [false, true]) {
      const result = GuardFailure.decide({
        call: call({ tool: GuardTools.BASH, command: 'ls' }),
        isHeld,
        why: 'x',
      });

      expect(result?.decision).toBe('deny');
      expect(result?.reason).toContain('(x)');
    }
  });

  test('a write or an edit asks, and is denied where every ask is held', () => {
    for (const tool of [
      GuardTools.WRITE,
      GuardTools.EDIT,
      GuardTools.MULTI_EDIT,
      GuardTools.NOTEBOOK_EDIT,
    ]) {
      expect(GuardFailure.decide({ call: call({ tool }), isHeld: false, why: 'x' })?.decision).toBe(
        'ask',
      );
      expect(GuardFailure.decide({ call: call({ tool }), isHeld: true, why: 'x' })?.decision).toBe(
        'deny',
      );
    }
  });

  test('a call that could not be read is treated as a write', () => {
    expect(GuardFailure.decide({ call: undefined, isHeld: false, why: 'x' })?.decision).toBe('ask');
    expect(GuardFailure.decide({ call: undefined, isHeld: true, why: 'x' })?.decision).toBe('deny');
  });

  test('a tool no guard covers is allowed', () => {
    expect(
      GuardFailure.decide({ call: call({ tool: 'Read' }), isHeld: true, why: 'x' }),
    ).toBeUndefined();
  });

  test('a repair line passes whichever guard threw; the same line with a second command does not', () => {
    for (const command of REPAIRS) {
      expect(
        GuardFailure.decide({
          call: call({ tool: GuardTools.BASH, command }),
          isHeld: true,
          why: 'x',
        }),
        command,
      ).toBeUndefined();
    }

    for (const command of [...NOT_REPAIRS, 'bun install; rm -rf x']) {
      expect(
        GuardFailure.decide({
          call: call({ tool: GuardTools.BASH, command }),
          isHeld: false,
          why: 'x',
        })?.decision,
        command,
      ).toBe('deny');
    }
  });
});
