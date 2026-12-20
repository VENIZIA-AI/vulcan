import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { ShellPrograms } from './shell-programs.ts';

/** `$PARALLEL` and the profiles of `$PARALLEL_HOME` put words of their own before the command. */
const ENVIRONMENT = /^PARALLEL(?:_CSH|_HOME)?(?:\+?=|$)/;

/** The builtins whose arguments name a variable that later programs get. */
const ASSIGNERS: ReadonlySet<string> = new Set([
  'declare',
  'export',
  'local',
  'readonly',
  'typeset',
]);

/** The long options whose value is code, in whatever form they are written. */
const CODE_OPTIONS = ['--filter', '--parens', '--rpl', '--shebang-wrap', '--ssh', '--tmpl'];

/** The options of GNU `parallel` that stand alone. */
const SHORT_SWITCHES = '0VXghkmpqrtuvx';

const LONG_SWITCHES: ReadonlySet<string> = new Set([
  '--bar',
  '--bg',
  '--cat',
  '--compress',
  '--dry-run',
  '--dryrun',
  '--eta',
  '--exit',
  '--fg',
  '--fifo',
  '--files',
  '--gnu',
  '--group',
  '--help',
  '--interactive',
  '--keep-order',
  '--lb',
  '--line-buffer',
  '--link',
  '--no-notice',
  '--no-run-if-empty',
  '--nonall',
  '--noswap',
  '--null',
  '--onall',
  '--pipe',
  '--pipe-part',
  '--pipepart',
  '--plus',
  '--progress',
  '--quote',
  '--resume',
  '--semaphore',
  '--shuf',
  '--silent',
  '--spreadstdin',
  '--tag',
  '--tmux',
  '--ungroup',
  '--verbose',
  '--version',
  '--wait',
  '--will-cite',
  '--xapply',
  '--xargs',
]);

/**
 * GNU `parallel` has more options than the guards list, and one that takes a value they do not know would pass that
 * value off as the program. So an option is read only when it is known to stand alone or to take the next word.
 */
export class ParallelOptions {
  /** What of a command makes the words `parallel` runs unreadable: an option, or a variable it takes words from. */
  static hitsOf(opts: { command: ISimpleCommand }): IWriteHit[] {
    const { assignments, words } = opts.command;
    const { name, index, args } = ShellPrograms.programOf(opts);
    const end = index === -1 ? words.length : index + 1;
    const option = ParallelOptions.unknownIn({ words, end });
    const given = [...assignments, ...words.slice(0, end), ...(ASSIGNERS.has(name) ? args : [])];
    const variable = given.find((word) => {
      return ENVIRONMENT.test(word);
    });
    const found = [
      ...(option === undefined ? [] : [`the option \`${option}\`, which the guard does not read`]),
      ...(variable === undefined ? [] : [`\`${variable}\`, whose words come before the command`]),
    ];

    return found.map((what) => {
      return {
        rule: 'V-W00-001',
        message: `what \`parallel\` runs cannot be told from the line: it has ${what}`,
      };
    });
  }

  /** The first option of a `parallel` standing before `end` that the guards do not read; undefined when all are. */
  private static unknownIn(opts: { words: readonly string[]; end: number }): string | undefined {
    const { words, end } = opts;
    const start = words.slice(0, end).findIndex((word) => {
      return ShellPrograms.basenameOf({ word }) === 'parallel';
    });

    if (start === -1) {
      return undefined;
    }

    for (let index = start + 1; index < words.length; index += 1) {
      const word = words[index] ?? '';

      // The command starts here.
      if (word === '--' || !word.startsWith('-') || word === '-') {
        return undefined;
      }

      if (ParallelOptions.takesNext({ word })) {
        index += 1;
        continue;
      }

      if (!ParallelOptions.standsAlone({ word })) {
        return word;
      }
    }

    return undefined;
  }

  private static takesNext(opts: { word: string }): boolean {
    return (
      !LONG_SWITCHES.has(opts.word) &&
      ShellPrograms.optionTakesNextWord({ wrapper: 'parallel', word: opts.word })
    );
  }

  /** A switch, a cluster of switches, or an option with its value attached (`--jobs=2`, `-j4`, `-i@`). */
  private static standsAlone(opts: { word: string }): boolean {
    const { word } = opts;

    if (word.startsWith('--')) {
      const [name = ''] = word.split('=');

      return (
        LONG_SWITCHES.has(word) ||
        (word.includes('=') &&
          !CODE_OPTIONS.some((code) => {
            return code.startsWith(name);
          }))
      );
    }

    for (let at = 1; at < word.length; at += 1) {
      const letter = word[at] ?? '';
      const rest = word.slice(at + 1);

      // `-i`, `-e` and `-l` have an optional value: only an attached one says where the command starts.
      if (letter === 'i' || letter === 'e') {
        return rest !== '';
      }

      if (letter === 'l') {
        return /^\d+$/.test(rest);
      }

      if (ShellPrograms.optionTakesNextWord({ wrapper: 'parallel', word: `-${letter}` })) {
        return true;
      }

      if (!SHORT_SWITCHES.includes(letter)) {
        return false;
      }
    }

    return true;
  }
}
