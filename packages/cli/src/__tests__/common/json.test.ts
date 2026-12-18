import { describe, expect, test } from 'bun:test';
import { JSONValue } from '../../common/json.ts';

describe('JSONValue.parse', () => {
  test('reads JSON and answers undefined for text that is not JSON', () => {
    expect(JSONValue.parse({ text: '{"a":1}' })).toEqual({ a: 1 });
    expect(JSONValue.parse({ text: 'null' })).toBeNull();
    expect(JSONValue.parse({ text: '{"a":' })).toBeUndefined();
    expect(JSONValue.parse({ text: '' })).toBeUndefined();
  });
});
