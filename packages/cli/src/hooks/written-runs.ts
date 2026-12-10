import { posix } from 'node:path';
import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { ShellFeeds } from './shell-feeds.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The programs that make a file of the files they are given, with no redirect. */
const COPIERS = new Set(['cp', 'dd', 'install', 'ln', 'mv', 'rsync', 'scp', 'tee']);

/** A first line that names an interpreter that is no shell. */
const OTHER_SHEBANG = /^#!(?![^\n]*\b(?:ba|da|k|z)?sh\b)/;

/** What a line wrote: the files a printer filled, and the files made from those, whose text is not followed. */
interface IWritten {
  printed: ReadonlyMap<string, string[]>;
  derived: ReadonlySet<string>;
  hasMoved: boolean;
}

/**
 * A line that runs what it wrote by a way whose text is not read: through a copy or a filter (`cat a > b; bash b`), from
 * another folder after a `cd`, by `bun` as a shell script, by another interpreter's first line, by `fish`, or through zsh's
 * `=( )`. A file written and run by its own name stays with the rules that read its text.
 */
export class WrittenRuns {
  static hitsOf(opts: { commands: ISimpleCommand[] }): IWriteHit[] {
    const { commands } = opts;
    const printed = ShellFeeds.writtenByPrinters({ commands });
    const written: IWritten = {
      printed,
      derived: WrittenRuns.derivedOf({ commands, printed }),
      hasMoved: commands.some((command) => ['cd', 'pushd'].includes(command.words[0] ?? '')),
    };
    const run = commands.find((command) => WrittenRuns.isUnreadRun({ command, written }));

    if (run === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message: `\`${run.words.join(' ').slice(0, 80)}\` runs a script the guard does not read: made on this line from another file, or for a shell it does not know. Write it in one command and run it in the next`,
      },
    ];
  }

  /** The files made from a written one, in the order of the line: by a copier, or by a redirect of what reads it. */
  private static derivedOf(opts: {
    commands: ISimpleCommand[];
    printed: ReadonlyMap<string, string[]>;
  }): Set<string> {
    const derived = new Set<string>();

    const isWritten = (word: string): boolean => {
      const path = posix.normalize(word.replace(/^if=/, ''));

      return opts.printed.has(path) || derived.has(path);
    };

    for (const command of opts.commands) {
      const { name } = ShellPrograms.programOf({ command });
      const program = ShellPrograms.basenameOf({ word: name });
      const from = command.input?.pipedFrom;
      const read = [command, ...(from === undefined ? [] : [from])].flatMap((entry) => [
        ...entry.words.slice(1),
        ...(entry.input?.files ?? []),
      ]);
      const sources = read.filter(isWritten);
      // `dd of=` takes what is piped to it, whatever printed it.
      const isFilled = program === 'dd' && from !== undefined;

      if (sources.length === 0 && !isFilled) {
        continue;
      }

      const operands = COPIERS.has(program)
        ? command.words
            .slice(1)
            .filter((word) => !word.startsWith('-') && !word.startsWith('if='))
            .map((word) => word.replace(/^of=/, ''))
        : [];

      for (const target of [...operands, ...command.redirects]) {
        if (target.startsWith('&') || target.startsWith('/dev/') || sources.includes(target)) {
          continue;
        }

        derived.add(posix.normalize(target));

        // The target may be a folder.
        for (const source of sources) {
          derived.add(posix.join(target, posix.basename(source)));
        }
      }
    }

    return derived;
  }

  private static isUnreadRun(opts: { command: ISimpleCommand; written: IWritten }): boolean {
    const { command, written } = opts;
    const { name, args } = ShellPrograms.programOf({ command });
    const program = ShellPrograms.basenameOf({ word: name });
    const operands = args.filter((word) => !word.startsWith('-'));
    const isShell = ShellPrograms.SHELL_SET.has(program) || program === 'source' || name === '.';

    // zsh reads `=(list)` as a file that holds what the list prints.
    if (isShell && operands.includes('=')) {
      return true;
    }

    if (program === 'fish') {
      return (
        args.includes('-c') ||
        command.input !== undefined ||
        operands.some((path) => WrittenRuns.isKnown({ path, written }))
      );
    }

    // `bun` runs a `.sh` file, and one with no extension, itself.
    if (program === 'bun') {
      const script = operands.find((word) => word !== 'run') ?? '';
      const isScript = script.endsWith('.sh') || posix.extname(script) === '';

      return isScript && WrittenRuns.isKnown({ path: script, written });
    }

    // The word after `-c` is code, which is read as commands of its own, not a file.
    const isCode = args.some((word) => /^-[a-z]*c$/.test(word));
    const run = isShell ? (isCode ? [] : operands) : name.includes('/') ? [name] : [];

    return run.some((path) => {
      const texts = written.printed.get(posix.normalize(path)) ?? [];
      const isOtherLanguage = !isShell && texts.some((text) => OTHER_SHEBANG.test(text));

      return (
        isOtherLanguage ||
        written.derived.has(posix.normalize(path)) ||
        (written.hasMoved && WrittenRuns.isElsewhere({ path, written }))
      );
    });
  }

  private static isKnown(opts: { path: string; written: IWritten }): boolean {
    const path = posix.normalize(opts.path);

    return opts.written.printed.has(path) || opts.written.derived.has(path);
  }

  /** A name the line wrote under another folder: after a `cd` it may be the same file. */
  private static isElsewhere(opts: { path: string; written: IWritten }): boolean {
    const path = posix.normalize(opts.path);

    if (opts.written.printed.has(path)) {
      return false;
    }

    return [...opts.written.printed.keys(), ...opts.written.derived].some(
      (other) => posix.basename(other) === posix.basename(path),
    );
  }
}
