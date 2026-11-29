import { describe, expect, test } from 'bun:test';
import { Resolve } from '@/changelogs/resolve';
import { CorpusFrontmatter } from '@/corpus/frontmatter';

describe('CorpusFrontmatter.parse', () => {
  test('a page saved with CRLF line endings keeps its frontmatter', () => {
    const text = '---\r\ntitle: Kernel\r\ntype: Concept\r\n---\r\n\r\nThe kernel boots.\r\n';
    const { data, body } = CorpusFrontmatter.parse({ text, path: 'kernel.md' });

    expect(data).toEqual({ title: 'Kernel', type: 'Concept' });
    expect(body).toBe('\r\nThe kernel boots.\r\n');
  });

  test('a page saved with LF line endings reads the same', () => {
    const text = '---\ntitle: Kernel\ntype: Concept\n---\n\nThe kernel boots.\n';
    const { data, body } = CorpusFrontmatter.parse({ text, path: 'kernel.md' });

    expect(data).toEqual({ title: 'Kernel', type: 'Concept' });
    expect(body).toBe('\nThe kernel boots.\n');
  });
});

describe.each([
  ['CorpusFrontmatter.parse', (text: string) => CorpusFrontmatter.parse({ text, path: 'a.md' })],
  ['Resolve.splitFrontmatter', (text: string) => Resolve.splitFrontmatter(text)],
])('%s: the block', (_name, parse) => {
  test('spaces and tabs may follow both fence lines', () => {
    expect(parse('--- \ntitle: A\n---\t\nbody\n')).toEqual({
      data: { title: 'A' },
      body: 'body\n',
    });
  });

  test('an empty block is a block, and a later rule stays in the body', () => {
    expect(parse('---\n---\nbody\n\n---\nmore\n')).toEqual({
      data: {},
      body: 'body\n\n---\nmore\n',
    });
  });

  test.each(['---x', '----', '--- x'])('a line %s does not close a block', (line) => {
    const text = `---\ntitle: A\n${line}\nbody\n`;

    expect(parse(text)).toEqual({ data: {}, body: text });
  });

  test('a CRLF quoted value that spans lines reads as in an LF file', () => {
    expect(parse('---\r\ntitle: "q\r\n  r"\r\n---\r\nbody\r\n')).toEqual({
      data: { title: 'q r' },
      body: 'body\r\n',
    });
  });
});
