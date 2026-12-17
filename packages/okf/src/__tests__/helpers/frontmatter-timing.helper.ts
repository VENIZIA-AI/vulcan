import { OkfFrontmatter } from '../../spec/frontmatter.ts';

const SIZE = 4_000_000;

const filled = (unit: string): string => {
  return unit.repeat(Math.ceil(SIZE / unit.length));
};

/** The large inputs a reader of a block must take in linear time; run as a script, it splits one and prints the answer. */
export class FrontmatterShapes {
  static readonly NO_BLOCK: Record<string, () => string> = {
    'spaces on an unfinished opening line': () => {
      return `---${' '.repeat(SIZE)}x`;
    },
    'spaces after the opening line': () => {
      return `---\n${' '.repeat(SIZE)}`;
    },
    'near-closing lines with long runs of spaces': () => {
      return `---\n${filled(`---${' '.repeat(1_000)}x\n`)}`;
    },
    'one near-closing line with a very long run': () => {
      return `---\n---x\n---${' '.repeat(SIZE)}x`;
    },
    'many near-closing lines': () => {
      return `---\n${filled('---x\n----\n--- x\n')}`;
    },
    'many CRLF blank lines': () => {
      return `---\r\n${filled('\r\n')}`;
    },
    'one very long line of dashes': () => {
      return `---\n${filled('-')}`;
    },
  };

  static readonly LARGE_BLOCK = 'a very large block';

  static textOf(opts: { name: string }): string {
    return opts.name === FrontmatterShapes.LARGE_BLOCK
      ? `---\n${filled('a: 1\n')}---\nbody`
      : (FrontmatterShapes.NO_BLOCK[opts.name]?.() ?? '');
  }
}

if (import.meta.main) {
  const text = FrontmatterShapes.textOf({ name: process.argv[2] ?? '' });
  const { yaml, body } = OkfFrontmatter.split({ text });
  const answer = yaml === undefined ? (body === text ? 'no block' : 'no yaml') : body;

  process.stdout.write(text === '' ? 'unknown shape' : answer);
}
