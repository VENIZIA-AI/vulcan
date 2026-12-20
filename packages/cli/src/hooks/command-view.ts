import { CommandForms } from './command-forms.ts';
import type { ILineReading, ISimpleCommand } from './common/index.ts';
import { LineReader } from './line-reading.ts';
import { ShellPrograms } from './shell-programs.ts';
import { ShellParser } from './shell.ts';

/** Programs whose arguments are messages and titles for the write guards (a commit message, an issue body). */
const MESSAGE_PROGRAMS = new Set(['git', 'gh']);

/** The options with which a shell is given its script as the next word. */
const SCRIPT_OPTIONS = new Set(['-c', '-lc']);

/** The names of `package.json` scripts that `bun run` is trusted with: a file the line wrote has no such name. */
const CONVENTIONAL_SCRIPTS = new Set([
  'build',
  'lint',
  'test',
  'check',
  'dev',
  'format',
  'typecheck',
  'start',
]);

/** The project's own VULCAN bin, as `bun` is given it. */
const VULCAN_BIN = 'node_modules/.bin/vulcan';

/** The scopes of VULCAN whose arguments are titles and notes of the board: nothing in them is run. */
const VULCAN_NOTE_SCOPES = new Set(['flow', 'event']);

/** The one file a redirect may name on a line whose texts are skipped, bar a build step's log. */
const NULL_DEVICE = '/dev/null';

