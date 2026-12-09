import type { ISimpleCommand, IShellLayout } from './common/index.ts';
import { ShellModes } from './common/index.ts';
import { ShellParser } from './shell.ts';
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
  }): string[] {
    const { command, program } = opts;
    const scripts: string[] = NestedScripts.commandStringsOf({ command, program });

    if (program.index === -1) {
      return scripts;
    }

    const name = ShellPrograms.basenameOf({ word: program.name });

    if (ShellPrograms.SHELL_SET.has(name)) {
      const call = ShellPrograms.shellCallOf({ args: program.args });

      if (call.mode === ShellModes.COMMAND && call.word !== undefined) {
        scripts.push(call.word);
      }

      if (call.mode === ShellModes.STDIN) {
        scripts.push(...NestedScripts.stdinScriptsOf({ command }));
      }

      if (call.mode === ShellModes.FILE) {
        scripts.push(...NestedScripts.substitutedScriptsOf({ word: call.word }));

        if (call.word === '/dev/stdin' || call.word === '/dev/fd/0') {
          scripts.push(...NestedScripts.stdinScriptsOf({ command }));
        }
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

      scripts.push(...NestedScripts.substitutedScriptsOf({ word: program.args[at] }));
    }

    if (name === 'eval') {
      scripts.push(program.args.join(' '));
    }

    const trapCode = NestedScripts.trapCodeOf({ args: program.args });

    if (name === 'trap' && trapCode !== undefined) {
      scripts.push(trapCode);
    }

    if (
      /\s/.test(program.name) &&
      command.words
        .slice(0, program.index)
        .some((word) => ['watch', 'parallel'].includes(ShellPrograms.basenameOf({ word })))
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

    for (const [at, word] of words.entries()) {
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
   * The text a shell reads from its standard input, when the line shows it: a here-string, what `echo` or
   * `printf` prints into it, or the body of the heredoc of a `cat` that feeds it.
   */
  private static stdinScriptsOf(opts: { command: ISimpleCommand }): string[] {
    const { input } = opts.command;

    if (input === undefined) {
      return [];
    }

    const scripts = [
      ...input.texts,
      ...input.files.flatMap((word) => NestedScripts.substitutedScriptsOf({ word })),
    ];
    const source = input.pipedFrom;

    if (source !== undefined) {
      scripts.push(...NestedScripts.printedTextsOf({ printer: source }));
    }

    return scripts;
  }

  /**
   * The text a process substitution prints, when a shell or `source` reads it as a script (`bash <(echo git push)`): what
   * `echo` or `printf` prints, or the body of the heredoc of a `cat`, the same texts a pipe into a shell is read for.
   */
  private static substitutedScriptsOf(opts: { word: string | undefined }): string[] {
    const inner = /^<\(([\s\S]*)\)$/.exec(opts.word ?? '')?.[1];

    if (inner === undefined) {
      return [];
    }

    return ShellParser.parseChecked({ command: inner }).commands.flatMap((printer) =>
      NestedScripts.printedTextsOf({ printer }),
    );
  }

  /**
   * What a command prints for a shell to read: `echo` and `printf`, the body of the heredoc of a `cat` and its here-strings. A
   * text with an escape the guard does not decode (`\x67`, `%b`) is printed as a word the shell makes, so the line asks.
   */
  private static printedTextsOf(opts: { printer: ISimpleCommand }): string[] {
    const { printer } = opts;
    const { name, args } = ShellPrograms.programOf({ command: printer });
    const program = ShellPrograms.basenameOf({ word: name });

    if (program === 'echo' || program === 'printf') {
      const printed = NestedScripts.printedBy({ program, args });

      const [format = ''] = args[0] === '--' ? args.slice(1) : args;
      const isFormatted =
        program === 'printf' &&
        [...format.matchAll(/%[-+ #0-9.*]*[a-zA-Z]/g)].some((match) => match[0] !== '%s');

      return [
        isFormatted || /\\(?!n)/.test(printed) ? '$UNREADABLE' : printed.replaceAll('\\n', '\n'),
      ];
    }

    // `tee` passes its standard input through, and so does `cat` with no operand or one that names it (`-`, /dev/stdin, a descriptor).
    const operands = args.filter(
      (word, index) => word === '-' || !word.startsWith('-') || args[index - 1] === '--',
    );
    const isPassing =
      program === 'tee' ||
      (program === 'cat' &&
        (operands.length === 0 ||
          operands.some(
            (word) => word === '-' || word === '/dev/stdin' || word.startsWith('/dev/fd/'),
          )));

    if (program !== 'cat' && program !== 'tee') {
      return ['$UNREADABLE'];
    }

    const scripts = [
      ...(printer.heredoc === undefined ? [] : [printer.heredoc]),
      ...(printer.input?.texts ?? []),
    ];

    // A local file (`cat install.sh`) is read like `bash install.sh`; a `<( )` operand prints what its commands print.
    if (program === 'cat') {
      scripts.push(...operands.flatMap((word) => NestedScripts.substitutedScriptsOf({ word })));
    }

    if (isPassing) {
      const { input } = printer;

      scripts.push(
        ...(input?.files ?? []).flatMap((word) => NestedScripts.substitutedScriptsOf({ word })),
      );

      if (input?.pipedFrom !== undefined) {
        scripts.push(...NestedScripts.printedTextsOf({ printer: input.pipedFrom }));
      }
    }

    return scripts;
  }

  /**
   * What `echo` or `printf` prints: `echo` its words, joined by spaces (an option is a word the parser skips); `printf` its format
   * with each conversion (`%s`, `%b`...) filled from the words that follow, the format again while words are
   * left. A guess toward a hit: a conversion is never read as a width or an escape, only as a place for a word.
   */
  private static printedBy(opts: { program: string; args: string[] }): string {
    if (opts.program === 'echo') {
      return opts.args.join(' ');
    }

    const words = opts.args[0] === '--' ? opts.args.slice(1) : opts.args;
    const [format = '', ...rest] = words;
    const conversion = /%%|%[-+ #0-9.*]*[a-zA-Z]/g;

    if (![...format.matchAll(conversion)].some((match) => match[0] !== '%%')) {
      return format;
    }

    let next = 0;
    let printed = '';

    do {
      printed += format.replace(conversion, (found) =>
        found === '%%' ? '%' : (rest[next++] ?? ''),
      );
    } while (next < rest.length);

    return printed;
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
  static nests(opts: { command: ISimpleCommand }): boolean {
    const program = ShellPrograms.programOf({ command: opts.command });

    return (
      program.splitCommands.length > 0 ||
      NestedScripts.nestedScripts({ command: opts.command, program }).length > 0
    );
  }
}
