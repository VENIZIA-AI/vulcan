import { ShellPrograms } from './shell-programs.ts';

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
  /** The first option of a `parallel` standing before `end` that the guards do not know; undefined when all are. */
  static unknownIn(opts: { words: readonly string[]; end: number }): string | undefined {
    const { words, end } = opts;
    const start = words
      .slice(0, end)
      .findIndex((word) => ShellPrograms.basenameOf({ word }) === 'parallel');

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
      return LONG_SWITCHES.has(word) || word.includes('=');
    }

    for (const letter of word.slice(1)) {
      // `-i` takes its replacement string attached, and so does a letter that takes a value.
      if (
        letter === 'i' ||
        ShellPrograms.optionTakesNextWord({ wrapper: 'parallel', word: `-${letter}` })
      ) {
        return true;
      }

      if (!SHORT_SWITCHES.includes(letter)) {
        return false;
      }
    }

    return true;
  }
}
