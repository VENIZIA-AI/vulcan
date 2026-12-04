import { JsonValue } from '../../common/index.ts';
import { describe, expect, test } from 'bun:test';
import { Fallback } from '../../common/fallback.ts';

const throwing = (): never => {
  throw new Error('unreadable');
};

describe('Fallback', () => {
  test('of answers what read returns, a falsy value included', () => {
    expect(Fallback.of({ read: () => 'value', orElse: undefined })).toBe('value');
    expect(Fallback.of({ read: () => 0, orElse: 1 })).toBe(0);
    expect(Fallback.of({ read: () => null, orElse: {} })).toBeNull();
  });

  test('of answers otherwise when read throws, and runs read once', () => {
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

  test('parseJson reads JSON and answers undefined for text that is not JSON', () => {
    expect(JsonValue.parse({ text: '{"a":1}' })).toEqual({ a: 1 });
    expect(JsonValue.parse({ text: 'null' })).toBeNull();
    expect(JsonValue.parse({ text: '{"a":' })).toBeUndefined();
    expect(JsonValue.parse({ text: '' })).toBeUndefined();
  });
});
