import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY } from '../common/index.ts';
import { RulePacks } from './packs.ts';
import { RuleParser } from './parser.ts';

const readBaseMarkdown = (): string => readFileSync(join(BASE_DIRECTORY, 'rules.md'), 'utf8');

/** Where every reader gets the rules shipped with the CLI: the base rules and the rules of each pack; used by `vulcan project sync`, `vulcan project doctor` and the manifest. */
export class RuleStore {
  /** Each base rule's ID with its table row, verbatim, and the rows of each rule pack named in `packs`. */
  static read(opts: { packs?: string[] } = {}): Record<string, string> {
    return Object.assign(
      Object.fromEntries(
        RuleParser.extractRows({ markdown: readBaseMarkdown() }).map((row) => {
          const [id] = RuleParser.parseIds({ markdown: row });

          return [id, row];
        }),
      ),
      ...(opts.packs ?? []).map((name) => RulePacks.rowsOf({ name })),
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
