import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { ShellPrograms } from './shell-programs.ts';
import { WriteCommands } from './write-commands.ts';

/** The programs that run what the words they get name: a script, a remote command, a subcommand. */
const RUNNERS = new Set(['bun', 'node', 'git', 'ssh']);

/** The options of `git` that take the next word, before the subcommand. */
const GIT_VALUE_OPTIONS = new Set(['-C', '-c']);

/**
 * By program, the options that leave it plain which word says what runs. Any other may take the next word as its value,
 * so which word the program runs is not known.
 */
const PLAIN_OPTIONS: ReadonlyMap<string, RegExp> = new Map([
  ['bun', /^(?:-b|--bail|--bun|--hot|--silent|--smol|--watch|--[\w-]+=.*)$/],
  ['node', /^(?:-c|--check|--test|--watch|--[\w-]+=.*)$/],
  ['git', /^(?:-C|-c|-P|--literal-pathspecs|--no-pager|--[\w-]+=.*)$/],
]);

const PLAIN_SHELL_OPTIONS = /^(?:--|--noprofile|--norc|--posix|-[abcefhilmnouvx]+)$/;

/** The programs that run the command their words make, so that with none written they take it from the input. */
const WRAPPERS = new Set(['command', 'env', 'exec', 'nice', 'nohup', 'sudo', 'timeout']);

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
    const command = opts.commands.find((entry) => {
      return (
        UnseenWords.isFedWrapper({ command: entry }) ||
        UnseenWords.isGivenAlias({ command: entry }) ||
        UnseenWords.isFedWhatRuns({ command: entry }) ||
        UnseenWords.foundBy({ command: entry }).some((run) => {
          return UnseenWords.isFoundWhatRuns({ command: run });
        })
      );
    });

    if (command === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W00-001',
        message: `\`${command.words.join(' ').slice(0, 80)}\` runs words the line does not show: they come from the input or from the files found. Write the command out`,
      },
    ];
  }

  /**
   * `xargs env`, `xargs nice`: `env` makes a command of whatever it is given (`-S`, or the words alone), and a wrapper
   * with no program after it takes the program from the input.
   */
  private static isFedWrapper(opts: { command: ISimpleCommand }): boolean {
    const { words } = opts.command;
    const at = WriteCommands.feederAt({ words, index: words.length });

    if (at === -1) {
      return false;
    }

    const { index } = ShellPrograms.programOf(opts);
    const names = words.map((word) => {
      return ShellPrograms.basenameOf({ word });
    });
    const wraps = names.slice(at + 1, index === -1 ? names.length : index + 1);

    if (wraps.includes('env')) {
      return true;
    }

    return (
      (index === -1 || WRAPPERS.has(names[index] ?? '')) &&
      wraps.some((name) => {
        return WRAPPERS.has(name);
      })
    );
  }

  /** `git -c alias.p=push p`: the word that runs stands for another, which the git guard does not read. */
  private static isGivenAlias(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);

    return (
      ShellPrograms.basenameOf({ word: name }) === 'git' &&
      args.some((word, index) => {
        return (
          (args[index - 1] === '-c' && /^alias\./i.test(word)) ||
          /^--config-env=alias\./i.test(word)
        );
      })
    );
  }

  private static isFedWhatRuns(opts: { command: ISimpleCommand }): boolean {
    const { command } = opts;
    const { name, index, args } = ShellPrograms.programOf({ command });

    if (index === -1 || WriteCommands.feederOf({ command, index }) === '') {
      return false;
    }

    const placeholders = WriteCommands.placeholdersOf({ command });

    const isPlaced = (word: string): boolean => {
      return placeholders.some((placeholder) => {
        return word.includes(placeholder);
      });
    };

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
      const end = rest.findIndex((entry) => {
        return FIND_ENDS.has(entry);
      });

      return [{ ...opts.command, words: end === -1 ? rest : rest.slice(0, end) }];
    });
  }

  private static isFoundWhatRuns(opts: { command: ISimpleCommand }): boolean {
    const { name, index, args } = ShellPrograms.programOf(opts);

    const isPlaced = (word: string): boolean => {
      return word.includes('{}');
    };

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
    if (
      args.some((word) => {
        return isShell ? word === '-n' : word === '-e' || word === '--eval';
      })
    ) {
      return false;
    }

    const operand = UnseenWords.operandOf({ program, args });
    const plain = isShell ? PLAIN_SHELL_OPTIONS : PLAIN_OPTIONS.get(program);
    const options = args
      .slice(0, operand === undefined ? args.length : args.indexOf(operand))
      .filter((word) => {
        return word.startsWith('-');
      });

    if (
      options.some((word) => {
        return plain?.test(word) !== true;
      }) &&
      (isFed || args.some(isPlaced))
    ) {
      return true;
    }

    if (operand === undefined || FED_LIST.test(operand)) {
      return isFed;
    }

    // A script after `-c` with words of its own is read as a command; one that is only the placeholder shows nothing.
    const isCode =
      isShell &&
      args.some((word) => {
        return /^-[a-z]*c$/.test(word);
      });

    return isCode ? /^\{[^\s{}]{0,2}\}$/.test(operand) : isPlaced(operand);
  }

  /** The script of a shell, `bun` or `node`, or the subcommand of `git`: the first word that is no option. */
  private static operandOf(opts: { program: string; args: string[] }): string | undefined {
    const { program, args } = opts;

    return args.find((word, index) => {
      const previous = args[index - 1] ?? '';
      // A shell's `-o`, alone or last of a group, takes a name: `bash -euo pipefail`.
      const isOptionValue =
        program === 'git'
          ? GIT_VALUE_OPTIONS.has(previous)
          : ShellPrograms.SHELL_SET.has(program) && /^-[a-z]*o$/.test(previous);
      const isRunWord = program === 'bun' && (word === 'run' || word === 'x');

      return !word.startsWith('-') && !isOptionValue && !isRunWord;
    });
  }
}
