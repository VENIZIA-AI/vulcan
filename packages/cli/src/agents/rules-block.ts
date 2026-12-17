import { RuleParser } from '../rules/index.ts';
import type { ISlot } from '../rules/index.ts';
import { GeneratedBlock } from './generated-block.ts';

const { start: RULES_BLOCK_START, end: RULES_BLOCK_END } = GeneratedBlock.markersOf({
  name: 'rules',
  origin: 'the base rules and .configs/vulcan.config.*',
});

/** A summary of a rule shorter than this takes the next sentence too (`Approval has a card.`). */
const SHORT_SUMMARY_CHARACTERS = 40;

export class RulesBlock {
  /** What the block may weigh with its markers: Claude Code gives a hook's output whole up to about 10,000 bytes (measured), so 6 KB leaves room for the rest of the session's context, and each rule line carries its whole first sentence. */
  static readonly MAX_BYTES = 6144;

  /** A rule row as one line: its whole first sentence, plain, with the next one when the first is only a title. */
  static summaryOf(opts: { row: string }): string {
    const cell = (opts.row.split('|')[2] ?? '').replaceAll('**', '').replace(/\s+/g, ' ').trim();
    const [first = '', second = ''] = cell.split(/(?<=[.!?])\s+/);

    return first.length < SHORT_SUMMARY_CHARACTERS ? `${first} ${second}`.trim() : first;
  }

  /** One line for each slot of the base rules: the option this project chose, or that it has not chosen. */
  static slotLinesOf(opts: {
    slots: Record<string, ISlot>;
    choices: Record<string, string | undefined>;
    command: string;
  }): string[] {
    return Object.entries(opts.slots).map(([id, slot]) => {
      const choice = opts.choices[id];

      return choice === undefined
        ? `- ${id}: this project has **not chosen** - run \`${opts.command} doctor\``
        : `- ${id}: this project: \`${choice}\` - ${slot.options[choice]?.text ?? `unknown option - run \`${opts.command} doctor\``}`;
    });
  }

  /**
   * The rules an agent must not skip, from the rules themselves: this project's slot choices, the write
   * boundaries, where scratch files go, and the rules sessions drop most (from the last, as many as fit
   * `MAX_BYTES`). `rows` are the base and project rule rows.
   */
  static render(opts: {
    rows: string[];
    slotLines: string[];
    /** The rule packs the project follows: each one's name, the path of its file and the IDs of its rules. */
    packs?: { name: string; path: string; ids: string[] }[];
    /** What holds the project's own rules: `.agents/rules/` or, before the tree, `.agents/rules.md`. */
    ownRules: string;
    /** The project's temp folder, relative to its root: the block is committed, so it holds no path of one machine. */
    tmp: string;
    oftenDropped: string[];
  }): string {
    const bullet = (id: string): string | undefined => {
      const row = opts.rows.find((item) => {
        return RuleParser.parseIds({ markdown: item })[0] === id;
      });

      return row === undefined ? undefined : `- ${id}: ${RulesBlock.summaryOf({ row })}`;
    };

    const dropped = opts.oftenDropped
      .map((id) => {
        return bullet(id);
      })
      .filter((line) => {
        return line !== undefined;
      });

    const build = (count: number): string => {
      return [
        RULES_BLOCK_START,
        '',
        '## Rules that must not be skipped',
        '',
        'Before you write or change code, look the rules up: `bun node_modules/.bin/vulcan rules search "<2-5 words>" --get 3` (one call finds and reads; `rules get <id>` reads a rule you know) (skill `vulz-rules`).',
        '',
        `Full text, cited by ID: \`node_modules/@venizia/vulcan/base/rules/\` (V-*, one file per rule) and \`${opts.ownRules}\`.`,
        '',
        '**Before you work: run `bun node_modules/.bin/vulcan project sync` (`bun install` runs it when the `package.json` has the `prepare` script; add `--agents <list>` if you do not use Claude Code). Until it has run, no guard is active.**',
        '',
        ...opts.slotLines,
        ...(opts.packs ?? []).map((pack) => {
          return `- Pack \`${pack.name}\` (\`${pack.path}\`): this project follows it - ${pack.ids.join(', ')}.`;
        }),
        ...['V-W-02', 'V-W-03', 'V-W-06']
          .map((id) => {
            return bullet(id);
          })
          .filter((line) => {
            return line !== undefined;
          }),
        `- V-B-08: Scratch and temporary files go in \`${opts.tmp}\`, never /tmp or the scratchpad folder a tool offers. Claude Code sets \`TMPDIR\` to it; elsewhere \`export TMPDIR="$PWD/${opts.tmp}"\` from the project root.`,
        ...dropped.slice(0, count),
        '',
        RULES_BLOCK_END,
        '',
      ].join('\n');
    };

    let count = dropped.length;

    while (count > 0 && Buffer.byteLength(build(count)) > RulesBlock.MAX_BYTES) {
      count -= 1;
    }

    return build(count);
  }

  /** Puts the block into AGENTS.md; see `GeneratedBlock.merge`. */
  static merge(opts: { text: string; block: string }): { changed: boolean; text: string } {
    return GeneratedBlock.merge({ ...opts, name: 'rules' });
  }
}
