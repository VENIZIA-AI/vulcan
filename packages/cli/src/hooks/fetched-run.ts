import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { CommandForms } from './command-forms.ts';
import { LineReader } from './line-reading.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The programs that fetch from another machine and write what they fetch to a file when they are told to. */
const HTTP_CLIENTS = new Set(['curl', 'http', 'https', 'xh', 'xhs']);

/** The programs that fetch to a file whenever they run. */
const DOWNLOADERS = new Set(['aria2c', 'sftp', 'ftp']);

/** The options of an HTTP client that write a file, with a value. */
const FILE_OPTIONS = new Set([
  '-o',
  '-D',
  '-c',
  '--output',
  '--output-dir',
  '--dump-header',
  '--cookie-jar',
  '--trace',
  '--trace-ascii',
]);

/** The options of an HTTP client that write a file named by the fetched address. */
const NAMING_OPTIONS = new Set([
  '-O',
  '-J',
  '--remote-name',
  '--remote-name-all',
  '--remote-header-name',
  '--download',
]);

/** The programs a fetched stream may be piped into without being written to disk by them: a shell (read by the feed rules) or an interpreter. */
const CONSUMERS = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'bun',
  'node',
  'python',
  'python3',
  'perl',
  'ruby',
  'deno',
]);

/** Readers of structured text that LineReader does not list: they print and write nothing. */
const JSON_READERS = new Set(['jq', 'yq']);

/**
 * A line that fetches something to disk and also runs a command that is not a plain reader. What runs may be what was
 * fetched, whatever it is called, wherever it was put and however it is run, so the line asks: no file name, folder or run
 * list is followed. A fetch printed or piped into a reader or an interpreter writes nothing (the shell-fed forms are read
 * by the feed rules), and `git fetch` and `git pull` are the project's own policy. A download in one tool call and the run
 * in the next is out of reach.
 */
export class FetchedRun {
  /** The one hit for a line that fetches to disk and runs more than a reader, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[] }): IWriteHit[] {
    const { commands } = opts;
    const fetch = commands.find((command) => FetchedRun.writesToDisk({ command, commands }));

    if (fetch === undefined) {
      return [];
    }

    const other = commands.find(
      (command) =>
        ShellPrograms.programOf({ command }).name !== '' &&
        !FetchedRun.isFetch({ command }) &&
        !FetchedRun.isReader({ command }),
    );

    if (other === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message: `the line fetches to disk (${FetchedRun.shown({ command: fetch })}) and also runs a command that is not a plain reader (${FetchedRun.shown({ command: other })}): what runs may be what was fetched. Fetch in one command, read it, run it in the next`,
      },
    ];
  }

  private static isReader(opts: { command: ISimpleCommand }): boolean {
    const { name } = ShellPrograms.programOf(opts);

    const { args } = ShellPrograms.programOf(opts);
    const program = ShellPrograms.basenameOf({ word: name });

    return (
      LineReader.isPlain(opts) ||
      JSON_READERS.has(program) ||
      program === 'mkdir' ||
      program === 'cd' ||
      CommandForms.isLinePrint({ program, args })
    );
  }

  private static shown(opts: { command: ISimpleCommand }): string {
    const text = opts.command.words.join(' ');

    return text.length > 60 ? `${text.slice(0, 57)}...` : text;
  }

  /** A word that names a real file: not a device, not standard output. */
  private static isFile(opts: { word: string | undefined }): boolean {
    const { word } = opts;

    return word !== undefined && word !== '-' && word !== '' && !word.startsWith('/dev/');
  }

  /** Whether a command is a fetcher at all, whatever it does with the result. */
  private static isFetch(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);
    const program = ShellPrograms.basenameOf({ word: name });

