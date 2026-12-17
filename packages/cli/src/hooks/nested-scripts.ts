import type { ISimpleCommand, IShellLayout, TCommandsOf } from './common/index.ts';
import { ShellModes } from './common/index.ts';
import { ShellFeeds } from './shell-feeds.ts';
import { ShellPrograms } from './shell-programs.ts';
import { ShellRedirects } from './shell-redirects.ts';
import { ShellTokens } from './shell-tokens.ts';
import { ShellWords } from './shell-words.ts';

/** The programs that run the string their `-c` option gives in a shell. */
const COMMAND_STRING_PROGRAMS = new Set(['su', 'runuser', 'flock', 'script']);

/** The scripts a command runs inside itself: a shell's `-c` string or standard input, a `trap`, a command string option. */
export class NestedScripts {
  /** The program of the last simple command of `text` from `from`: what a heredoc that starts after it is fed to. */
  static programBefore(opts: { text: string; from: number; layout: IShellLayout }): string {
    const { text, layout } = opts;
    let words: string[] = [];
    let index = opts.from;

    while (index < text.length) {
      const char = text[index] ?? '';

      if (char === ' ' || char === '\t') {
        index += 1;
        continue;
      }

      // A redirect and its operand are not words of the command.
      if (char === '>' || char === '<' || ShellTokens.isAmpersandRedirect({ text, at: index })) {
        const operator = ShellRedirects.operatorAt({ text, from: index });
        // A process substitution in the place of a word is skipped whole.
        const isProcess = text[index + 1] === '(';
        const operand = ShellRedirects.operandAt({
          text,
          from: isProcess ? index : operator.end,
          layout,
          isDuplicate: operator.isDuplicate,
        });

        index = Math.max(operand.next, operator.end);
        continue;
      }

      if (';|&()\n'.includes(char)) {
        words = [];
        index += 1;
        continue;
      }

      const word = ShellWords.readWord({ text, from: index, layout });
      const isDescriptor =
        ShellRedirects.isDescriptorName({ word: word.value }) &&
        (text[word.next] === '>' || text[word.next] === '<');

      if (!isDescriptor) {
        words.push(word.value);
      }

      index = Math.max(word.next, index + 1);
    }

    return ShellPrograms.basenameOf({
      word: ShellPrograms.programOf({ command: { words, redirects: [], assignments: [] } }).name,
    });
  }

