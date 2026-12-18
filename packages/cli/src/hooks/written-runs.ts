import { posix } from 'node:path';
import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { ScriptVariables } from './script-variables.ts';
import { ShellFeeds } from './shell-feeds.ts';
import { ShellPrograms } from './shell-programs.ts';
import { ShellParser } from './shell.ts';

/** The programs that make a file of the files they are given, with no redirect. */
const COPIERS = new Set(['cp', 'dd', 'install', 'ln', 'mv', 'rsync', 'scp', 'tee']);

/** The names of the shells a script's first line may give. */
const SHEBANG_SHELL = /^(?:ba|da|k|z)?sh$/;

/** The options of a shell that take the next word, which is then not its script. */
const SHELL_VALUE_OPTIONS = /^(?:[-+][a-zA-Z]*[oO]|--init-file|--rcfile)$/;

/** The options of `env` that take the next word. */
const ENV_VALUE_OPTIONS = /^(?:-[a-zA-Z]*[uC]|--chdir|--unset)$/;

/** The programs that take code in their own language from a file they are given. */
const INTERPRETERS = /^(?:bun|deno|node|python[\d.]*)$/;

/** A word as the path it names. */
type TPathOf = (word: string, command: ISimpleCommand) => string;

/** What a line wrote: the files a printer filled, and the files made from those, whose text is not followed. */
interface IWritten {
  printed: ReadonlyMap<string, string[]>;
  derived: ReadonlySet<string>;
  hasMoved: boolean;
  pathOf: TPathOf;
}

/**
 * A line that runs what it wrote by a way whose text is not read: through a copy or a filter (`cat a > b; bash b`), from
 * another folder after a `cd`, by `bun` as a shell script, by another interpreter's first line, by `fish`, or through zsh's
 * `=( )`. A file written and run by its own name stays with the rules that read its text.
 */
export class WrittenRuns {
  static hitsOf(opts: { commands: ISimpleCommand[]; text: string }): IWriteHit[] {
    const { commands, text } = opts;

    // A leading `$PWD/` and a variable the line sets once to a literal are put in.
    const pathOf: TPathOf = (word, command) => {
      return (
        posix
          .normalize(
            word
              .replace(/^\$(?:PWD|\{PWD\})\//, '')
              .replace(/\$(?:(\w+)|\{(\w+)\})/g, (whole, bare, braced) => {
                const name = String(bare ?? braced);

                return (
                  ScriptVariables.plainValueOf({ commands, name, use: command, text }) ?? whole
                );
              }),
          )
          // A folder is the same one with a `/` after it.
          .replace(/(?<=.)\/$/, '')
      );
    };

    const printed = new Map(
      [...ShellFeeds.writtenByPrinters({ commands, parse: ShellParser.commandsOf })].map(
        ([path, texts]) => {
          const writer = commands.find((command) => {
            return command.redirects.includes(path);
          });

          return [writer === undefined ? path : pathOf(path, writer), texts];
        },
      ),
    );
    const written: IWritten = {
      printed,
      derived: WrittenRuns.derivedOf({ commands, printed, pathOf }),
      hasMoved: commands.some((command) => {
        return ['cd', 'pushd'].includes(ShellPrograms.programOf({ command }).name);
      }),
      pathOf,
    };
    const run = commands.find((command) => {
      return WrittenRuns.isUnreadRun({ command, written });
    });

    if (run === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W00-001',
        message: `\`${run.words.join(' ').slice(0, 80)}\` runs a script the guard does not read: made on this line from another file, or for a shell it does not know. Write it in one command and run it in the next`,
      },
    ];
  }

  /** The files made from a written one, in the order of the line: by a copier, or by a redirect of what reads it. */
  private static derivedOf(opts: {
    commands: ISimpleCommand[];
    printed: ReadonlyMap<string, string[]>;
    pathOf: TPathOf;
  }): Set<string> {
    const { printed, pathOf } = opts;
    const derived = new Set<string>();

    for (const command of opts.commands) {
      const { name } = ShellPrograms.programOf({ command });
      const program = ShellPrograms.basenameOf({ word: name });
      const read = WrittenRuns.readBy({ command, pathOf });
      const known = [...printed.keys(), ...derived];
      const sources = read.filter((path) => {
        return known.includes(path);
      });
      // A copy or a move of a folder takes the written files under it.
      const folders = COPIERS.has(program)
        ? read.filter((path) => {
            return known.some((file) => {
              return file.startsWith(`${path}/`);
            });
          })
        : [];
      // `dd of=` takes what is piped to it, whatever printed it.
      const isFilled = program === 'dd' && command.input?.pipedFrom !== undefined;

      if (sources.length === 0 && folders.length === 0 && !isFilled) {
        continue;
      }

      const operands = COPIERS.has(program)
        ? command.words
            .slice(1)
            .filter((word) => {
              return !word.startsWith('-') && !word.startsWith('if=');
            })
            .map((word) => {
              return word.replace(/^of=/, '');
            })
        : [];

      const folderRests = folders.flatMap((folder) => {
        return known
          .filter((entry) => {
            return entry.startsWith(`${folder}/`);
          })
          .map((file) => {
            return { folder, rest: file.slice(folder.length + 1) };
          });
      });

      for (const word of [...operands, ...command.redirects]) {
        const target = pathOf(word, command);

        if (
          word.startsWith('&') ||
          target.startsWith('/dev/') ||
          sources.includes(target) ||
          folders.includes(target)
        ) {
          continue;
        }

        // The target may be a folder.
        if (sources.length > 0 || isFilled) {
          derived.add(target);
        }

        for (const source of sources) {
          derived.add(posix.join(target, posix.basename(source)));
        }

        for (const { folder, rest } of folderRests) {
          derived.add(posix.join(target, rest));
          derived.add(posix.join(target, posix.basename(folder), rest));
        }
      }
    }

    return derived;
  }

