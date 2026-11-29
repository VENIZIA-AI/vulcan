import { VersionFolders } from '@/changelogs/version-folder';
import { Corpora } from '@/common';
import { Chunker } from '@/corpus';
import { describe, expect, test } from 'bun:test';

/** Long enough that the section holding it is not merged into the one before. */
const PADDING = 'padding '.repeat(40);

/** The lines around a probe line, written as `PROBE`, and whether the readers take the probe as code. */
const CASES: { name: string; lines: string[]; isCode: boolean; isOpenAtEnd?: boolean }[] = [
  { name: 'a backtick fence', lines: ['```', 'PROBE', '```'], isCode: true },
  { name: 'a tilde fence', lines: ['~~~', 'PROBE', '~~~'], isCode: true },
  {
    name: 'a shorter fence nested in a longer one',
    lines: ['````md', '```ts', '```', 'PROBE', '````'],
    isCode: true,
  },
  { name: 'backticks nested in tildes', lines: ['~~~', '```', 'PROBE', '~~~'], isCode: true },
  { name: 'tildes do not close backticks', lines: ['```', '~~~', 'PROBE', '```'], isCode: true },
  { name: 'a longer run closes', lines: ['```', '`````', 'PROBE'], isCode: false },
  {
    name: 'a run with text after it does not close',
    lines: ['```', '``` text', 'PROBE', '```'],
    isCode: true,
  },
  { name: 'a run with spaces after it closes', lines: ['```', '```   ', 'PROBE'], isCode: false },
  { name: 'three spaces of indent', lines: ['   ```', 'PROBE', '   ```'], isCode: true },
  { name: 'four spaces of indent', lines: ['    ```', 'PROBE'], isCode: false },
  { name: 'two backticks', lines: ['``', 'PROBE'], isCode: false },
  {
    name: 'a backtick in the info string of a backtick fence',
    lines: ['``` a`b', 'PROBE'],
    isCode: false,
  },
  {
    name: 'a backtick in the info string of a tilde fence',
    lines: ['~~~ a`b', 'PROBE', '~~~'],
    isCode: true,
  },
  { name: 'an unclosed backtick fence', lines: ['```', 'PROBE'], isCode: true, isOpenAtEnd: true },
  { name: 'an unclosed tilde fence', lines: ['~~~ts', 'PROBE'], isCode: true, isOpenAtEnd: true },
];

/** With CRLF line ends no line reads as a fence, so every probe is read as text outside code. */
const ENDINGS = [
  { ending: 'LF', separator: '\n', hasFences: true },
  { ending: 'CRLF', separator: '\r\n', hasFences: false },
];

describe.each(ENDINGS)('fences with $ending line ends', ({ separator, hasFences }) => {
  test.each(CASES)('Chunker: $name', ({ lines, isCode, isOpenAtEnd }) => {
    const body = [
      '## Before',
      PADDING,
      ...lines.flatMap((line) => (line === 'PROBE' ? ['## Inside', PADDING] : [line])),
      '## After',
      PADDING,
    ].join(separator);
    const chunks = Chunker.getInstance().chunk({
      document: { corpus: Corpora.WIKI, path: 'doc.md', title: 'Doc', frontmatter: {}, body },
    });
    const titles = chunks.map((chunk) => chunk.title);

    expect(titles.includes('Inside')).toBe(!(hasFences && isCode));
    expect(titles.includes('After')).toBe(!(hasFences && isOpenAtEnd === true));
  });

  test.each(CASES)('VersionFolders: $name', ({ lines, isCode, isOpenAtEnd }) => {
    const log = [
      '---',
      'version: 1.0.0',
      '---',
      '',
      '## Added',
      '',
      '- **Before** `before-item`: prose',
      ...lines.map((line) => (line === 'PROBE' ? '- **Inside** `inside-item`: prose' : line)),
      '- **After** `after-item`: prose',
    ].join(separator);
    const folder = VersionFolders.parse({ name: '1.0.0', log });

    expect(folder.items.map((item) => item.id)).toEqual([
      'before-item',
      ...(hasFences && isCode ? [] : ['inside-item']),
      ...(hasFences && isOpenAtEnd === true ? [] : ['after-item']),
    ]);
    expect(folder.problems).toEqual([]);
  });
});