  /**
   * The command lines a command carries as text: the script of `sh -c`, the words of `eval`, and the string
   * `watch` joins its words into and hands to a shell (`watch 'git push'`).
   */
  static nestedScripts(opts: {
    command: ISimpleCommand;
    program: ReturnType<typeof ShellPrograms.programOf>;
    parse: TCommandsOf;
    /** The text rebinds a descriptor (`exec`, `coproc`): what standard input holds is not what the line feeds it. */
    isRebound?: boolean;
    /** The text of each file a printer of the line writes: what a shell that runs the file runs. */
    printed?: ReadonlyMap<string, string[]>;
  }): string[] {
    const { command, program, parse } = opts;
    const isRebound = opts.isRebound === true;
    const { printed } = opts;
    const scripts: string[] = NestedScripts.commandStringsOf({ command, program });

    // `parallel` with no command runs the lines it is fed as commands.
    const [first = '', ...others] = command.words;

    if (
      ShellPrograms.basenameOf({ word: first }) === 'parallel' &&
      others.every((word) => {
        return word.startsWith('-');
      })
    ) {
      scripts.push(...ShellFeeds.feedOf({ command, isRebound, printed, parse }));
    }

    if (program.index === -1) {
      return scripts;
    }

    scripts.push(...ShellFeeds.runByPath({ name: program.name, printed }));

    const name = ShellPrograms.basenameOf({ word: program.name });

    if (ShellPrograms.SHELL_SET.has(name)) {
      const call = ShellPrograms.shellCallOf({ args: program.args });

      if (call.mode === ShellModes.COMMAND) {
        if (call.word !== undefined) {
          scripts.push(call.word);

          // The shell makes part of the script before the shell that runs it sees it: `bash -c "ls $DIR"`.
          if (ShellFeeds.isLive({ word: call.word, command, isGlob: false })) {
            scripts.push(ShellFeeds.UNREADABLE);
          }
        }

        // `xargs bash -c` with no script, or one that is the replace string, runs the lines it is fed.
        if (
          ShellFeeds.isFedByWrapper({ command }) &&
          ShellFeeds.isReplaced({ command, script: call.word })
        ) {
          scripts.push(...ShellFeeds.feedOf({ command, isRebound, printed, parse }));
        }
      }

      if (call.mode === ShellModes.STDIN) {
        scripts.push(...ShellFeeds.feedOf({ command, isRebound, printed, parse }));
      }

      if (call.mode === ShellModes.FILE) {
        scripts.push(
          ...ShellFeeds.scriptOperandOf({ word: call.word, command, isRebound, printed, parse }),
        );
      }
    }

    // `source` and `.` read their first operand as a script.
    if (name === 'source' || name === '.') {
      let at = 0;

      // `-p PATH` may repeat, and `--` ends the options; the first operand after them is the script.
      while (program.args[at] === '-p') {
        at += 2;
      }

      if (program.args[at] === '--') {
        at += 1;
      }

      scripts.push(
        ...ShellFeeds.scriptOperandOf({
          word: program.args[at],
          command,
          isRebound,
          printed,
          parse,
        }),
      );
    }

    if (name === 'eval') {
      scripts.push(program.args.join(' '));
    }

    // `bun exec` hands its string to a shell.
    const [subcommand, script] = program.args.filter((word) => {
      return !word.startsWith('-');
    });

    if (name === 'bun' && subcommand === 'exec' && script !== undefined) {
      scripts.push(script);
    }

    const trapCode = NestedScripts.trapCodeOf({ args: program.args });

    if (name === 'trap' && trapCode !== undefined) {
      scripts.push(trapCode);
    }

    if (
      /\s/.test(program.name) &&
      command.words.slice(0, program.index).some((word) => {
        return ['watch', 'parallel'].includes(ShellPrograms.basenameOf({ word }));
      })
    ) {
      scripts.push([program.name, ...program.args].join(' '));
    }

    return scripts;
  }

  /**
   * The string `su`, `runuser`, `flock` and `script` hand to a shell with `-c` or `--command` (`su -c 'cmd' user`, `script -qec 'cmd'
   * /dev/null`, `flock file -c 'cmd'`), when the program is one of them or stands behind wrappers that are not the program.
   */
  private static commandStringsOf(opts: {
    command: ISimpleCommand;
    program: ReturnType<typeof ShellPrograms.programOf>;
  }): string[] {
    const { words } = opts.command;
    const strings: string[] = [];
    const last = opts.program.index === -1 ? words.length : opts.program.index;

    const indexedWords = words.entries();

    for (const [at, word] of indexedWords) {
      if (at > last || !COMMAND_STRING_PROGRAMS.has(ShellPrograms.basenameOf({ word }))) {
        continue;
      }

      for (let index = at + 1; index < words.length; index += 1) {
        const option = words[index] ?? '';

        if (option === '--command' || /^-[A-Za-z]*c$/.test(option)) {
          const script = words[index + 1];

          if (script !== undefined) {
            strings.push(script);
          }

          index += 1;
        } else if (option.startsWith('--command=')) {
          strings.push(option.slice('--command='.length));
        }
      }
    }

    return strings;
  }

  /**
   * The code `trap` sets: its first operand, when signals follow it. `-p` and `-l` print, `-` resets, and a
   * lone operand names a signal: none of them is code.
   */
  private static trapCodeOf(opts: { args: string[] }): string | undefined {
    if (/^-[pl]+$/.test(opts.args[0] ?? '')) {
      return undefined;
    }

    const at = opts.args[0] === '--' ? 1 : 0;

    const code = opts.args[at];

    return code === undefined || code === '-' || opts.args.length <= at + 1 ? undefined : code;
  }

  /** Whether the command carries another command line to read: a script, an eval, a `watch` string, or an `env -S`. */
  static nests(opts: { command: ISimpleCommand; parse: TCommandsOf }): boolean {
    const program = ShellPrograms.programOf({ command: opts.command });

    return (
      program.splitCommands.length > 0 ||
      NestedScripts.nestedScripts({ ...opts, program }).length > 0
    );
  }
}
