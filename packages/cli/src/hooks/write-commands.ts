import type { TConstValue } from '../common/types.ts';
import type { ISimpleCommand, IWriteCheck, IWriteCommandRow, IWriteHit } from './common/index.ts';
import { SQLUnseen, WritePatterns } from './common/index.ts';
import { ParallelOptions } from './parallel-options.ts';
import { ShellPrograms } from './shell-programs.ts';
import { WriteCommandRows } from './write-command-rows.ts';

/** The options a program takes before its verb (`kubectl -n prod apply`), each with or without a value. */
const OPTIONS = String.raw`(?:\s+-\S+(?:\s+[^\s-]\S*)?)*`;

/** A program name starts a word: `ssh` is not `sh`, `deploy.sh` is not `sh`. */
const PROGRAM_START = String.raw`(?:^|[^\w.-])`;

/** Where a database client takes what it runs. */
class SQLClientModes {
  /** An option carries the SQL (`psql -c`, `mysql -e`). */
  static readonly INLINE = 'inline';
  /** The words after the database file are SQL, and dot-commands (`sqlite3`). */
  static readonly SQLITE = 'sqlite';
  /** `--eval`, `--file` or a `.js` file (`mongosh`). */
  static readonly MONGO = 'mongo';
}

type TSQLClientMode = TConstValue<typeof SQLClientModes>;

interface ISQLClient {
  mode: TSQLClientMode;
  /** The option that carries code on the line; the group is a value attached to it. */
  inline: RegExp;
}

/** A row ready to match: its pattern, and what makes a call of its programs change nothing. */
export interface ICommandCheck extends IWriteCheck {
  programs: ReadonlySet<string>;
  inert: RegExp | undefined;
  isWordName: boolean;
}

/** The rows of `WriteCommandRows`, compiled, and what a database client is given that the line does not show. */
export class WriteCommands {
  /**
   * Database clients and where they take what they run. `inline` is the option that carries SQL on the line,
   * its value attached or the next word; with none (and no heredoc) a client reads SQL from its input.
   * `sqlite3` takes SQL as the words after the database file; `mongosh` takes `--eval`, `--file` or a file.
   */
  static readonly SQL_CLIENTS: Readonly<Record<string, ISQLClient>> = {
    psql: {
      mode: SQLClientModes.INLINE,
      inline: /^(?:-[aAbeEHlnqsStwWxX0-9z]*c|--command(?:=|$))([\s\S]*)$/,
    },
    mysql: {
      mode: SQLClientModes.INLINE,
      inline: /^(?:-[BNnqrstvX]*e|--execute(?:=|$))([\s\S]*)$/,
    },
    mariadb: {
      mode: SQLClientModes.INLINE,
      inline: /^(?:-[BNnqrstvX]*e|--execute(?:=|$))([\s\S]*)$/,
    },
    sqlite3: { mode: SQLClientModes.SQLITE, inline: /^--?cmd(?:=|$)([\s\S]*)$/ },
    mongosh: { mode: SQLClientModes.MONGO, inline: /^--eval(?:=|$)([\s\S]*)$/ },
    mongo: { mode: SQLClientModes.MONGO, inline: /^--eval(?:=|$)([\s\S]*)$/ },
  };

  /** The options that make a database client only print something and read nothing. */
  static readonly SQL_CLIENT_INFO = new Set([
    '-l',
    '--list',
    '-V',
    '--version',
    '-version',
    '--help',
    '-help',
    '-?',
  ]);

  /** The `sqlite3` options that take the next word. */
  static readonly SQLITE_VALUES = new Set([
    '-cmd',
    '-init',
    '-separator',
    '-newline',
    '-nullvalue',
    '-vfs',
    '-mmap',
    '-pagecache',
    '-lookaside',
    '-heap',
    '-maxsize',
  ]);

