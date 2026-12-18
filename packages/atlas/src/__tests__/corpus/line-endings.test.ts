import { VersionFolders } from '#src/changelogs/version-folder';
import { Corpora } from '#src/common/index';
import { Chunker, CorpusLoader } from '#src/corpus/index';
import { describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Past the oversized limit, so the section pages at a blank line. */
const LONG = Array.from({ length: 80 }, (_, index) => {
  return [`paragraph ${index} ${'word '.repeat(20)}`, ''];
}).flat();

const BODY = [
  '## Before',
  'padding '.repeat(40),
  '',
  '```md',
  '## Inside',
  'padding '.repeat(40),
  '```',
  '',
  '## Long',
  ...LONG,
];

const LOG = [
  '---',
  'version: 1.0.0',
  '---',
  'The line.',
  'Its second line.',
  '',
  '## Added',
  '',
  '- **Before** `before-item`: prose',
  '```md',
  '- **Inside** `inside-item`: prose',
  '## Changed',
  '```',
  '- **After** `after-item`: prose',
  '- a bullet that is no item',
];

/** The unclosed fence opens on line 9 of the file. */
const BROKEN = [
  '---',
  'title: Broken',
  '---',
  '',
  '## Setup',
  '',
  'Run it.',
  '',
  '```ts',
  'run();',
];

const chunksOf = (opts: { body: string }) => {
  return Chunker.getInstance().chunk({
    document: { corpus: Corpora.WIKI, path: 'doc.md', title: 'Doc', frontmatter: {}, ...opts },
  });
};

/** Every other line ends in CRLF. */
const mixedOf = (opts: { lines: string[] }): string => {
  return opts.lines
    .map((line, index) => {
      return `${line}${index % 2 === 0 ? '\r\n' : '\n'}`;
    })
    .join('')
    .trimEnd();
};

/** The open-fence warnings of one file, read from disk and chunked. */
const fenceWarningsOf = (opts: { text: string }): string[] => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-line-endings-'));
  const warnSpy = spyOn(console, 'error').mockImplementation(() => {
    return undefined;
  });

  try {
    writeFileSync(join(root, 'broken.md'), opts.text);

    const [document] = CorpusLoader.getInstance().load({
      roots: [{ corpus: Corpora.WIKI, directory: root }],
    });

    Chunker.getInstance().chunk({ document });

    return warnSpy.mock.calls
      .map((call) => {
        return String(call[0]);
      })
      .filter((line) => {
        return line.includes('open fence');
      });
  } finally {
    warnSpy.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
};

describe.each([
  {
    ending: 'LF',
    textOf: (opts: { lines: string[] }) => {
      return opts.lines.join('\n');
    },
  },
  {
    ending: 'CRLF',
    textOf: (opts: { lines: string[] }) => {
      return opts.lines.join('\r\n');
    },
  },
  { ending: 'mixed', textOf: mixedOf },
])('$ending line ends read as LF', ({ textOf }) => {
  test('Chunker: the same chunks, ids and contents', () => {
    const expected = chunksOf({ body: BODY.join('\n').trimEnd() });

    expect(
      expected.map((chunk) => {
        return chunk.id;
      }),
    ).toEqual(['wiki:doc.md#before', 'wiki:doc.md#long', 'wiki:doc.md#long-part2']);
    expect(chunksOf({ body: textOf({ lines: BODY }).trimEnd() })).toEqual(expected);
  });

  test('VersionFolders: the same items, intro, bodies and file lines', () => {
    const text = textOf({ lines: LOG });
    const folder = VersionFolders.parse({ name: '1.0.0', log: text });
    const fileLines = text.split('\n');

    expect(folder).toEqual(VersionFolders.parse({ name: '1.0.0', log: LOG.join('\n') }));
    expect(
      folder.items.map((item) => {
        return [item.id, item.line];
      }),
    ).toEqual([
      ['before-item', 9],
      ['after-item', 14],
    ]);

    for (const item of folder.items) {
      expect(fileLines[item.line - 1]).toContain(item.id);
    }

    expect(
      folder.problems.map((problem) => {
        return problem.message;
      }),
    ).toEqual(['line 15: an item reads "- **Title** `item-id`: prose"']);
    expect(fileLines[14]).toContain('a bullet that is no item');
  });

  test('Chunker: the open-fence warning names the line of the file', () => {
    const text = textOf({ lines: BROKEN });

    expect(fenceWarningsOf({ text })).toEqual([
      '[Chunker-chunk] document ended inside an open fence | corpus: wiki | path: broken.md | fence opened on line: 9',
    ]);
    expect(text.split('\n')[8].trimEnd()).toBe('```ts');
  });
});

/** A CR with no LF after it is not read as a line end. */
describe('a lone CR is not a line end, as before', () => {
  test('Chunker: a body split by lone CRs stays one chunk', () => {
    const body = BODY.join('\r').trimEnd();

    expect(
      chunksOf({ body }).map((chunk) => {
        return [chunk.id, chunk.body];
      }),
    ).toEqual([['wiki:doc.md#', body]]);
  });

  test('VersionFolders: a log body split by lone CRs holds no item', () => {
    const log = [...LOG.slice(0, 3), LOG.slice(3).join('\r')].join('\n');

    expect(VersionFolders.parse({ name: '1.0.0', log }).items).toEqual([]);
  });
});
