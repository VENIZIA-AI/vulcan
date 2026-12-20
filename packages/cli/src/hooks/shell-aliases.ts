import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { ShellPrograms } from './shell-programs.ts';
import { ShellParser } from './shell.ts';

/** The programs that only read, whatever words follow them where the alias is used. */
const READERS = new Set([
  'cat',
  'cd',
  'cut',
  'diff',
  'echo',
  'egrep',
  'fgrep',
  'grep',
  'head',
  'ls',
  'printf',
  'pwd',
  'stat',
  'tail',
  'tr',
  'true',
  'wc',
  'which',
]);

/**
 * An alias that can hide a command. The guards read the words of a line as they stand, so what an alias stands for is
 * never checked where it is used: defining one for anything but a plain reader asks, and so does turning aliases on in a
 * script of several lines, where an alias from a sourced file takes effect.
 */
export class ShellAliases {
  /** One hit for a line that defines such an alias or turns aliases on, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[]; text: string }): IWriteHit[] {
    const isHidden = opts.commands.some((command) => {
      const { name, args } = ShellPrograms.programOf({ command });

      if (name === 'alias') {
        return args.some((word) => {
          return !ShellAliases.isReading({ definition: word });
        });
      }

      return (
        name === 'shopt' &&
        opts.text.trim().includes('\n') &&
        args.includes('expand_aliases') &&
        args.some((word) => {
          return /^-[a-z]*s/.test(word);
        })
      );
    });

    if (!isHidden) {
      return [];
    }

    return [
      {
        rule: 'V-W00-001',
        message:
          'the line defines a shell alias for more than a plain reader, or turns aliases on: the guards read the alias, not what it runs. Write the command out',
      },
    ];
  }

  /** Whether a word of `alias` defines nothing, or a value in which every command only reads. */
  private static isReading(opts: { definition: string }): boolean {
    const value = /^[^=-][^=]*=([\s\S]*)$/.exec(opts.definition)?.[1];

    if (value === undefined) {
      return true;
    }

    // The words after the alias follow its value, so one that ends in an operator runs them as a command of their own.
    if (/[;&|\n]/.test(value)) {
      return false;
    }

    const { commands, isUncertain } = ShellParser.parseChecked({ command: value });

    return (
      !isUncertain &&
      commands.every((command) => {
        return (
          command.redirects.length === 0 &&
          command.assignments.length === 0 &&
          READERS.has((command.words[0] ?? '').replace(/^\\/, ''))
        );
      })
    );
  }
}