  /** The paths a command reads, with those of every command piped into it. */
  private static readBy(opts: { command: ISimpleCommand; pathOf: TPathOf }): string[] {
    const read: string[] = [];

    for (
      let entry: ISimpleCommand | undefined = opts.command;
      entry !== undefined;
      entry = entry.input?.pipedFrom
    ) {
      const runWords = [...entry.words.slice(1), ...(entry.input?.files ?? [])];

      for (const word of runWords) {
        read.push(opts.pathOf(word.replace(/^if=/, ''), entry));
      }
    }

    return read;
  }

  /** Whether a script's first line names an interpreter that is no shell, through `env` or not. */
  private static isOtherShebang(text: string): boolean {
    const line = /^#!\s*([^\n]*)/.exec(text)?.[1];

    if (line === undefined) {
      return false;
    }

    const [first = '', ...rest] = line.trim().split(/\s+/);
    const interpreter =
      posix.basename(first) === 'env'
        ? (rest.find((word, index) => {
            return (
              !word.startsWith('-') &&
              !word.includes('=') &&
              !ENV_VALUE_OPTIONS.test(rest[index - 1] ?? '')
            );
          }) ?? '')
        : first;

    return !SHEBANG_SHELL.test(posix.basename(interpreter));
  }

  private static isUnreadRun(opts: { command: ISimpleCommand; written: IWritten }): boolean {
    const { command, written } = opts;
    const { name, args } = ShellPrograms.programOf({ command });
    const program = ShellPrograms.basenameOf({ word: name });
    const operands = args.filter((word) => {
      return !word.startsWith('-');
    });
    const isShell = ShellPrograms.SHELL_SET.has(program) || program === 'source' || name === '.';

    // zsh reads `=(list)` as a file that holds what the list prints.
    if (isShell && operands.includes('=')) {
      return true;
    }

    if (program === 'fish') {
      return (
        args.includes('-c') ||
        command.input !== undefined ||
        operands.some((word) => {
          return WrittenRuns.isKnown({ path: written.pathOf(word, command), written });
        })
      );
    }

    // `<( )` and zsh's `=( )` give code the line does not show, wherever they stand: an option may take a value.
    if (
      INTERPRETERS.test(program) &&
      args.some((word) => {
        return word === '=' || word.startsWith('<(');
      })
    ) {
      return true;
    }

    // `bun` runs a `.sh` file, and one with no extension, itself.
    if (program === 'bun') {
      const path = written.pathOf(
        operands.find((operand) => {
          return operand !== 'run';
        }) ?? '',
        command,
      );
      const isScript = path.endsWith('.sh') || posix.extname(path) === '';

      return isScript && WrittenRuns.isKnown({ path, written });
    }

    // The word after `-c` is code, which is read as commands of its own, not a file.
    const isCode = args.some((word) => {
      return /^-[a-z]*c$/.test(word);
    });
    // A shell runs its first operand; the others are the script's own.
    const script = args.find((word, index) => {
      return !/^[-+]/.test(word) && !SHELL_VALUE_OPTIONS.test(args[index - 1] ?? '');
    });
    const run = isShell ? (isCode ? undefined : script) : name.includes('/') ? name : undefined;

    if (run === undefined) {
      return false;
    }

    const path = written.pathOf(run, command);
    const texts = written.printed.get(path) ?? [];

    return (
      (!isShell && texts.some(WrittenRuns.isOtherShebang)) ||
      written.derived.has(path) ||
      (written.hasMoved && WrittenRuns.isElsewhere({ path, written }))
    );
  }

  private static isKnown(opts: { path: string; written: IWritten }): boolean {
    return opts.written.printed.has(opts.path) || opts.written.derived.has(opts.path);
  }

  /**
   * A file the line wrote that, after a `cd`, this other path may name: `d/f` as `f`. A path from the parent, from `~`
   * (`~-` is the folder before) or from the root can name any file of that name.
   */
  private static isElsewhere(opts: { path: string; written: IWritten }): boolean {
    const { path, written } = opts;

    if (written.printed.has(path)) {
      return false;
    }

    return [...written.printed.keys(), ...written.derived].some((other) => {
      return (
        other.endsWith(`/${path}`) ||
        (/^(?:\.\.\/|~|\/)/.test(path) && posix.basename(other) === posix.basename(path))
      );
    });
  }
}
