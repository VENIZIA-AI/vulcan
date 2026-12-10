import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { ShellPrograms } from './shell-programs.ts';
import { WriteCommands } from './write-commands.ts';

/** The programs that run what the words they get name: a script, a remote command, a subcommand. */
const RUNNERS = new Set(['bun', 'node', 'git', 'ssh']);

/** The options of `git` that take the next word, before the subcommand. */
const GIT_VALUE_OPTIONS = new Set(['-C', '-c']);

/** The options with which `find` runs a command, and the words that end it. */
const FIND_RUNS = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const FIND_ENDS = new Set([';', '+']);

/** The words after which `parallel` lists what it feeds. */
const FED_LIST = /^:{3,4}\+?$/;

/**
 * A program that `xargs`, `parallel` or `find -exec` give the word that says what runs: `xargs bun`, `xargs ssh host`,
 * `find . -exec git {} \;`. A script or a subcommand written on the line keeps the rest as its arguments.
 */
export class UnseenWords {
  static hitsOf(opts: { commands: ISimpleCommand[] }): IWriteHit[] {
    const command = opts.commands.find(
      (entry) =>
        UnseenWords.isSplitByFeeder({ command: entry }) ||
        UnseenWords.isFedWhatRuns({ command: entry }) ||
        UnseenWords.foundBy({ command: entry }).some((run) =>
          UnseenWords.isFoundWhatRuns({ command: run }),
        ),
    );

    if (command === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message: `\`${command.words.join(' ').slice(0, 80)}\` runs words the line does not show: they come from the input or from the files found. Write the command out`,
      },
    ];
  }

  /** `xargs env -S`: `env` makes the command of one string, and the input adds to it. */
  private static isSplitByFeeder(opts: { command: ISimpleCommand }): boolean {
    const { words } = opts.command;
    const at = WriteCommands.feederAt({ words, index: words.length });
    const after = at === -1 ? [] : words.slice(at + 1);
    const env = after.findIndex((word) => ShellPrograms.basenameOf({ word }) === 'env');

    return env !== -1 && after.slice(env + 1).some((word) => word.startsWith('-S'));
  }

  private static isFedWhatRuns(opts: { command: ISimpleCommand }): boolean {
    const { command } = opts;
    const { name, index, args } = ShellPrograms.programOf({ command });

    if (index === -1 || WriteCommands.feederOf({ command, index }) === '') {
      return false;
    }

    const placeholders = WriteCommands.placeholdersOf({ command });
    const isPlaced = (word: string): boolean =>
      placeholders.some((placeholder) => word.includes(placeholder));

    return UnseenWords.isUnseen({ name, args, isPlaced, isFed: true });
  }

  /** The commands a `find` runs on what it finds, each from the option to the `;` or `+` that ends it. */
  private static foundBy(opts: { command: ISimpleCommand }): ISimpleCommand[] {
    const { name, args } = ShellPrograms.programOf({ command: opts.command });

    if (ShellPrograms.basenameOf({ word: name }) !== 'find') {
      return [];
    }

    return args.flatMap((word, index) => {
      if (!FIND_RUNS.has(word)) {
        return [];
      }

      const rest = args.slice(index + 1);
      const end = rest.findIndex((entry) => FIND_ENDS.has(entry));

      return [{ ...opts.command, words: end === -1 ? rest : rest.slice(0, end) }];
    });
  }

  private static isFoundWhatRuns(opts: { command: ISimpleCommand }): boolean {
    const { name, index, args } = ShellPrograms.programOf(opts);
    const isPlaced = (word: string): boolean => word.includes('{}');

    return (
      index !== -1 &&
      (isPlaced(name) || UnseenWords.isUnseen({ name, args, isPlaced, isFed: false }))
    );
  }

  /**
   * Whether a program that runs what its words name gets that word from elsewhere. `isFed`: words are added after the ones
   * written, so a missing script or subcommand is one of them.
   */
  private static isUnseen(opts: {
    name: string;
    args: string[];
    isPlaced: (word: string) => boolean;
    isFed: boolean;
  }): boolean {
    const { args, isPlaced, isFed } = opts;
    const program = ShellPrograms.basenameOf({ word: opts.name });
    const isShell = ShellPrograms.SHELL_SET.has(program);

    if (!isShell && !RUNNERS.has(program)) {
      return false;
    }

    if (program === 'ssh') {
      return isFed || args.some(isPlaced);
    }

    // `-n` reads a script without running it, and code after `-e` is on the line.
    if (args.some((word) => (isShell ? word === '-n' : word === '-e' || word === '--eval'))) {
      return false;
    }

    const operand = UnseenWords.operandOf({ program, args });

    if (operand === undefined || FED_LIST.test(operand)) {
      return isFed;
    }

    // A script after `-c` with words of its own is read as a command; one that is only the placeholder shows nothing.
    const isCode = isShell && args.some((word) => /^-[a-z]*c$/.test(word));

    return isCode ? /^\{[^\s{}]{0,2}\}$/.test(operand) : isPlaced(operand);
  }

  /** The script of a shell, `bun` or `node`, or the subcommand of `git`: the first word that is no option. */
  private static operandOf(opts: { program: string; args: string[] }): string | undefined {
    const { program, args } = opts;

    return args.find((word, index) => {
      const isOptionValue = program === 'git' && GIT_VALUE_OPTIONS.has(args[index - 1] ?? '');
      const isRunWord = program === 'bun' && (word === 'run' || word === 'x');

      return !word.startsWith('-') && !isOptionValue && !isRunWord;
    });
  }
}
