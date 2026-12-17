import { SpawnUtility } from '@venizia/dev-configs/testing';
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { OkfFrontmatter } from '../../spec/frontmatter.ts';
import { FrontmatterShapes } from '../helpers/frontmatter-timing.helper.ts';

const split = (text: string) => {
  return OkfFrontmatter.split({ text });
};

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
    ['a blank line after the closing line', '---\na: 1\n---\n\nbody', 'a: 1', '\nbody'],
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
    ['a lone CR after the opening line', '---\ra: 1\n---\n'],
    ['lone CR line endings', '---\ra: 1\r---\rbody'],
    ['a lone CR after the closing line', '---\na: 1\n---\rbody\n'],
    ['a comment after the closing dashes', '---\na: 1\n--- #comment\nbody'],
    ['a no-break space after the closing dashes', '---\na: 1\n---\u{a0}\nbody'],
    ['a form feed after the closing dashes', '---\na: 1\n---\f\nbody'],
    ['a line separator after the closing dashes', '---\na: 1\n---\u{2028}\nbody'],
    ['a NUL after the closing dashes', '---\na: 1\n---\0\nbody'],
  ])('no block: %s', (_name, text) => {
    expect(split(text)).toEqual({ yaml: undefined, body: text });
  });
});

describe('OkfFrontmatter.split: time on a large file', () => {
  const HELPER = join(import.meta.dir, '..', 'helpers', 'frontmatter-timing.helper.ts');

  // A running regular expression cannot be stopped in its own process: the child's timeout is the time bound.
  const answerOf = (opts: { name: string }): string => {
    return SpawnUtility.spawnSyncBounded({
      cmd: [process.execPath, HELPER, opts.name],
      timeout: 5_000,
    }).stdout.toString();
  };

  test.each(Object.keys(FrontmatterShapes.NO_BLOCK))(
    'no block, in linear time: %s',
    (name) => {
      expect(answerOf({ name })).toBe('no block');
    },
    15_000,
  );

  test('a very large block is still found', () => {
    expect(answerOf({ name: FrontmatterShapes.LARGE_BLOCK })).toBe('body');
  }, 15_000);
});
