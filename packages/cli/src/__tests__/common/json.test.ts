import { describe, expect, test } from 'bun:test';
import { JsonValue } from '../../common/json.ts';

describe('JsonValue.parse', () => {
  test('reads JSON and answers undefined for text that is not JSON', () => {
    expect(JsonValue.parse({ text: '{"a":1}' })).toEqual({ a: 1 });
    expect(JsonValue.parse({ text: 'null' })).toBeNull();
    expect(JsonValue.parse({ text: '{"a":' })).toBeUndefined();
    expect(JsonValue.parse({ text: '' })).toBeUndefined();
  });
});
