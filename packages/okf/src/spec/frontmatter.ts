import { RecordValue } from '../common/record.ts';
import { TextValue } from '../common/text.ts';

/** Matched in linear time: each closing candidate backtracks only over its own spaces and tabs. */
const FRONTMATTER = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??---[ \t]*(?:\r?\n|$)/;

/** A parsed front matter block: a YAML mapping with string keys. */
export type TYamlMapping = Record<string, unknown>;

/** The result of parsing a front matter block: the mapping, or why it is not one. */
export type TParsedYaml = { ok: true; data: TYamlMapping } | { ok: false; reason: string };

/** Splits the YAML front matter from the body of a bundle file and parses it as a mapping (OKF v0.2 §4). */
export class OkfFrontmatter {
  /**
   * §4: the block opening on the first line with `---` and closing at the next `---` line; spaces and tabs may
   * end both. `yaml` has LF line endings and is `''` for an empty block; `body` is the rest of `text`, as written.
   */
  static split(opts: { text: string }): { yaml: string | undefined; body: string } {
    const match = FRONTMATTER.exec(opts.text);

    if (!match) {
      return { yaml: undefined, body: opts.text };
    }

    return {
      yaml: (match[1] ?? '').replace(/\r\n/g, '\n'),
      body: opts.text.slice(match[0].length),
    };
  }

  /** A frontmatter block must be a YAML mapping; an empty block is an empty mapping. */
  static parseMapping(opts: { yaml: string }): TParsedYaml {
    let value: unknown;

    try {
      value = Bun.YAML.parse(opts.yaml);
    } catch (error) {
      return { ok: false, reason: TextValue.messageOf({ error }) };
    }

    if (value === null || value === undefined) {
      return { ok: true, data: {} };
    }

    const holder = { value };

    return RecordValue.isRecord(holder)
      ? { ok: true, data: holder.value }
      : { ok: false, reason: 'not a YAML mapping' };
  }
}
