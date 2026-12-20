import { ShellPrograms } from '../hooks/shell-programs.ts';
import { ShellParser } from '../hooks/shell.ts';
import { RulesLookups } from './common/index.ts';
import type { TRulesLookup } from './common/index.ts';

/** The programs that run a script by its path: `bun node_modules/.bin/vulcan rules get`. */
const RUNNERS = new Set(['bun', 'node', 'npx', 'bunx', 'tsx']);

const VULCAN_NAMES = new Set(['vulcan', 'vulcan.ts', 'vulcan.js', 'vulcan.mjs']);

const GET_OPTION = /^--get(?:=|$)/;

/** Whether a shell command reads the rules, told from the command line alone: it is read to classify and never logged. */
export class RulesLookupCommand {
  /**
   * `get` for `vulcan rules get`, `search-get` for `vulcan rules search ... --get`, else `undefined`, by the guards' own shell
   * parser: a command inside a quoted word, after `echo`, or an option on another line is not a lookup. `vulcan` is the
   * program itself or the script a runner (`bun`, `node`, `npx`) is given.
   */
  static describe(opts: { command: string }): TRulesLookup | undefined {
    const commands = ShellParser.commandsOf({ command: opts.command });

    for (const command of commands) {
      const program = ShellPrograms.programOf({ command });
      const words = [program.name, ...program.args];
      const start = RulesLookupCommand.vulcanIndexOf({ words });
      const rest = start === undefined ? [] : words.slice(start + 1);

      if (rest[0] === 'rules' && rest[1] === 'get') {
        return RulesLookups.GET;
      }

      if (
        rest[0] === 'rules' &&
        rest[1] === 'search' &&
        rest.slice(2).some((word) => {
          return GET_OPTION.test(word);
        })
      ) {
        return RulesLookups.SEARCH_GET;
      }
    }

    return undefined;
  }

  private static vulcanIndexOf(opts: { words: string[] }): number | undefined {
    const [first = '', second = ''] = opts.words;

    if (VULCAN_NAMES.has(ShellPrograms.basenameOf({ word: first }))) {
      return 0;
    }

    return RUNNERS.has(ShellPrograms.basenameOf({ word: first })) &&
      VULCAN_NAMES.has(ShellPrograms.basenameOf({ word: second }))
      ? 1
      : undefined;
  }
}
