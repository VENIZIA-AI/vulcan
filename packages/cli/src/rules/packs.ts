import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY } from '../common/index.ts';
import { RuleConstants } from './common/constants.ts';
import { RuleStore } from './store.ts';

const PACKS_DIRECTORY = join(BASE_DIRECTORY, 'packs');

/** The rule packs shipped with the CLI: a tag on rule files (`packs` in their frontmatter) for one stack, plus the config a pack ships (`base/packs/<name>.config.json`), which a project turns on with `packs` in its config. */
export class RulePacks {
  /** The shipped packs, by name. */
  static names(): string[] {
    return RuleStore.packNames();
  }

  /** The config a pack ships next to its rules (`<name>.config.json`), as parsed JSON, or `found: false` when it has none. A name that is no shipped pack has none; a file that is not JSON throws. */
  static configOf(opts: { name: string }): { found: false } | { found: true; value: unknown } {
    const file = join(PACKS_DIRECTORY, `${opts.name}.config.json`);

    return RulePacks.names().includes(opts.name) && existsSync(file)
      ? { found: true, value: JSON.parse(readFileSync(file, 'utf8')) }
      : { found: false };
  }

  /** Where the rules are, from the project root's `node_modules`, as the rules block names it. */
  static pathOf(_opts: { name: string }): string {
    return `node_modules/@venizia/vulcan/base/${RuleConstants.RULES_FOLDER}`;
  }

  /** The rows of one pack, each rule's ID with its table row; a name that is no shipped pack has none. */
  static rowsOf(opts: { name: string }): Record<string, string> {
    return RuleStore.packRows(opts);
  }

  /** The shipped pack that holds rule `id`, or `undefined`: what `doctor` says when a project cites a rule of a pack it did not turn on. */
  static holderOf(opts: { id: string }): string | undefined {
    return RulePacks.names().find((name) => {
      return RulePacks.rowsOf({ name })[opts.id] !== undefined;
    });
  }
}
