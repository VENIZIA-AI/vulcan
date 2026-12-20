import { posix } from 'node:path';
import type { ISimpleCommand, IWriteHit, TCommandsOf } from './common/index.ts';
import { OwnerWords } from './owner-words.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The programs that run what they are fed as commands or give it to the program they run. */
const FEEDING_WRAPPERS = new Set(['xargs', 'parallel']);

/** The directories a printer may be named from: its own name, or a path that does not lead to a program the line made. */
const PRINTER_DIRECTORIES = new Set(['/bin', '/usr/bin', '/usr/local/bin']);

/** A path that starts at the home folder or the project's root, with no other variable: written like `~/...`. */
const TRUSTED_BASE = /^(?:\$\{?HOME\}?|\$\(git rev-parse --show-toplevel\))\/[^$`*?[]*$/;

/** A path under which standard input, a descriptor or a process is a file. */
const DEVICE = /^\/(?:dev|proc)\//;

/** Stands in a written file for a text the line does not show in full. No shell text can hold a NUL byte. */
const UNSEEN = '\0unseen';

/**
 * What feeds a shell or `source` that reads its script from standard input. A feed is known when the line shows it: a printer
 * (`echo`, `printf`, `cat` with its heredoc or here-string, and `cat` and `tee` that pass it on), a heredoc, a literal
 * local file, a process substitution that prints. Any other feed is a script the line does not show, and it asks.
 */
export class ShellFeeds {
  /** A word the shell makes where a script stands: the parser reads it as a program the line does not show, so the line asks. */
  static readonly UNREADABLE = '$UNREADABLE';

  /** Whether a path names standard input, a descriptor or a process (not `/dev/null`), written however it is. */
  static isDevice(opts: { word: string }): boolean {
    const path = posix.normalize(opts.word);

    return DEVICE.test(path) && path !== '/dev/null';
  }

  /**
   * Whether the shell makes the value of a word of a command into text a shell will read: a variable, a substitution, a
   * backtick (and, for the words of a command, a glob). A `$` the line quoted (`'$X'`) is a character, not a variable.
   */
  static isLive(opts: { word: string; command: ISimpleCommand; isGlob: boolean }): boolean {
    const quoted = opts.command.quotedDollars?.get(opts.word) ?? 0;
    const dollars = opts.word.split('$').length - 1;
    const text = quoted > 0 ? opts.word.replaceAll('$', '') : opts.word;

    if (dollars > quoted) {
      return true;
    }

    return opts.isGlob ? OwnerWords.isMade({ word: text }) : text.includes('`');
  }

  /** Whether a command runs under `xargs` or `parallel`, which feed it words from their standard input. */
  static isFedByWrapper(opts: { command: ISimpleCommand }): boolean {
    const { index } = ShellPrograms.programOf({ command: opts.command });

    return opts.command.words.slice(0, index === -1 ? 0 : index).some((word) => {
      return FEEDING_WRAPPERS.has(ShellPrograms.basenameOf({ word }));
    });
  }

  /** Whether a `-c` script of a command under `xargs` or `parallel` is missing or is the string they replace with a line. */
  static isReplaced(opts: { command: ISimpleCommand; script: string | undefined }): boolean {
    if (opts.script === undefined) {
      return true;
    }

    const { words } = opts.command;
    const replaced = new Set(['{}']);

    const indexedWords = words.entries();

    for (const [at, word] of indexedWords) {
      if (/^-I./.test(word) || word.startsWith('--replace=')) {
        replaced.add(word.slice(word.startsWith('--') ? '--replace='.length : 2));
      } else if (word === '-I') {
        replaced.add(words[at + 1] ?? '');
      }
    }

    return replaced.has(opts.script);
  }

  /**
   * The text a shell, or `source` given `/dev/stdin`, reads from its standard input: the here-strings, what a pipe or a process
   * substitution prints. A feed the line does not show gives an unreadable word: no input, a descriptor copied from another
   * (`<&3`), a device or a made word as a file, a feeder that is not a printer, or a line that rebinds descriptors.
   */
  static feedOf(opts: {
    command: ISimpleCommand;
    isRebound: boolean;
    parse: TCommandsOf;
    printed?: ReadonlyMap<string, string[]>;
  }): string[] {
    const { input } = opts.command;

    if (opts.isRebound || input === undefined || input.isDuplicated === true) {
      return [ShellFeeds.UNREADABLE];
    }

    const isLiveText = input.texts.some((word) => {
      return ShellFeeds.isLive({ word, command: opts.command, isGlob: false });
    });

    // The shell expands a here-string and an unquoted heredoc before the shell that reads them sees the text.
    if (
      isLiveText ||
      (opts.command.expandedBodies ?? []).some((body) => {
        return /[$`]/.test(body);
      })
    ) {
      return [ShellFeeds.UNREADABLE];
    }

    const scripts = [...input.texts];
    let isKnown = input.texts.length > 0 || input.hasHeredoc;

    for (const word of input.files) {
      if (word.startsWith('<(')) {
        scripts.push(...ShellFeeds.substitutedScriptsOf({ word, parse: opts.parse }));
      } else if (ShellFeeds.textsAt({ printed: opts.printed, path: word }) !== undefined) {
        scripts.push(...ShellFeeds.readableAt({ printed: opts.printed, path: word }));
      } else if (OwnerWords.isMade({ word }) || ShellFeeds.isDevice({ word })) {
        return [ShellFeeds.UNREADABLE];
      }

      isKnown = true;
    }

    if (input.pipedFrom !== undefined) {
      scripts.push(...ShellFeeds.printedTextsOf({ printer: input.pipedFrom, parse: opts.parse }));
      isKnown = true;
    }

    return isKnown ? scripts : [ShellFeeds.UNREADABLE];
  }

  /**
   * The text each file holds that a printer of the commands writes into it, by normalised path: a redirect (`echo ls > f`,
   * `cat > f <<EOF`), `tee f` fed by a printer, and a copy or a move of such a file.
   */
  static writtenByPrinters(opts: {
    commands: ISimpleCommand[];
    parse: TCommandsOf;
  }): Map<string, string[]> {
    const written = new Map<string, string[]>();

    for (const command of opts.commands) {
      const program = ShellPrograms.basenameOf({ word: command.words[0] ?? '' });

      ShellFeeds.addCopies({ command, program, written, parse: opts.parse });

      if (!['echo', 'printf', 'cat', 'tee'].includes(program)) {
        continue;
      }

      for (const target of command.redirects) {
        if (target.startsWith('&') || target.startsWith('/dev/')) {
          continue;
        }

        const key = posix.normalize(target);

        written.set(key, [
          ...(written.get(key) ?? []),
          ...ShellFeeds.printedTextsOf({ printer: command, parse: opts.parse }),
        ]);
      }
    }

    return written;
  }

  /**
   * The texts of a file the line wrote, by any spelling of its path. The parser does not know the working directory, so
   * an absolute path that ends in a relative one is taken for the same file, and what it holds is read only as far as
   * the line shows it.
   */
  static textsAt(opts: {
    printed: ReadonlyMap<string, string[]> | undefined;
    path: string;
  }): string[] | undefined {
    const path = posix.normalize(opts.path);
    const exact = opts.printed?.get(path);

    if (exact !== undefined) {
      return exact;
    }

    const isTail = (long: string, short: string): boolean => {
      return long.startsWith('/') && !short.startsWith('/') && long.endsWith(`/${short}`);
    };

    const other = [...(opts.printed ?? [])].find(([key]) => {
      return isTail(key, path) || isTail(path, key);
    });

    return other?.[1].map(ShellFeeds.seenOrMarked);
  }

  /** One hit for a line that runs a file it wrote whose text cannot be read, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[]; parse: TCommandsOf }): IWriteHit[] {
    const printed = ShellFeeds.writtenByPrinters(opts);

    if (
      !opts.commands.some((command) => {
        return ShellFeeds.runsUnseen({ command, printed });
      })
    ) {
      return [];
    }

    return [
      {
        rule: 'V-W00-001',
        message:
          'the line runs a file it writes, and the text cannot be read in full (a variable or a substitution in it)',
      },
    ];
  }

  /** Whether a command runs a file the line wrote whose text cannot be read: nothing is refused for it, so it asks. */
  private static runsUnseen(opts: {
    command: ISimpleCommand;
    printed: ReadonlyMap<string, string[]>;
  }): boolean {
    const { command, printed } = opts;
    const { name, args } = ShellPrograms.programOf({ command });
    const program = ShellPrograms.basenameOf({ word: name });

    if (name.includes('/') && ShellFeeds.byPathAt({ printed, name }).includes(UNSEEN)) {
      return true;
    }

    if (!ShellPrograms.SHELL_SET.has(program) && program !== 'source' && program !== '.') {
      return false;
    }

    return [...args, ...(command.input?.files ?? [])].some((path) => {
      return ShellFeeds.textsAt({ printed, path })?.includes(UNSEEN) === true;
    });
  }

  /** The texts of a written file that can be read as a script. */
  private static readableAt(opts: {
    printed: ReadonlyMap<string, string[]> | undefined;
    path: string;
  }): string[] {
    return (ShellFeeds.textsAt(opts) ?? []).filter((text) => {
      return text !== UNSEEN;
    });
  }

  /** The text, or the mark of one that cannot be read in full: it holds what the shell makes at run time. */
  private static seenOrMarked(text: string): string {
    return text === ShellFeeds.UNREADABLE || /[$`]/.test(text) ? UNSEEN : text;
  }

  /** The shell script a file run by its path holds, each text readable or marked. */
  private static byPathAt(opts: {
    name: string;
    printed: ReadonlyMap<string, string[]> | undefined;
  }): string[] {
    return (ShellFeeds.textsAt({ printed: opts.printed, path: opts.name }) ?? [])
      .filter((text) => {
        return !/^#!(?![^\n]*\b(?:ba|da|k|z)?sh\b)/.test(text);
      })
      .map(ShellFeeds.seenOrMarked);
  }

  /**
   * The script a program run by its path holds, when a printer of the line wrote that file (`echo ls > f; ./f`). A file
   * whose first line names another interpreter is no shell script.
   */
  static runByPath(opts: {
    name: string;
    printed: ReadonlyMap<string, string[]> | undefined;
  }): string[] {
    if (!opts.name.includes('/')) {
      return [];
    }

    return ShellFeeds.byPathAt(opts).filter((text) => {
      return text !== UNSEEN;
    });
  }

  /**
   * Adds the files `tee` writes from a printer, and the one `cp`, `mv` or `ln` makes of a written file. What cannot be
   * read is carried over as a mark. The target may be a folder, so the file is also known inside it.
   */
  private static addCopies(opts: {
    command: ISimpleCommand;
    program: string;
    written: Map<string, string[]>;
    parse: TCommandsOf;
  }): void {
    const { command, program, written } = opts;
    const operands = command.words.slice(1).filter((word) => {
      return !word.startsWith('-');
    });
    const from = command.input?.pipedFrom;
    let texts: string[] = [];
    let targets: string[] = [];

    if (program === 'tee' && from !== undefined) {
      texts = ShellFeeds.printedTextsOf({ printer: from, parse: opts.parse });
      targets = operands;
    } else if (['cp', 'ln', 'mv'].includes(program) && operands.length === 2) {
      const [source = '', target = ''] = operands;

      texts = ShellFeeds.textsAt({ printed: written, path: source }) ?? [];
      targets = [target, posix.join(target, posix.basename(source))];
    }

    if (texts.length === 0) {
      return;
    }

    for (const target of targets) {
      written.set(posix.normalize(target), texts.map(ShellFeeds.seenOrMarked));
    }
  }

  /** The script a shell or `source` is given as its operand, when the operand is not a literal local file. */
  static scriptOperandOf(opts: {
    word: string | undefined;
    command: ISimpleCommand;
    isRebound: boolean;
    parse: TCommandsOf;
    printed?: ReadonlyMap<string, string[]>;
  }): string[] {
    const { word } = opts;

    if (word === undefined) {
      return [];
    }

    // A file a printer of the line wrote is read as the script it holds, as the same text piped in would be.
    if (ShellFeeds.textsAt({ printed: opts.printed, path: word }) !== undefined) {
      return ShellFeeds.readableAt({ printed: opts.printed, path: word });
    }

    if (word.startsWith('<(')) {
      return opts.isRebound
        ? [ShellFeeds.UNREADABLE]
        : ShellFeeds.substitutedScriptsOf({ word, parse: opts.parse });
    }

    if (ShellFeeds.isDevice({ word })) {
      return ShellFeeds.feedOf(opts);
    }

    const isTrusted = !opts.isRebound && !word.includes('..') && TRUSTED_BASE.test(word);

    return OwnerWords.isMade({ word }) && !isTrusted ? [ShellFeeds.UNREADABLE] : [];
  }

  /**
   * The text a process substitution prints, when a shell or `source` reads it as a script (`bash <(echo git push)`): what
   * each command inside it prints.
   */
  static substitutedScriptsOf(opts: { word: string | undefined; parse: TCommandsOf }): string[] {
    const inner = /^<\(([\s\S]*)\)$/.exec(opts.word ?? '')?.[1];

    if (inner === undefined) {
      return [];
    }

    return opts.parse({ command: inner }).flatMap((printer) => {
      return ShellFeeds.printedTextsOf({ printer, parse: opts.parse });
    });
  }

  /**
   * What a command prints for a shell to read: `echo` and `printf`, the heredoc and here-strings of a `cat`, and what `cat`
   * and `tee` pass on from what feeds them. Any other program prints what the line does not show. A text with an escape the
   * guard does not decode (`\x67`, `%b`) is printed as a word the shell makes, so the line asks.
   */
  static printedTextsOf(opts: { printer: ISimpleCommand; parse: TCommandsOf }): string[] {
    const { printer } = opts;
    const { name, args } = ShellPrograms.programOf({ command: printer });
    const program = ShellPrograms.basenameOf({ word: name });

    // `xargs echo` prints the words it is fed, not the ones the line shows.
    if (ShellFeeds.isFedByWrapper({ command: printer })) {
      return [ShellFeeds.UNREADABLE];
    }

    // A printer named by a path may be a program the line made; only the system's own count.
    if (name.includes('/') && !PRINTER_DIRECTORIES.has(posix.dirname(name))) {
      return [ShellFeeds.UNREADABLE];
    }

    if (program === 'echo' || program === 'printf') {
      return args.some((word) => {
        return ShellFeeds.isLive({ word, command: printer, isGlob: true });
      })
        ? [ShellFeeds.UNREADABLE]
        : [ShellFeeds.printedBy({ program, args })];
    }

    if (program !== 'cat' && program !== 'tee') {
      return [ShellFeeds.UNREADABLE];
    }

    const operands =
      program === 'tee'
        ? []
        : args.filter((word, index) => {
            return word === '-' || !word.startsWith('-') || args[index - 1] === '--';
          });
    const isLive =
      (printer.expandedBodies ?? []).some((body) => {
        return /[$`]/.test(body);
      }) ||
      (printer.input?.texts ?? []).some((word) => {
        return ShellFeeds.isLive({ word, command: printer, isGlob: false });
      });

    if (isLive) {
      return [ShellFeeds.UNREADABLE];
    }

    const scripts = printer.heredoc === undefined ? [] : [printer.heredoc];

    for (const word of operands) {
      if (word.startsWith('<(')) {
        scripts.push(...ShellFeeds.substitutedScriptsOf({ word, parse: opts.parse }));
      } else if (word !== '-' && (OwnerWords.isMade({ word }) || ShellFeeds.isDevice({ word }))) {
        return [ShellFeeds.UNREADABLE];
      }
    }

    // `tee` and a `cat` with no operand or a `-` pass their standard input on; a `cat` of local files only reads them.
    if (program === 'tee' || operands.length === 0 || operands.includes('-')) {
      scripts.push(
        ...(printer.heredoc === undefined
          ? ShellFeeds.feedOf({ command: printer, isRebound: false, parse: opts.parse })
          : (printer.input?.texts ?? [])),
      );
    }

    return scripts;
  }

  /**
   * What `echo` or `printf` prints: `echo` its words, joined by spaces (an option is a word the parser skips); `printf` its
   * format with each conversion filled from the words that follow, the format again while words are left. A conversion
   * other than a plain `%s`, or an escape other than `\n`, is not decoded: the text is then an unreadable word.
   */
  private static printedBy(opts: { program: string; args: string[] }): string {
    const words = opts.args[0] === '--' ? opts.args.slice(1) : opts.args;
    const [format = '', ...rest] = words;
    const conversion = /%%|%[-+ #0-9.*]*[a-zA-Z]/g;
    const found = [...format.matchAll(conversion)].map((match) => {
      return match[0];
    });
    let printed = opts.args.join(' ');

    if (opts.program === 'printf') {
      if (
        found.some((one) => {
          return one !== '%s' && one !== '%%';
        })
      ) {
        return ShellFeeds.UNREADABLE;
      }

      printed = format;

      if (found.includes('%s')) {
        let next = 0;

        printed = '';

        do {
          printed += format.replace(conversion, (one) => {
            return one === '%%' ? '%' : (rest[next++] ?? '');
          });
        } while (next < rest.length);
      }
    }

    return /\\(?!n)/.test(printed) ? ShellFeeds.UNREADABLE : printed.replaceAll('\\n', '\n');
  }
}
