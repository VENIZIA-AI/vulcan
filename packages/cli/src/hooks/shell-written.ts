import { posix } from 'node:path';
import type { ISimpleCommand } from './common/index.ts';
import { ShellFeeds } from './shell-feeds.ts';
import { ShellPrograms } from './shell-programs.ts';

/**
 * The commands of a line that name a file, by its last path part. A shell that runs a file the line names in a command that
 * is not a printer may run what that command wrote, whichever program it is (`curl -o`, `tar x`, `sed -i`, `git show >`), so
 * it asks. The last part alone is compared: it also covers a `cd` between the write and the run.
 */
export class ShellWritten {
  /** The names a word may give a file: its last part, a value after `=` (`of=f`), an option's attached value (`-ofile`), a URL's file. */
  static namesOf(opts: { word: string }): string[] {
    const { word } = opts;
    // A plain word names one file; a word of code (`python -c 'open("f", "w")'`) names the files it holds as pieces of its own.
    const parts = /^[\w./@+-]+$/.test(word)
      ? [word, word.replace(/^-[A-Za-z]/, '')]
      : [
          word,
          word.slice(word.indexOf('=') + 1),
          word.replace(/^-(?:-[\w-]+=|[A-Za-z])/, ''),
          ...word.split(/[\s"'(),;=<>|&]+/),
        ];

    return parts
      .map((part) => posix.basename(part.split(/[?#]/)[0] ?? ''))
      .filter((name) => name !== '' && name !== '.' && name !== '..');
  }

  /** Records, for every name a word of a command that is not a printer gives, that command. */
  static record(opts: {
    commands: ISimpleCommand[];
    into: Map<string, Set<ISimpleCommand>>;
  }): void {
    const reads = new Map<ISimpleCommand, { names: string[]; operands: string[] }>();

    for (const command of opts.commands) {
      const names = [...command.words, ...command.redirects].flatMap((word) =>
        ShellWritten.namesOf({ word }),
      );
      const isPrinter = !ShellFeeds.printedTextsOf({ printer: command }).includes(
        ShellFeeds.UNREADABLE,
      );

      if (!isPrinter) {
        ShellWritten.add({ command, names, into: opts.into });
      } else if (ShellPrograms.basenameOf({ word: command.words[0] ?? '' }) === 'cat') {
        const operands = command.words.flatMap((word) => ShellWritten.namesOf({ word }));

        reads.set(command, { names, operands });
      }
    }

    // A `cat f > g` prints what `f` holds: when another command names `f`, it names `g` too.
    for (const [command, { names, operands }] of reads) {
      const isFed = operands.some((name) =>
        [...(opts.into.get(name) ?? [])].some((other) => other !== command),
      );

      if (isFed) {
        ShellWritten.add({ command, names, into: opts.into });
      }
    }
  }

  private static add(opts: {
    command: ISimpleCommand;
    names: string[];
    into: Map<string, Set<ISimpleCommand>>;
  }): void {
    for (const name of opts.names) {
      const named = opts.into.get(name) ?? new Set<ISimpleCommand>();

      named.add(opts.command);
      opts.into.set(name, named);
    }
  }
}
