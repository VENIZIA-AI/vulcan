import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY } from '../common/index.ts';
import { RuleConstants } from './common/constants.ts';
import type { IRuleFile } from './common/index.ts';
import { RuleFiles } from './file.ts';

const RULES_DIRECTORY = join(BASE_DIRECTORY, RuleConstants.RULES_FOLDER);

const BASE_ID = new RegExp(`^${RuleConstants.BASE_ID_SOURCE}$`);

const rowOf = (opts: { rule: IRuleFile }): string => {
  return `| ${opts.rule.id} | ${opts.rule.sentence} | ${opts.rule.enforcement} |`;
};

const parseFile = (opts: { file: string }): IRuleFile => {
  return RuleFiles.parse({
    file: opts.file,
    directory: RULES_DIRECTORY,
    idPattern: BASE_ID,
    isEnforcementRequired: true,
  });
};

const GROUP_ORDER = Object.values(RuleConstants.GROUP_BY_LETTER);

let cache: IRuleFile[] | undefined;

/** Where every reader gets the rules shipped with the CLI: one file per rule in `base/rules/<group>/<topic>/<ID>.md`; used by `vulcan project sync`, `vulcan project doctor` and the manifest. */
export class RuleStore {
  /** Every shipped rule, base rules in the order of the groups then of their IDs, then the pack rules by ID. A file that is no rule (the folder's README) is skipped; a rule in the wrong folder throws. */
  static files(): IRuleFile[] {
    if (cache === undefined) {
      const rules = readdirSync(RULES_DIRECTORY, { recursive: true, withFileTypes: true })
        .filter((entry) => {
          return entry.isFile() && BASE_ID.test(entry.name.replace(/\.md$/, ''));
        })
        .map((entry) => {
          return parseFile({ file: join(entry.parentPath, entry.name) });
        });

      const ids = rules.map((rule) => {
        return rule.id;
      });
      const duplicate = ids.find((id, index) => {
        return ids.indexOf(id) !== index;
      });

      if (duplicate !== undefined) {
        throw RuleFiles.failure({
          message: `[RuleStore][files] ${duplicate} is in two files | Keep one file per rule ID`,
        });
      }

      const byId = (left: IRuleFile, right: IRuleFile): number => {
        return left.id.localeCompare(right.id);
      };

      const byGroup = (left: IRuleFile, right: IRuleFile): number => {
        return (
          GROUP_ORDER.indexOf(left.group) - GROUP_ORDER.indexOf(right.group) || byId(left, right)
        );
      };

      cache = [
        ...rules
          .filter((rule) => {
            return rule.packs.length === 0;
          })
          .sort(byGroup),
        ...rules
          .filter((rule) => {
            return rule.packs.length > 0;
          })
          .sort(byId),
      ];
    }

    return cache;
  }

  /** The ID a rule goes by now (the commands never load atlas, so atlas's `RuleAliases` is not used here): the rule that lists `id` as an alias gives its own ID; an ID that no rule lists, or that is current, is returned as it is. `rules` is the shipped ones unless given. */
  static canonicalOf(opts: { id: string; rules?: IRuleFile[] }): string {
    const rules = opts.rules ?? RuleStore.files();

    return (
      rules.find((rule) => {
        return rule.aliases.includes(opts.id);
      })?.id ?? opts.id
    );
  }

  /** The choices of a config keyed by the IDs the rules go by now: a key that is an alias moves to its rule, and a key that is current wins over an alias of the same rule. */
  static canonicalChoices(opts: {
    chosen: Record<string, string>;
    rules?: IRuleFile[];
  }): Record<string, string> {
    const entries = Object.entries(opts.chosen);

    const canonical = (id: string): string => {
      return RuleStore.canonicalOf({ id, rules: opts.rules });
    };

    return Object.fromEntries(
      [
        ...entries.filter(([id]) => {
          return canonical(id) !== id;
        }),
        ...entries.filter(([id]) => {
          return canonical(id) === id;
        }),
      ].map(([id, choice]) => {
        return [canonical(id), choice];
      }),
    );
  }

  /** Each of `ids` that is an alias, with the ID its rule goes by now. */
  static aliasesIn(opts: {
    ids: string[];
    rules?: IRuleFile[];
  }): { id: string; canonical: string }[] {
    return opts.ids.flatMap((id) => {
      const canonical = RuleStore.canonicalOf({ id, rules: opts.rules });

      return canonical === id ? [] : [{ id, canonical }];
    });
  }

  /** The names of the rule packs the shipped rules are tagged with, sorted. */
  static packNames(): string[] {
    return [
      ...new Set(
        RuleStore.files().flatMap((rule) => {
          return rule.packs;
        }),
      ),
    ].sort();
  }

  /** Each base rule's ID with its table row, `| ID | sentence | enforcement |`, and the rows of each rule pack named in `packs`. */
  static read(opts: { packs?: string[] } = {}): Record<string, string> {
    const packs = opts.packs ?? [];

    return Object.fromEntries(
      RuleStore.files()
        .filter((rule) => {
          return rule.packs.length === 0;
        })
        .concat(
          packs.flatMap((name) => {
            return RuleStore.files().filter((rule) => {
              return rule.packs.includes(name);
            });
          }),
        )
        .map((rule) => {
          return [rule.id, rowOf({ rule })];
        }),
    );
  }

  /** The rows of the rules tagged with the pack `name`, by ID; none for a name no rule is tagged with. */
  static packRows(opts: { name: string }): Record<string, string> {
    return Object.fromEntries(
      RuleStore.files()
        .filter((rule) => {
          return rule.packs.includes(opts.name);
        })
        .map((rule) => {
          return [rule.id, rowOf({ rule })];
        }),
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
      .map((cell) => {
        return cell.trim().replace(/\s+/g, ' ');
      });

    return (cells.at(-1) === '' ? cells.slice(0, -1) : cells).join(' | ');
  }

  /** The SHA-256 of `textOf`, in hex: what the manifest records so that a sync can say which rules changed. */
  static hashOf(opts: { row: string }): string {
    return new Bun.CryptoHasher('sha256').update(RuleStore.textOf(opts)).digest('hex');
  }
}
