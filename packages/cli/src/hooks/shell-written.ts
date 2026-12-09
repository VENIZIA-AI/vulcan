import { posix } from 'node:path';
import type { ISimpleCommand } from './common/index.ts';
import { ShellFeeds } from './shell-feeds.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The programs that copy one file onto another: what the target holds is what the source held. */
const COPIERS = new Set(['cp', 'mv', 'install', 'ln', 'rsync']);

/** The options of `curl` and `wget` that name the file they write, by short and long form. */
const OUTPUT_OPTIONS = new Set(['-o', '--output', '-O', '--output-document']);

/**
 * The files a line writes from something that is not a printer: a redirect of a program that prints what the line does not
 * show (`curl url > f`), `curl -o`, `wget -O` and the name a download takes from its URL, `tee` of such an output, `cp`,
 * `mv`, `mkfifo`. A shell or `source` that runs or reads one of them runs what the line does not show, so it asks.
 */
export class ShellWritten {
  /** The path as the guard compares it: no `./`, no doubled slash. */
  static pathOf(opts: { word: string }): string {
    return posix.normalize(opts.word);
  }

  /** Every file the commands write from a non-printer, normalised. */
  static filesOf(opts: { commands: ISimpleCommand[] }): Set<string> {
    const files = new Set<string>();

    // A second pass lets a `cat` of a file the first pass found carry it to the file it writes.
    for (let pass = 0; pass < 2; pass += 1) {
      for (const command of opts.commands) {
        for (const word of ShellWritten.targetsOf({ command, files })) {
          files.add(ShellWritten.pathOf({ word }));
        }
      }
    }

    return files;
  }

  private static isUnshown(opts: { command: ISimpleCommand; files: Set<string> }): boolean {
    const { command, files } = opts;
    const { args } = ShellPrograms.programOf({ command });

    return (
      ShellFeeds.printedTextsOf({ printer: command }).includes(ShellFeeds.UNREADABLE) ||
      args.some((word) => files.has(ShellWritten.pathOf({ word })))
    );
  }

  private static targetsOf(opts: { command: ISimpleCommand; files: Set<string> }): string[] {
    const { command, files } = opts;
    const { name, args } = ShellPrograms.programOf({ command });
    const program = ShellPrograms.basenameOf({ word: name });
    const targets: string[] = [];

    if (command.redirects.length > 0 && ShellWritten.isUnshown({ command, files })) {
      targets.push(...command.redirects);
    }

    if (program === 'tee' && ShellWritten.isUnshown({ command, files })) {
      targets.push(...args.filter((word) => !word.startsWith('-')));
    }

    if (COPIERS.has(program)) {
      targets.push(...args.filter((word) => !word.startsWith('-')).slice(-1));
    }

    if (program === 'mkfifo') {
      targets.push(...args.filter((word) => !word.startsWith('-')));
    }

    if (program === 'dd') {
      targets.push(...args.filter((word) => word.startsWith('of=')).map((word) => word.slice(3)));
    }

    if (program === 'curl' || program === 'wget') {
      targets.push(...ShellWritten.downloadsOf({ program, args }));
    }

    return targets;
  }

  /** The files a `curl` or `wget` writes: the one an option names, else the last part of each URL. */
  private static downloadsOf(opts: { program: string; args: string[] }): string[] {
    const { program, args } = opts;
    const found: string[] = [];
    let isNamed = false;

    for (const [index, word] of args.entries()) {
      const attached = /^(?:-[oO]|--output(?:-document)?=)(.+)$/.exec(word);

      if (attached?.[1] !== undefined) {
        found.push(attached[1]);
        isNamed = true;
      } else if (
        OUTPUT_OPTIONS.has(word) &&
        args[index + 1] !== undefined &&
        /^-[oO]$|^--output/.test(word)
      ) {
        if (word === '-O' && program === 'curl') {
          continue;
        }

        found.push(args[index + 1] ?? '');
        isNamed = true;
      }
    }

    if (isNamed && program === 'wget') {
      return found;
    }

    const urls = args.filter((word) => /^[a-z]+:\/\/|^[\w.-]+\.[a-z]{2,}\//i.test(word));
    const isRemoteName =
      program === 'wget' || args.includes('-O') || args.includes('--remote-name');

    return [
      ...found,
      ...(isRemoteName ? urls : []).map((url) => posix.basename(url.split(/[?#]/)[0] ?? '')),
    ];
  }
}
