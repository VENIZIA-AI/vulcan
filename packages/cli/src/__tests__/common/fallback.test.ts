import { describe, expect, test } from 'bun:test';
import { Fallback } from '../../common/fallback.ts';

const throwing = (): never => {
  throw new Error('unreadable');
};

describe('Fallback', () => {
  test('of answers what read returns, a falsy value included', () => {
    expect(
      Fallback.of({
        read: () => {
          return 'value';
        },
        orElse: undefined,
      }),
    ).toBe('value');
    expect(
      Fallback.of({
        read: () => {
          return 0;
        },
        orElse: 1,
      }),
    ).toBe(0);
    expect(
      Fallback.of({
        read: () => {
          return null;
        },
        orElse: {},
      }),
    ).toBeNull();
  });

  test('of answers orElse when read throws, and runs read once', () => {
    let calls = 0;
    const fallback = { kept: [] };

    expect(
      Fallback.of({
        read: () => {
          calls += 1;

          return throwing();
        },
        orElse: fallback,
      }),
    ).toBe(fallback);
    expect(calls).toBe(1);
  });
});
