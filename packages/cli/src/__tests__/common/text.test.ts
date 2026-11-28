import { describe, expect, test } from 'bun:test';
import { TextValue } from '../../common/text.ts';

describe('TextValue.messageOf', () => {
  test('reads the message of an Error and of a subclass', () => {
    expect(TextValue.messageOf({ error: Error('plain') })).toBe('plain');
    expect(TextValue.messageOf({ error: TypeError('typed') })).toBe('typed');
    expect(TextValue.messageOf({ error: Error('') })).toBe('');
  });

  test('writes anything else as a string', () => {
    expect(TextValue.messageOf({ error: 'text' })).toBe('text');
    expect(TextValue.messageOf({ error: { message: 'not an Error' } })).toBe('[object Object]');
    expect(TextValue.messageOf({ error: undefined })).toBe('undefined');
  });
});
