import { describe, expect, test } from 'bun:test';
import { OkfFrontmatter } from '../../spec/frontmatter.ts';

const split = (text: string) => OkfFrontmatter.split({ text });

describe('OkfFrontmatter.split: what is a block', () => {
  test.each([
    ['LF', '---\na: 1\n---\nbody\n', 'a: 1', 'body\n'],
    ['CRLF, the body as written', '---\r\na: 1\r\n---\r\nx\r\ny\r\n', 'a: 1', 'x\r\ny\r\n'],
    ['closed at the end of the file', '---\na: 1\n---', 'a: 1', ''],
    ['closed at the end of a CRLF file', '---\r\na: 1\r\n---', 'a: 1', ''],
    ['CRLF, the yaml as LF', '---\r\na: 1\r\nb: 2\r\n---\r\n', 'a: 1\nb: 2', ''],
    ['spaces and tabs after the opening line', '--- \t\na: 1\n---\nbody', 'a: 1', 'body'],
    ['spaces and tabs after the closing line', '---\na: 1\n---\t \r\nbody', 'a: 1', 'body'],
    ['spaces after a closing line at the end', '---\na: 1\n---  ', 'a: 1', ''],
    ['an empty block', '---\n---\nbody\n', '', 'body\n'],
    ['an empty block and nothing else', '---\n---', '', ''],
    ['an empty block with spaces on both lines', '--- \r\n---\t\r\nbody', '', 'body'],
    ['an empty block, a later rule', '---\n---\nbody\n\n---\nmore\n', '', 'body\n\n---\nmore\n'],
    ['a block of one blank line', '---\n\n---\nbody', '', 'body'],
    ['a second block', '---\na: 1\n---\n---\nb: 2\n---\n', 'a: 1', '---\nb: 2\n---\n'],
    ['text after dashes inside', '---\na: 1\n---x\n---\nbody', 'a: 1\n---x', 'body'],
  ])('a block: %s', (_name, text, yaml, body) => {
    expect(split(text)).toEqual({ yaml, body });
  });

  test.each([
    ['text after the opening dashes', '---x\na: 1\n---\n'],
    ['text after a space on the opening line', '--- x\na: 1\n---\n'],
    ['four dashes opening', '----\na: 1\n---\n'],
    ['text after the closing dashes', '---\na: 1\n---x\nbody\n'],
    ['text after a space on the closing line', '---\na: 1\n--- x\nbody\n'],
    ['four dashes closing', '---\na: 1\n----\nbody\n'],
    ['an indented closing line', '---\na: 1\n ---\nbody\n'],
    ['no closing line', '---\r\na: 1\r\nbody\r\n'],
    ['a byte order mark', '\u{feff}---\na: 1\n---\n'],
    ['a leading blank line', '\n---\na: 1\n---\n'],
    ['a leading space', ' ---\na: 1\n---\n'],
    ['one line', '---'],
  ])('no block: %s', (_name, text) => {
    expect(split(text)).toEqual({ yaml: undefined, body: text });
  });
});

describe('OkfFrontmatter.split: time on a large file', () => {
  const SIZE = 4_000_000;
  const BOUND_MS = 2_000;
  const filled = (unit: string): string => unit.repeat(Math.ceil(SIZE / unit.length));
  const spaces = ' '.repeat(SIZE);

  test.each([
    ['a long run of spaces on an unfinished opening line', `---${spaces}x`],
    ['a long run of spaces after the opening line', `---\n${spaces}`],
    ['near-closing lines with long runs of spaces', `---\n${filled(`---${' '.repeat(1_000)}x\n`)}`],
    ['one near-closing line with a very long run', `---\n---${spaces}x`],
    ['many near-closing lines', `---\n${filled('---x\n----\n--- x\n')}`],
    ['many CRLF blank lines', `---\r\n${filled('\r\n')}`],
    ['one very long line of dashes', `---\n${filled('-')}`],
  ])('no block, in linear time: %s', (_name, text) => {
    const started = performance.now();
    const { yaml } = split(text);

    expect(performance.now() - started).toBeLessThan(BOUND_MS);
    expect(yaml).toBeUndefined();
  });

  test('a very large block is still found', () => {
    const text = `---\n${filled('a: 1\n')}---\nbody`;
    const started = performance.now();
    const { body } = split(text);

    expect(performance.now() - started).toBeLessThan(BOUND_MS);
    expect(body).toBe('body');
  });
});
