import { OkfFrontmatter } from '@venizia/vulcan-okf';
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { z } from 'zod';
import { RuleConstants } from './common/constants.ts';
import type { IRuleFile } from './common/index.ts';

const ID_LETTER = new RegExp(RuleConstants.ID_LETTER_SOURCE);

const frontmatterSchemaOf = (opts: { idPattern: RegExp; isEnforcementRequired: boolean }) => {
  return z.strictObject({
    id: z.string().regex(opts.idPattern),
    /** The IDs the rule had before: a lookup of one finds this rule. */
    aliases: z.array(z.string().regex(opts.idPattern)).default([]),
    title: z.string().min(1),
    description: z.string().min(1).max(160),
    group: z.string(),
    topic: z.string().regex(/^[a-z][a-z-]*$/),
    enforcement: opts.isEnforcementRequired ? z.string().min(1) : z.string().default(''),
    packs: z.array(z.string().min(1)).default([]),
  });
};

/** Reads one rule file, shipped or a project's: the same frontmatter schema, the same place check and the same statement. */
export class RuleFiles {
  /** The error for a rule file that is not one: the message names the file and what to do. */
  static failure(opts: { message: string }): Error {
    // eslint-disable-next-line @venizia/no-new-error -- the shipped rules are read by every guard path, so no third-party error helper may be loaded here
    return new Error(opts.message);
  }

  /**
   * The rule in `file`, which must sit at `<directory>/<group>/<topic>/<ID>.md` with the group of its ID letter. The ID pattern is the
   * one difference between a base rule (`V-W02-001`) and a project's own (`W-01`); a project rule may leave out its enforcement.
   * A file that is not a rule throws, naming the file and what to fix.
   */
  static parse(opts: {
    file: string;
    directory: string;
    idPattern: RegExp;
    isEnforcementRequired: boolean;
  }): IRuleFile {
    const { yaml, body } = OkfFrontmatter.split({ text: readFileSync(opts.file, 'utf8') });
    const parsed = OkfFrontmatter.parseMapping({ yaml: yaml ?? '' });

    if (!parsed.ok) {
      throw RuleFiles.failure({
        message: `[RuleFiles][parse] ${opts.file} | Fix the frontmatter: ${parsed.reason}`,
      });
    }

    const result = frontmatterSchemaOf(opts).safeParse(parsed.data);

    if (!result.success) {
      throw RuleFiles.failure({
        message: `[RuleFiles][parse] ${opts.file} | Fix the frontmatter: ${result.error.issues
          .map((issue) => {
            return `${issue.path.join('.')}: ${issue.message}`;
          })
          .join('; ')}`,
      });
    }

    const [group, topic, name] = relative(opts.directory, opts.file).split(sep);
    const letter = ID_LETTER.exec(result.data.id)?.[1] ?? '';
    const expected = [
      RuleConstants.GROUP_BY_LETTER[letter],
      result.data.topic,
      `${result.data.id}.md`,
    ];

    if ([group, topic, name].join('/') !== expected.join('/') || result.data.group !== group) {
      throw RuleFiles.failure({
        message: `[RuleFiles][parse] ${opts.file} | Put it in ${expected.join('/')}, with group ${expected[0]}`,
      });
    }

    return {
      ...result.data,
      sentence: (
        body
          .replace(/^\s*# .*\n/, '')
          .trim()
          .split(/\n\s*\n/)[0] ?? ''
      ).replace(/\s+/g, ' '),
      body: body.replace(/\s+/g, ' ').trim(),
    };
  }
}