  /** The `rg` options that name a program to run; the group is a value attached to them. */
  static readonly RG_RUNS = /^--(?:pre|hostname-bin)(?:=([\s\S]*))?$/;

  /** An assignment that gives `rg` a config file, which can name a program to run; empty or `/dev/null` gives none. */
  static readonly RG_CONFIG = /^RIPGREP_CONFIG_PATH\+?=(?!(?:\/dev\/null)?$)/;

  /** The programs that pass an assignment among their arguments on to a later program. */
  static readonly ASSIGNERS = new Set(['declare', 'export', 'local', 'readonly', 'typeset']);

  /** A word the shell hands on as written: no expansion, substitution, glob or brace. */
  static readonly LITERAL_WORD = /^[A-Za-z0-9_@%+=:,./~-]*$/;

  /** The programs that give the command after their options its words: from their input, or from a list of their own. */
  static readonly FEEDERS: ReadonlySet<string> = new Set(['parallel', 'xargs']);

  /** A replacement string of GNU `parallel` (`{}`, `{.}`, `{//}`, `{4}`, `{#}`), or the start of a `{= perl =}` one. */
  private static readonly PARALLEL_PLACEHOLDER = /\{=|\{\d*(?:\/\/|\/\.|[./#%])?\}/g;

  /** Where the command template of GNU `parallel` ends: `:::`, `::::` and their `+` forms list the words to give it. */
  static readonly PARALLEL_SOURCES = /^:{3,4}\+?$/;

  /** An `xargs` option that sets a placeholder: the first group is `-I` or `-J`, the second a name attached to it. */
  static readonly XARGS_REPLACE = /^(?:-[0oprtx]*(?:([IJ])|i)|--r[eplac]*(?:=|$))(.*)$/;

  /** The BSD `xargs -J`, alone or ending a group of switches; the group is a name attached to it. */
  static readonly XARGS_BSD_REPLACE = /^-[0oprtx]*J(.*)$/;

  /** A client command that runs a SQL file: psql's `\i`, mysql's `source` and `\.`, sqlite3's `.read`. */
  static readonly SQL_FILE_COMMAND =
    /(?:^|;)\s*(?:\\(?:i|ir|include|include_relative|\.)\s|source\s|\.(?:read|import|restore)\s)/im;

  /** The rows, compiled. */
  static readonly CHECKS: readonly ICommandCheck[] = WriteCommandRows.ROWS.map((row) => {
    return WriteCommands.compile({ row });
  });

  /** A run of words, each a set of alternatives, with the program's options allowed between them. */
  private static wordsOf(opts: { verb: string }): string {
    return opts.verb
      .split(' ')
      .map((word) => {
        return `(?:${word})`;
      })
      .join(`${OPTIONS}\\s+`);
  }

  private static compile(opts: { row: IWriteCommandRow }): ICommandCheck {
    const { row } = opts;
    const names = row.programs.map((name) => {
      return name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    });
    // A program name is exact (`HTTP` in TypeScript is no `http`): `ignoreCase` covers the words after it.
    const head = names.length === 0 ? '' : `${PROGRAM_START}(?-i:${names.join('|')})`;
    const verbs = (row.verbs ?? [])
      .map((verb) => {
        return WriteCommands.wordsOf({ verb });
      })
      .join('|');
    const reads = (row.reads ?? [])
      .map((verb) => {
        return WriteCommands.wordsOf({ verb });
      })
      .join('|');
    const notRead = reads === '' ? '' : `(?!(?:${reads})${WritePatterns.VERB_END})`;
    const body = WriteCommands.bodyOf({ row, verbs, notRead });

    return {
      rule: row.rule,
      what: row.what,
      pattern: new RegExp(`${head}${body}`, row.ignoreCase === true ? 'i' : ''),
      programs: new Set(
        row.programs.map((name) => {
          return ShellPrograms.basenameOf({ word: name });
        }),
      ),
      inert: row.inert === undefined ? undefined : new RegExp(row.inert),
      isWordName: row.isWordName === true,
    };
  }

  /** What follows the program: its own pattern, its verbs (first, or anywhere), or nothing (any call writes). */
  private static bodyOf(opts: { row: IWriteCommandRow; verbs: string; notRead: string }): string {
    const { row, verbs, notRead } = opts;

    // The name ends where the pattern starts: `ansible` is not `ansible-playbook`.
    if (row.pattern !== undefined) {
      return row.programs.length === 0
        ? row.pattern
        : `${WritePatterns.VERB_END}(?:${row.pattern})`;
    }

    if (verbs === '') {
      return WritePatterns.VERB_END;
    }

    if (row.isAnywhere === true) {
      return `${WritePatterns.VERB_END}${WritePatterns.REST}\\s${notRead}(?:${verbs})${WritePatterns.VERB_END}`;
    }

    return `${OPTIONS}\\s+${notRead}(?:${verbs})${WritePatterns.VERB_END}`;
  }

  /**
   * Whether a check applies to a call of `program` with `args`: not when the program is one of the check's
   * own and a word makes the call change nothing (`kubectl apply --dry-run=client`). A word right after an
   * option is no inert word: it may be the option's value (`kubectl apply -f x --field-manager --dry-run=client`
   * applies), and no table of which options take a value is complete. An inert word whose option is named more
   * than once on the line is not read either: the last value wins.
   */
  static isLive(opts: { check: ICommandCheck; program: string; args: readonly string[] }): boolean {
    const { inert } = opts.check;

    if (inert === undefined || !opts.check.programs.has(opts.program)) {
      return true;
    }

    // The last value of an option wins: `--dry-run --dry-run=none` runs for real. An option named twice is not read.
    const nameOf = (word: string): string => {
      return word.split('=')[0] ?? word;
    };

    return !opts.args.some((word, index) => {
      const previous = opts.args[index - 1] ?? '';

      return (
        inert.test(word) &&
        !(previous.startsWith('-') && !previous.includes('=')) &&
        !opts.args.some((other, at) => {
          return at !== index && nameOf(other) === nameOf(word);
        })
      );
    });
  }

  /**
   * What a database client runs that the line does not show: SQL from its input (a pipe, a `<` file, the
   * terminal), a file it is told to run, or SQL built when the command runs (`psql -c "$SQL"`).
   */
  static inspectClient(opts: { command: ISimpleCommand }): IWriteHit[] {
    const { name, args } = ShellPrograms.programOf({ command: opts.command });
    const program = ShellPrograms.basenameOf({ word: name });
    const client = Object.hasOwn(WriteCommands.SQL_CLIENTS, program)
      ? WriteCommands.SQL_CLIENTS[program]
      : undefined;

    if (
      client === undefined ||
      args.some((word) => {
        return WriteCommands.SQL_CLIENT_INFO.has(word);
      })
    ) {
      return [];
    }

    const values = WriteCommands.valuesOf({ args, option: client.inline });
    const hasHeredoc = opts.command.heredoc !== undefined;

    switch (client.mode) {
      case SQLClientModes.SQLITE: {
        return WriteCommands.sqliteHitsOf({
          args,
          values,
          hasHeredoc,
        });
      }
      case SQLClientModes.MONGO: {
        const hasFile = args.some((word, index) => {
          return (
            /^(?:--file(?:=|$)|-f$)/.test(word) ||
            (/\.(?:js|mongodb)$/.test(word) && !WriteCommands.isValueAt({ args, index, client }))
          );
        });

        if (hasFile) {
          return [WriteCommands.hitOf({ message: SQLUnseen.FILE })];
        }

        return values.length === 0 && !hasHeredoc
          ? [WriteCommands.hitOf({ message: SQLUnseen.INPUT })]
          : [];
      }
      default: {
        if (values.length === 0) {
          return hasHeredoc ? [] : [WriteCommands.hitOf({ message: SQLUnseen.INPUT })];
        }

        return WriteCommands.valueHitsOf({ values });
      }
    }
  }

  /** `sqlite3 [options] FILE [SQL...]`: no SQL reads the input; `-init` and `.read` run a file. */
  private static sqliteHitsOf(opts: {
    args: readonly string[];
    values: string[];
    hasHeredoc: boolean;
  }): IWriteHit[] {
    const { args } = opts;
    const positional: string[] = [];
    let hasInit = false;

    for (let index = 0; index < args.length; index += 1) {
      const word = args[index] ?? '';
      const option = word.startsWith('--') ? word.slice(1) : word;

      if (!word.startsWith('-')) {
        positional.push(word);
        continue;
      }

      hasInit ||= option === '-init';
      index += WriteCommands.SQLITE_VALUES.has(option) ? 1 : 0;
    }

    if (hasInit) {
      return [WriteCommands.hitOf({ message: SQLUnseen.FILE })];
    }

    const sql = [...positional.slice(1), ...opts.values];

    if (sql.length === 0) {
      return opts.hasHeredoc ? [] : [WriteCommands.hitOf({ message: SQLUnseen.INPUT })];
    }

    return WriteCommands.valueHitsOf({ values: sql });
  }

  /** SQL on the line that runs a file, or that the shell builds when the command runs. */
  private static valueHitsOf(opts: { values: readonly string[] }): IWriteHit[] {
    const hits: IWriteHit[] = [];

    if (
      opts.values.some((value) => {
        return /[$`]/.test(value);
      })
    ) {
      hits.push(WriteCommands.hitOf({ message: SQLUnseen.BUILT }));
    }

    if (
      opts.values.some((value) => {
        return WriteCommands.SQL_FILE_COMMAND.test(value);
      })
    ) {
      hits.push(WriteCommands.hitOf({ message: SQLUnseen.FILE }));
    }

    return hits;
  }

  /** The values of `option` among `args`: attached to it, or the next word. */
  private static valuesOf(opts: { args: readonly string[]; option: RegExp }): string[] {
    const values: string[] = [];

    opts.args.forEach((word, index) => {
      const match = opts.option.exec(word);

      if (match === null) {
        return;
      }

      const attached = match[1] ?? '';
      const next = opts.args[index + 1];

      if (attached !== '') {
        values.push(attached);

        return;
      }

      if (next !== undefined) {
        values.push(next);
      }
    });

    return values;
  }

  /** Whether the word at `index` is the value of the client's inline option. */
  private static isValueAt(opts: {
    args: readonly string[];
    index: number;
    client: ISQLClient;
  }): boolean {
    const previous = opts.args[opts.index - 1];

    return previous !== undefined && opts.client.inline.exec(previous)?.[1] === '';
  }

  /**
   * A program of the table that is given its words from elsewhere, which no pattern can read: from the input of `xargs`,
   * or as the program `rg` runs on each file (`--pre`) or for its links (`--hostname-bin`).
   */
  static inspectFed(opts: { command: ISimpleCommand }): IWriteHit[] {
    const placeholders = WriteCommands.placeholdersOf({ command: opts.command });

    return [
      ...ParallelOptions.hitsOf(opts),
      ...WriteCommands.readingsOf({ command: opts.command }).flatMap((command) => {
        return WriteCommands.fedOf({ command, placeholders });
      }),
    ];
  }

  private static fedOf(opts: {
    command: ISimpleCommand;
    placeholders: readonly string[];
  }): IWriteHit[] {
    const { command, placeholders } = opts;
    const { name, index, args } = ShellPrograms.programOf({ command });
    const program = ShellPrograms.basenameOf({ word: name });
    const feeder = WriteCommands.feederOf({ command, index });
    const byFeeder = feeder === '' ? [] : [program];
    // A placeholder where the program stands: the fed words name the program (`parallel {} apply ::: kubectl`).
    const at = WriteCommands.feederAt({ words: command.words, index });
    // GNU `xargs` runs the word after its options as written, and replaces in every later word: a wrapper's program or a script.
    const isRunWord =
      feeder === 'xargs' &&
      at !== -1 &&
      !command.words.slice(at + 1, index).some((word) => {
        return ShellPrograms.WRAPPER_NAMES.includes(ShellPrograms.basenameOf({ word }));
      });
    const byName =
      feeder !== '' &&
      !/\s/.test(name) &&
      placeholders.some((placeholder) => {
        return isRunWord && placeholder.length < 2
          ? name === placeholder
          : name.includes(placeholder);
      })
        ? [
            WriteCommands.hitOf({
              message: `\`${feeder}\` gives the command its name, which the line does not show`,
            }),
          ]
        : [];
    const byRg =
      program === 'rg' ? WriteCommands.valuesOf({ args, option: WriteCommands.RG_RUNS }) : [];

    return [
      ...byName,
      ...byFeeder.flatMap((fed) => {
        return WriteCommands.fedHitsOf({ program: fed, by: feeder });
      }),
      ...byRg.flatMap((fed) => {
        return WriteCommands.fedHitsOf({
          program: ShellPrograms.basenameOf({ word: fed }),
          by: 'rg',
        });
      }),
      ...WriteCommands.unseenRgHitsOf({ command, program, index, args, placeholders }),
    ];
  }

  /** `rg` told to run what the line does not show: a `--pre` with no program or a placeholder, or a config file. */
  private static unseenRgHitsOf(opts: {
    command: ISimpleCommand;
    program: string;
    index: number;
    args: readonly string[];
    placeholders: readonly string[];
  }): IWriteHit[] {
    const { command, program, index: at, args, placeholders } = opts;
    const isUnnamed =
      program === 'rg' &&
      args.some((word, index) => {
        const match = WriteCommands.RG_RUNS.exec(word);
        const value = match?.[1] ?? args[index + 1];

        return match !== null && !WriteCommands.isNamedProgram({ value, placeholders });
      });
    // Before the program stand its assignments and wrappers (`env`); after it, what a builtin passes on.
    const passed = WriteCommands.ASSIGNERS.has(program) ? args : [];
    const given = [...command.assignments, ...command.words.slice(0, at), ...passed];
    const hasConfig = given.some((word) => {
      return WriteCommands.RG_CONFIG.test(word);
    });

    return isUnnamed || hasConfig
      ? [WriteCommands.hitOf({ message: '`rg` can run a program that the line does not show' })]
      : [];
  }

  /**
   * Whether the value of a program option names its program on the line: one literal word (an empty one names none and
   * runs nothing) that holds no placeholder of `xargs`.
   */
  private static isNamedProgram(opts: {
    value: string | undefined;
    placeholders: readonly string[];
  }): boolean {
    const { value, placeholders } = opts;

    return (
      value !== undefined &&
      WriteCommands.LITERAL_WORD.test(value) &&
      !placeholders.some((placeholder) => {
        return value.includes(placeholder);
      })
    );
  }

  /**
   * The program that feeds a command its words: `xargs` or `parallel` before it on the line, or a `parallel` whose quoted
   * template (`parallel 'kubectl {}'`) is the script this command is part of. Empty when nothing does.
   */
  static feederOf(opts: { command: ISimpleCommand; index: number }): string {
    const { words, carrier } = opts.command;
    const at = WriteCommands.feederAt({ words, index: opts.index });

    if (at !== -1) {
      return ShellPrograms.basenameOf({ word: words[at] ?? '' });
    }

    if (carrier === undefined) {
      return '';
    }

    const template = ShellPrograms.programOf({ command: carrier });
    const feeders = carrier.words
      .slice(0, template.index)
      .map((word) => {
        return ShellPrograms.basenameOf({ word });
      })
      .filter((word) => {
        return WriteCommands.FEEDERS.has(word);
      });
    // A quoted template of `parallel`, or any script a command that `xargs` or `parallel` run carries: its words are fed.
    const isTemplate = /\s/.test(template.name) && feeders.includes('parallel');
    const wrapper = feeders[0] ?? '';

    if (isTemplate) {
      return 'parallel';
    }

    return wrapper !== '' ? wrapper : WriteCommands.feederOf({ command: carrier, index: -1 });
  }

  /** Where `xargs` or GNU `parallel` stands as a wrapper or the program, by its name or a path to it; -1 when neither does. */
  static feederAt(opts: { words: readonly string[]; index: number }): number {
    return opts.words.slice(0, opts.index + 1).findIndex((word) => {
      return WriteCommands.FEEDERS.has(ShellPrograms.basenameOf({ word }));
    });
  }

  /**
   * The command as written. With the BSD `xargs -J NAME` (also grouped, `-oJ`, or its name attached), also without
   * those words: another `xargs` takes no value there, so both readings are checked.
   */
  private static readingsOf(opts: { command: ISimpleCommand }): ISimpleCommand[] {
    const { command } = opts;
    const { index } = ShellPrograms.programOf({ command });
    const start = WriteCommands.feederAt({ words: command.words, index });

    if (ShellPrograms.basenameOf({ word: command.words[start] ?? '' }) !== 'xargs') {
      return [command];
    }

    const at = command.words.findIndex((word, position) => {
      return position > start && WriteCommands.XARGS_BSD_REPLACE.test(word);
    });
    const attached = WriteCommands.XARGS_BSD_REPLACE.exec(command.words[at] ?? '')?.[1];

    return at === -1
      ? [command]
      : [command, { ...command, words: command.words.toSpliced(at, attached === '' ? 2 : 1) }];
  }

  /**
   * The names `xargs` replaces with its input: the one given to `-I`, `-J` or `--replace`, attached or (for `-I` and
   * `-J`) as the next word; `-i` and `--replace` alone mean `{}`. A command line carried by a word of a command `xargs` runs
   * (`sh -c`) is replaced in too, so the names of what carries the command count.
   */
  static placeholdersOf(opts: { command: ISimpleCommand }): string[] {
    const { words, carrier } = opts.command;
    const carried = carrier === undefined ? [] : WriteCommands.placeholdersOf({ command: carrier });
    const start = words.findIndex((word) => {
      return WriteCommands.FEEDERS.has(ShellPrograms.basenameOf({ word }));
    });

    if (start === -1) {
      return carried;
    }

    const standing =
      ShellPrograms.basenameOf({ word: words[start] ?? '' }) === 'parallel'
        ? words.flatMap((word) => {
            return word.match(WriteCommands.PARALLEL_PLACEHOLDER) ?? [];
          })
        : [];

    const own = words.slice(start + 1).flatMap((word, index, rest) => {
      const match = WriteCommands.XARGS_REPLACE.exec(word);

      if (match === null) {
        return [];
      }

      const name = match[2] || (match[1] === undefined ? '{}' : (rest[index + 1] ?? ''));

      return name === '' ? [] : [name];
    });

    return [...carried, ...standing, ...own];
  }

  private static fedHitsOf(opts: { program: string; by: string }): IWriteHit[] {
    const { program, by } = opts;
    const check = WriteCommands.CHECKS.find((row) => {
      return row.programs.has(program);
    });
    const message = `\`${by}\` gives ${program} its command, which the line does not show`;

    if (check !== undefined) {
      return [{ rule: check.rule, message: `${check.what}: ${message}` }];
    }

    // A database client is no row of the table: it is judged by what it is given.
    return Object.hasOwn(WriteCommands.SQL_CLIENTS, program)
      ? [WriteCommands.hitOf({ message })]
      : [];
  }

  private static hitOf(opts: { message: string }): IWriteHit {
    return { rule: 'V-W01-001', message: opts.message };
  }
}