/** `>(cmd)` and `<(cmd)`: a command fed by, or feeding, the line through a file name. */
const PROCESS_SUBSTITUTION = /[<>]\(/;

/** `>&3`: output sent to a descriptor the line did not start with. */
const OTHER_DESCRIPTOR = />&\s*(?:[3-9$]|[12]\d)/;

/** A target of `make` written as a name: no option, assignment or path. */
const MAKE_TARGET = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** The flags `bun install` takes on such a line. */
const INSTALL_FLAGS: ReadonlySet<string> = new Set(['--frozen-lockfile', '--silent']);

/** Programs that read their heredoc as a query or a script: the body is part of what they run. */
const HEREDOC_READERS = new Set([
  'ssh',
  'psql',
  'mysql',
  'mariadb',
  'mongosh',
  'mongo',
  'sqlite3',
  'redis-cli',
  'python',
  'python3',
  'node',
  'bun',
  'deno',
  'ruby',
  'perl',
  'php',
]);

/** Programs that run what a pipe feeds them: `echo "kubectl apply -f x" | sh`. */
const PIPE_RUNNERS = new Set([
  ...ShellPrograms.SHELL_NAMES,
  'psql',
  'mysql',
  'mariadb',
  'mongosh',
  'mongo',
  'sqlite3',
  'python',
  'python3',
  'node',
  'bun',
  'ssh',
]);

/** What a command line runs, for a guard that must not let an unread part through. */
export interface ICommandView {
  /** One text per simple command, as `CommandView.commandTextsOf` gives them. */
  texts: string[];
  /** The simple command behind each of `texts`; `undefined` for a whole line that pipes into a runner. */
  sources: (ISimpleCommand | undefined)[];
  /** The simple commands whose arguments are not data, a reader's heredoc body still on them. */
  commands: ISimpleCommand[];
  /** Every simple command of the line, data too, in the parser's order. */
  parsed: ISimpleCommand[];
  /** The commands whose words nothing on the line runs (`CommandView.unrunOf`). */
  unrun: ReadonlySet<ISimpleCommand>;
  /** Part of the line was not read: the guard asks. */
  isOverBudget: boolean;
  /** Part of the line could not be followed to its end: the guard asks. */
  isUncertain: boolean;
  /** A command's program is a variable or a substitution: the guard asks. */
  hasUnknownProgram: boolean;
}

export class CommandView {
  /**
   * Whether a command is `vulcan flow ...` or `vulcan event ...` and the whole line: its first word is `vulcan`, or
   * `bun` with the project's bin, and the line holds nothing besides that one command. Anything else is read like
   * every command.
   */
  private static isPlainNote(opts: { command: ISimpleCommand; line?: ILineReading }): boolean {
    return CommandView.isNote(opts) && opts.line?.isOneCommand === true;
  }

  /** A `vulcan flow` or `vulcan event` call at the top of the line, with no assignment before it. */
  private static isNote(opts: { command: ISimpleCommand }): boolean {
    const { assignments, scope, words } = opts.command;
    const [first, second, third] = words;
    const isCall =
      (first === 'vulcan' && VULCAN_NOTE_SCOPES.has(second ?? '')) ||
      (first === 'bun' && second === VULCAN_BIN && VULCAN_NOTE_SCOPES.has(third ?? ''));

    return isCall && assignments.length === 0 && scope === undefined;
  }

  /** A command that is given a text of the person's own: a note of the board, a search, a commit, a text for GitHub. */
  private static isTextTaker(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);

    return (
      CommandView.isNote(opts) ||
      (LineReader.isPlain(opts) && CommandForms.takesText({ program: name, args }))
    );
  }

  /** `make <target>...` or `bun install`: the project's own build, which runs the files the project holds. */
  private static isBuildStep(opts: { command: ISimpleCommand }): boolean {
    const [program, ...args] = opts.command.words;

    if (program === 'make') {
      return args.every((word) => {
        return word === '-k' || MAKE_TARGET.test(word);
      });
    }

    return (
      program === 'bun' &&
      args[0] === 'install' &&
      args.slice(1).every((word) => {
        return INSTALL_FLAGS.has(word);
      })
    );
  }

  /**
   * Whether a command of a line that is not literal leaves every text where nothing runs it. A reading command or a text
   * taker sends what it prints to no file; a build step may, to a `.log` file. Nothing else is on such a line, and a
   * command inside another is one a text taker carries.
   */
  private static isHarmless(opts: { command: ISimpleCommand }): boolean {
    const { assignments, carrier, redirects, scope } = opts.command;
    const isTop = scope === undefined;
    const isCarried = carrier !== undefined && CommandView.isTextTaker({ command: carrier });

    if (assignments.length > 0 || (!isTop && !isCarried)) {
      return false;
    }

    if (CommandView.isBuildStep(opts)) {
      return redirects.every((target) => {
        return target === NULL_DEVICE || target.endsWith('.log');
      });
    }

    // The words as written: a wrapper (`xargs`, `parallel`) would add arguments to `sed` that the line does not show.
    const [program = '', ...args] = opts.command.words;

    return (
      redirects.every((target) => {
        return target === NULL_DEVICE;
      }) &&
      (CommandView.isTextTaker(opts) ||
        LineReader.isPlain(opts) ||
        CommandForms.isLinePrint({ program, args }))
    );
  }

  /** `sh -c '<script>'` with nothing else, the script written with literal words: what it runs is read on its own. */
  private static isLiteralScript(opts: { command: ISimpleCommand }): boolean {
    const { assignments, words } = opts.command;
    const [shell = '', option = '', script] = words;

    return (
      assignments.length === 0 &&
      words.length === 3 &&
      ShellPrograms.SHELL_SET.has(shell) &&
      SCRIPT_OPTIONS.has(option) &&
      script !== undefined &&
      LineReader.isLiteral({ line: script })
    );
  }

  /**
   * The commands whose words nothing on the line runs, for a row whose program names are words of ordinary text
   * (`http`). Nothing on the line is piped into another kind of command. On a literal line: a reading command
   * (`LineReader.isPlain`) and a shell that carries a literal script. On any other line (a redirect, a variable): the
   * text takers, and only when every command of the line is harmless (`isHarmless`) and no process substitution is on it.
   */
  private static unrunOf(opts: {
    line: string;
    commands: ISimpleCommand[];
    isRead: boolean;
  }): ReadonlySet<ISimpleCommand> {
    const { commands } = opts;
    const isFedPlainly = commands.every((command) => {
      return command.input?.pipedFrom === undefined || LineReader.isPlain({ command });
    });

    if (!opts.isRead || !isFedPlainly) {
      return new Set();
    }

    if (!LineReader.isLiteral({ line: opts.line })) {
      const isKept =
        !PROCESS_SUBSTITUTION.test(opts.line) &&
        !OTHER_DESCRIPTOR.test(opts.line) &&
        commands.every((command) => {
          return CommandView.isHarmless({ command });
        });

      return new Set(
        isKept
          ? commands.filter((command) => {
              return CommandView.isTextTaker({ command });
            })
          : [],
      );
    }

    // A file the line wrote (a commit message, `--output`) may be the one something runs, and the line does not show its text:
    // the skip holds only when every command is a reader or one of the few that run what the project holds.
    if (
      !commands.every((command) => {
        return CommandView.isTrusted({ command });
      })
    ) {
      return new Set();
    }

    const isCarried = (command: ISimpleCommand): boolean => {
      return (
        command.carrier === undefined ||
        (CommandView.isLiteralScript({ command: command.carrier }) && isCarried(command.carrier))
      );
    };

    return new Set(
      commands.filter((command) => {
        return (
          (LineReader.isPlain({ command }) || CommandView.isLiteralScript({ command })) &&
          isCarried(command)
        );
      }),
    );
  }

  /**
   * Whether a command of a literal line runs nothing that the line did not write: a reader, a literal `sh -c` script, or the
   * short list of commands that run what the project holds (`make <targets>`, `bun install`, `bun test <paths>`, `bun run
   * <name>`, `bun node_modules/.bin/vulcan ...`, `sh -n`).
   */
  static isTrusted(opts: { command: ISimpleCommand }): boolean {
    const { command } = opts;
    const [program = '', ...args] = command.words;

    const isPath = (word: string): boolean => {
      return /^[\w./@-]+$/.test(word) && !word.startsWith('-');
    };

    const isOwnBin = program === 'bun' && args[0] === VULCAN_BIN;
    const isTest = program === 'bun' && args[0] === 'test' && args.slice(1).every(isPath);
    const isRun =
      program === 'bun' &&
      args[0] === 'run' &&
      CommandView.isConventional({ name: args[1] ?? '' }) &&
      args.slice(2).every(isPath);
    const isCheck = ShellPrograms.SHELL_SET.has(program) && args.length === 1 && args[0] === '-n';
    // `cd` runs nothing, and `bun check` is the project's own type check.
    const isMove =
      program === 'cd' &&
      args.every((word) => {
        return /^[\w./@~-]+$/.test(word) && !/(?:^|\/)\.git(?:\/|$)/.test(word);
      });
    const isTypes =
      program === 'bun' &&
      args[0] === 'check' &&
      args.slice(1).every((word) => {
        return /^[\w./@=-]+$/.test(word);
      });
    // A build step inside a literal `sh -c` is the same build step.
    const isBuild =
      CommandView.isBuildStep(opts) &&
      command.redirects.every((target) => {
        return target === NULL_DEVICE || target.endsWith('.log');
      });
    const isListed =
      command.assignments.length === 0 &&
      (isBuild || isOwnBin || isTest || isRun || isCheck || isMove || isTypes);

    return (
      isListed ||
      CommandView.isHarmless(opts) ||
      LineReader.isPlain(opts) ||
      CommandView.isLiteralScript(opts)
    );
  }

  /** `test`, or `test:unit`: a conventional name, alone or with parts after a colon. */
  private static isConventional(opts: { name: string }): boolean {
    const [base = '', ...parts] = opts.name.split(':');

    return (
      CONVENTIONAL_SCRIPTS.has(base) &&
      parts.every((part) => {
        return /^[\w-]+$/.test(part);
      })
    );
  }

  /** The values of a command's own assignments. */
  private static assignedOf(opts: { command: ISimpleCommand }): string[] {
    return opts.command.assignments.map((word) => {
      return word.slice(word.indexOf('=') + 1);
    });
  }

  /** The text of one simple command: the words, a bare name for data, a reader's heredoc body appended. */
  private static textOf(opts: {
    command: ISimpleCommand;
    withMessages: boolean;
    line: ILineReading;
  }): string {
    const { command } = opts;
    const name = ShellPrograms.basenameOf({ word: ShellPrograms.programOf({ command }).name });

    if (CommandView.isDataOnly(opts)) {
      return name;
    }

    const body =
      command.heredoc !== undefined && HEREDOC_READERS.has(name) ? `\n${command.heredoc}` : '';

    // An assignment before a program is given to it, and some programs run what it holds.
    const given = command.words.length === 0 ? [] : CommandView.assignedOf({ command });
    const words = [...command.words, ...given, ...LineReader.ranOf({ command })];

    return `${words.join(' ')}${body}`;
  }

  /**
   * Whether the arguments of a command are data: only on a line that keeps them (`LineReader.read`), where every
   * command is a reading one in a form that neither runs nor writes. `withMessages` adds `git`, `gh` and a plain
   * `vulcan flow` or `vulcan event` call (their arguments are messages to the write guards).
   */
  static isDataOnly(opts: {
    command: ISimpleCommand;
    withMessages: boolean;
    /** What the whole line allows; without it nothing is data. */
    line?: ILineReading;
  }): boolean {
    if (opts.withMessages && CommandView.isPlainNote(opts)) {
      return true;
    }

    const name = ShellPrograms.programOf({ command: opts.command }).name;

    return opts.line?.keepsData === true && (opts.withMessages || !MESSAGE_PROGRAMS.has(name));
  }

  /**
   * What a command line runs, one text per simple command, for a guard that matches text: the words of each
   * command with the quotes resolved, nothing but the name for a command whose arguments are data
   * (`rg -n "kubectl apply" docs/`), and the body of a heredoc appended only where its reader runs it
   * (`psql <<EOF`). The body of `cat > f <<EOF` is data and is not here. A line that pipes into a program
   * that runs its input (`echo "kubectl apply -f x" | sh`) stands as one text, because what it prints is code.
   */
  static commandTextsOf(opts: { command: string; withMessages: boolean }): string[] {
    return CommandView.viewOf(opts).texts;
  }

  /** `commandTextsOf`, with the commands behind the texts and whether all of the line was read. */
  static viewOf(opts: { command: string; withMessages: boolean }): ICommandView {
    const { text } = ShellParser.splitHeredocs({ command: opts.command });
    const parsed = ShellParser.parseChecked({ command: opts.command });
    const read = {
      line: opts.command,
      commands: parsed.commands,
      isRead: !parsed.isOverBudget && !parsed.isUncertain,
    };
    const line = LineReader.read(read);
    const commands = parsed.commands.filter((command) => {
      return !CommandView.isDataOnly({ command, withMessages: opts.withMessages, line });
    });
    // Read from the commands, not the text, so a `| sh` in a comment or in quotes feeds nothing.
    const isWholeLine = parsed.commands.some((command) => {
      return (
        command.input?.pipedFrom !== undefined &&
        PIPE_RUNNERS.has(
          ShellPrograms.basenameOf({ word: ShellPrograms.programOf({ command }).name }),
        )
      );
    });
    const texts = isWholeLine
      ? [text]
      : parsed.commands.map((command) => {
          return CommandView.textOf({ command, withMessages: opts.withMessages, line });
        });
    const sources = isWholeLine ? [undefined] : parsed.commands;

    return {
      texts,
      sources,
      commands,
      parsed: parsed.commands,
      unrun: CommandView.unrunOf(read),
      isOverBudget: parsed.isOverBudget,
      isUncertain: parsed.isUncertain,
      hasUnknownProgram: parsed.hasUnknownProgram,
    };
  }
}
