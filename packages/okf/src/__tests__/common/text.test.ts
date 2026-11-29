import { describe, expect, test } from 'bun:test';
import { TextValue } from '../../common/text.ts';

describe('TextValue.escapeLiteral', () => {
  test('writes a regular expression that matches exactly the text', () => {
    const text = 'a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o-p/<q>';
    const pattern = new RegExp(`^${TextValue.escapeLiteral({ text })}$`);

    expect(pattern.test(text)).toBe(true);
    expect(pattern.test(text.replace('.', 'x'))).toBe(false);
    expect(TextValue.escapeLiteral({ text: '-/<>' })).toBe('-/<>');
    expect(TextValue.escapeLiteral({ text: 'v1.2+' })).toBe('v1\\.2\\+');
  });

  // A lone brace or bracket still matches unescaped without the `u` flag, so the output is compared.
  test('escapes both braces and the closing bracket', () => {
    expect(TextValue.escapeLiteral({ text: '{' })).toBe('\\{');
    expect(TextValue.escapeLiteral({ text: '}' })).toBe('\\}');
    expect(TextValue.escapeLiteral({ text: ']' })).toBe('\\]');
  });
});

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
