import { RecordValue } from '#src/common/record';
import { TextValue } from '#src/common/text';
import { OkfFrontmatter, VulcanError } from '@venizia/vulcan-okf';

export class CorpusFrontmatter {
  /**
   * Splits YAML frontmatter from the body. No leading `---` block means no frontmatter - the whole
   * text is body. Invalid YAML throws instead of loading as `{}`: a caller decides whether to skip
   * the document, it never indexes silently under a blank title.
   */
  static parse(opts: { text: string; path: string }): {
    data: Record<string, unknown>;
    body: string;
  } {
    const { text, path } = opts;
    const { yaml, body } = OkfFrontmatter.split({ text });

    if (yaml === undefined) {
      return { data: {}, body: text };
    }

    let parsed: unknown;

    try {
      parsed = Bun.YAML.parse(yaml);
    } catch (error) {
      throw VulcanError.of({
        message: `[CorpusFrontmatter.parse] invalid YAML frontmatter | file: ${path} | ${TextValue.messageOf({ error })}`,
        cause: error,
      });
    }

    return { data: RecordValue.orEmpty({ value: parsed }), body };
  }
}