    return (
      HTTP_CLIENTS.has(program) ||
      DOWNLOADERS.has(program) ||
      program === 'wget' ||
      program === 'ssh' ||
      program === 'scp' ||
      program === 'rsync' ||
      (program === 'git' && args.find((word) => !word.startsWith('-')) === 'clone') ||
      (program === 'gh' && FetchedRun.isGhFetch({ args }))
    );
  }

  private static isGhFetch(opts: { args: string[] }): boolean {
    const words = opts.args.filter((word) => !word.startsWith('-'));

    return (
      opts.args.includes('download') ||
      (words[0] === 'repo' && words[1] === 'clone') ||
      (words[0] === 'gist' && words[1] === 'clone')
    );
  }

  /** Whether a fetcher writes what it fetches to a file: by an option, a redirect, a pipe into a writer, or because it always does. */
  private static writesToDisk(opts: {
    command: ISimpleCommand;
    commands: ISimpleCommand[];
  }): boolean {
    const { command, commands } = opts;
    const { name, args } = ShellPrograms.programOf({ command });
    const program = ShellPrograms.basenameOf({ word: name });

    if (!FetchedRun.isFetch({ command })) {
      return false;
    }

    const isAlways =
      DOWNLOADERS.has(program) ||
      program === 'git' ||
      program === 'gh' ||
      ((program === 'scp' || program === 'rsync') && FetchedRun.isDownload({ args })) ||
      (program === 'wget' && !FetchedRun.isQuietWget({ args }));
    const isRedirected = command.redirects.some(
      (word) => FetchedRun.isFile({ word }) && !word.startsWith('&'),
    );
    const isPiped = commands.some(
      (next) =>
        next.input?.pipedFrom === command &&
        !FetchedRun.isReader({ command: next }) &&
        !CONSUMERS.has(
          ShellPrograms.basenameOf({ word: ShellPrograms.programOf({ command: next }).name }),
        ),
    );

    if (program === 'ssh' || program === 'scp' || program === 'rsync') {
      return isAlways || isRedirected || (program === 'ssh' && isPiped);
    }

    return (
      isAlways ||
      isRedirected ||
      isPiped ||
      (program !== 'wget' && FetchedRun.hasFileOption({ args }))
    );
  }

  /** `wget` that writes nothing: `--spider`, or its output sent to a device or to standard output. */
  private static isQuietWget(opts: { args: string[] }): boolean {
    const { args } = opts;

    if (args.includes('--spider')) {
      return true;
    }

    const at = args.findIndex((word) => word === '-O' || word === '--output-document');
    const attached = args
      .map((word) => /^(?:-O|--output-document=)(.+)$/.exec(word)?.[1])
      .find((value) => value !== undefined);
    const value = at === -1 ? attached : args[at + 1];

    return value !== undefined && !FetchedRun.isFile({ word: value });
  }

  /** `rsync` and `scp` fetch when a source, not only the last word, names a host (`host:path`). */
  private static isDownload(opts: { args: string[] }): boolean {
    return opts.args
      .filter((word) => !word.startsWith('-'))
      .slice(0, -1)
      .some((word) => /^[^/\s:=-][^/\s:]*:/.test(word));
  }

  private static hasFileOption(opts: { args: string[] }): boolean {
    return opts.args.some((word, index) => {
      if (NAMING_OPTIONS.has(word)) {
        return true;
      }

      if (FILE_OPTIONS.has(word)) {
        return FetchedRun.isFile({ word: opts.args[index + 1] });
      }

      const attached =
        /^(?:-[oDc]|--(?:output|output-dir|dump-header|cookie-jar|trace|trace-ascii)=)(.+)$/.exec(
          word,
        )?.[1];

      if (attached !== undefined) {
        return FetchedRun.isFile({ word: attached });
      }

      // Short options clustered (`-OJ`, `-sSO`, `-sSo file`): one names the fetched file, or the cluster ends on one that takes a file.
      if (/^-[A-Za-z]{2,}$/.test(word)) {
        return (
          /[OJ]/.test(word) ||
          (/[oDc]$/.test(word) && FetchedRun.isFile({ word: opts.args[index + 1] }))
        );
      }

      return false;
    });
  }
}
