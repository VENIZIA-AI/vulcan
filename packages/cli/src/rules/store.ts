import { OkfFrontmatter } from '@venizia/vulcan-okf';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { z } from 'zod';
import { BASE_DIRECTORY } from '../common/index.ts';
import { RuleConstants } from './common/constants.ts';
import type { IRuleFile } from './common/index.ts';

const RULES_DIRECTORY = join(BASE_DIRECTORY, RuleConstants.RULES_FOLDER);

const BASE_ID = new RegExp(`^${RuleConstants.BASE_ID_SOURCE}$`);

const RuleFrontmatterSchema = z.strictObject({
  id: z.string().regex(BASE_ID),
  title: z.string().min(1),
  description: z.string().min(1).max(160),
  group: z.string(),
  topic: z.string().regex(/^[a-z][a-z-]*$/),
  enforcement: z.string().min(1),
  packs: z.array(z.string().min(1)).default([]),
});

/** The error for a rule file that is not one: the message names the file and what to do. */
const failure = (opts: { message: string }): Error =>
  // eslint-disable-next-line @venizia/no-new-error -- the shipped rules are read by every guard path, so no third-party error helper may be loaded here
  new Error(opts.message);

const rowOf = (opts: { rule: IRuleFile }): string =>
  `| ${opts.rule.id} | ${opts.rule.sentence} | ${opts.rule.enforcement} |`;

const parseFile = (opts: { file: string }): IRuleFile => {
  const { yaml, body } = OkfFrontmatter.split({ text: readFileSync(opts.file, 'utf8') });
  const parsed = OkfFrontmatter.parseMapping({ yaml: yaml ?? '' });

  if (!parsed.ok) {
    throw failure({
      message: `[RuleStore][parseFile] ${opts.file} | Fix the frontmatter: ${parsed.reason}`,
    });
  }

  const result = RuleFrontmatterSchema.safeParse(parsed.data);

  if (!result.success) {
    throw failure({
      message: `[RuleStore][parseFile] ${opts.file} | Fix the frontmatter: ${result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`,
    });
  }

  const [group, topic, name] = relative(RULES_DIRECTORY, opts.file).split(sep);
  const letter = result.data.id.split('-')[1] ?? '';
  const expected = [
    RuleConstants.GROUP_BY_LETTER[letter],
    result.data.topic,
    `${result.data.id}.md`,
  ];

  if ([group, topic, name].join('/') !== expected.join('/') || result.data.group !== group) {
    throw failure({
      message: `[RuleStore][parseFile] ${opts.file} | Put it in ${expected.join('/')}, with group ${expected[0]}`,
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
};

const GROUP_ORDER = Object.values(RuleConstants.GROUP_BY_LETTER);

let cache: IRuleFile[] | undefined;

/** Where every reader gets the rules shipped with the CLI: one file per rule in `base/rules/<group>/<topic>/<ID>.md`; used by `vulcan project sync`, `vulcan project doctor` and the manifest. */
export class RuleStore {
  /** Every shipped rule, base rules in the order of the groups then of their IDs, then the pack rules by ID. A file that is no rule (the folder's README) is skipped; a rule in the wrong folder throws. */
  static files(): IRuleFile[] {
    if (cache === undefined) {
      const rules = readdirSync(RULES_DIRECTORY, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && BASE_ID.test(entry.name.replace(/\.md$/, '')))
        .map((entry) => parseFile({ file: join(entry.parentPath, entry.name) }));

      const ids = rules.map((rule) => rule.id);
      const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);

      if (duplicate !== undefined) {
        throw failure({
          message: `[RuleStore][files] ${duplicate} is in two files | Keep one file per rule ID`,
        });
      }

      const byId = (left: IRuleFile, right: IRuleFile): number => left.id.localeCompare(right.id);
      const byGroup = (left: IRuleFile, right: IRuleFile): number =>
        GROUP_ORDER.indexOf(left.group) - GROUP_ORDER.indexOf(right.group) || byId(left, right);

      cache = [
        ...rules.filter((rule) => rule.packs.length === 0).sort(byGroup),
        ...rules.filter((rule) => rule.packs.length > 0).sort(byId),
      ];
    }

    return cache;
  }

  /** The names of the rule packs the shipped rules are tagged with, sorted. */
  static packNames(): string[] {
    return [...new Set(RuleStore.files().flatMap((rule) => rule.packs))].sort();
  }

  /** Each base rule's ID with its table row, `| ID | sentence | enforcement |`, and the rows of each rule pack named in `packs`. */
  static read(opts: { packs?: string[] } = {}): Record<string, string> {
    const packs = opts.packs ?? [];

    return Object.fromEntries(
      RuleStore.files()
        .filter((rule) => rule.packs.length === 0)
        .concat(
          packs.flatMap((name) => RuleStore.files().filter((rule) => rule.packs.includes(name))),
        )
        .map((rule) => [rule.id, rowOf({ rule })]),
    );
  }

  /** The rows of the rules tagged with the pack `name`, by ID; none for a name no rule is tagged with. */
  static packRows(opts: { name: string }): Record<string, string> {
    return Object.fromEntries(
      RuleStore.files()
        .filter((rule) => rule.packs.includes(opts.name))
        .map((rule) => [rule.id, rowOf({ rule })]),
    );
  }

  /**
   * The text of a rule without its ID, as `<sentence> | <enforcement>` with runs of whitespace collapsed:
   * `| V-W-02 | Never write ... | HARD |` gives `Never write ... | HARD`. It does not depend on how the rule is stored,
   * so a rule keeps its text and its hash when the file layout changes.
   */
  static textOf(opts: { row: string }): string {
    const cells = opts.row
      .trim()
      .split(/(?<!\\)\|/)
      .slice(2)
      .map((cell) => cell.trim().replace(/\s+/g, ' '));

    return (cells.at(-1) === '' ? cells.slice(0, -1) : cells).join(' | ');
  }

  /** The SHA-256 of `textOf`, in hex: what the manifest records so that a sync can say which rules changed. */
  static hashOf(opts: { row: string }): string {
    return new Bun.CryptoHasher('sha256').update(RuleStore.textOf(opts)).digest('hex');
  }
}
