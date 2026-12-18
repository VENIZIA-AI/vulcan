import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { TCodemodResult } from '../config/common/index.ts';
import { ConfigConstants } from '../config/common/index.ts';
import type { IRuleFile } from './common/index.ts';
import { ProjectRules } from './project.ts';
import { RuleStore } from './store.ts';

const CONFIG_FILE = /\.(?:mts|ts|json)$/;

/**
 * The rule IDs a project names, rewritten to the IDs the rules go by now: in the config (`.configs/`: the keys of `rules`,
 * `digest.oftenDropped`, the `rule` of a guard command) and in the project's own rules (`.agents/rules/`, `.agents/rules.md`),
 * as whole words. The map is the aliases the shipped rules list, so a rule with no alias changes nothing; `isReverse` puts the
 * earlier IDs back. Changelogs, migration files and fixtures are not in the folders it reads.
 */
export class RuleIdsCodemod {
  static readonly NAME = 'rule-ids';

  /** What the codemod reads and writes, from the project root: a folder (with a slash) or a file. */
  static readonly ACCESS = {
    read: [`${ConfigConstants.DIRECTORY}/`, `${ProjectRules.FOLDER}/`, ProjectRules.FILE],
    write: [`${ConfigConstants.DIRECTORY}/`, `${ProjectRules.FOLDER}/`, ProjectRules.FILE],
    remove: [],
  };

  /** Each alias of `rules` (the shipped ones unless given) with the ID of its rule, or the other way round with `isReverse`. */
  static mapOf(opts: { rules?: IRuleFile[]; isReverse?: boolean }): Record<string, string> {
    const rules = opts.rules ?? RuleStore.files();

    return Object.fromEntries(
      rules.flatMap((rule) => {
        return opts.isReverse === true
          ? rule.aliases.slice(0, 1).map((alias) => {
              return [rule.id, alias];
            })
          : rule.aliases.map((alias) => {
              return [alias, rule.id];
            });
      }),
    );
  }

  /** The files it reads, from `root`: the config files under `.configs/`, the rule files of the tree and the old file of tables. */
  static filesOf(opts: { root: string }): string[] {
    const folder = join(opts.root, ConfigConstants.DIRECTORY);
    const configs = existsSync(folder)
      ? readdirSync(folder, { recursive: true, withFileTypes: true })
          .filter((entry) => {
            return entry.isFile() && CONFIG_FILE.test(entry.name);
          })
          .map((entry) => {
            return join(entry.parentPath, entry.name).slice(opts.root.length + 1);
          })
      : [];

    return [
      ...configs,
      ...ProjectRules.treeFiles(opts),
      ...(existsSync(join(opts.root, ProjectRules.FILE)) ? [ProjectRules.FILE] : []),
    ];
  }

  static run(opts: {
    read: (path: string) => string | undefined;
    list: () => string[];
    map: Record<string, string>;
  }): TCodemodResult {
    const ids = Object.keys(opts.map);

    if (ids.length === 0) {
      return { ok: true, changes: [], notes: [] };
    }

    const word = new RegExp(`(?<![\\w-])(?:${ids.join('|')})(?![\\w-])`, 'g');
    let count = 0;
    const changes = opts.list().flatMap((path) => {
      const text = opts.read(path);

      if (text === undefined) {
        return [];
      }

      const rewritten = text.replace(word, (id) => {
        count += 1;

        return opts.map[id] ?? id;
      });

      return rewritten === text ? [] : [{ path, text: rewritten }];
    });

    return {
      ok: true,
      changes,
      notes: changes.length === 0 ? [] : [`rule-ids: ${count} IDs in ${changes.length} files`],
    };
  }
}
