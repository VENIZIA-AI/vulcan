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
  '--alt-svc',
  '--etag-save',
  '--hsts',
  '--libcurl',
  '--stderr',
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

/**
 * The programs that print or tidy up and run nothing: readers of structured text that LineReader does not list, and the
 * housekeeping around a download (a folder made, a mode set, a checksum taken, a file removed).
 */
const NON_RUNNING = new Set([
  'jq',
  'yq',
  '[',
  '[[',
  'break',
  'continue',
  'false',
  'test',
  'true',
  'cd',
  'chmod',
  // The header of a loop: what its list runs is a command of its own.
  'for',
  'md5sum',
  'mkdir',
  'rm',
  'sha1sum',
  'sha256sum',
  'sha512sum',
  'shasum',
]);

/**
 * The commands whose redirect takes the output of others: `exec` with no program, and what closes a group, a subshell,
 * a loop or a condition.
 */
const CLOSERS = new Set(['', 'done', 'exec', 'fi', '}']);

/** The shell words that may stand before the command of a condition or of a loop body. */
const KEYWORDS = new Set(['!', '{', 'do', 'elif', 'else', 'if', 'then', 'until', 'while']);

/** The `git` subcommands that run the hooks of the repository, so they are not readers after a download. */
const GIT_HOOKED = new Set([
  'am',
  'checkout',
  'commit',
  'merge',
  'pull',
  'push',
  'rebase',
  'switch',
]);

/** The global options of `git` whose value is the next word. */
const GIT_VALUED = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace']);

/** An option of an interpreter or a shell that takes its program from the command line, so its standard input is data. */
const INLINE_PROGRAM = /^(?:-[A-Za-z]*[cepE][A-Za-z]*|--eval|--print|--command)(?:=.*)?$/;

/** The options with which a fetcher is given a program of its own to run. */
const CARRIED: ReadonlyMap<string, RegExp> = new Map([
  [
    'git',
    /^(?:-u|--upload-pack(?:=.*)?)$|(?:command|helper|fsmonitor|hookspath|askpass|gitproxy|uploadpack)[^=]*=/i,
  ],
  ['rsync', /^(?:--rsh(?:=.*)?|-[A-Za-z]*e.*)$/],
  ['scp', /^-S|(?:Proxy|Local|KnownHosts)Command/i],
  ['sftp', /^-S|(?:Proxy|Local|KnownHosts)Command/i],
  ['ssh', /(?:Proxy|Local|KnownHosts)Command/i],
  ['wget', /^--use-askpass(?:=.*)?$/],
]);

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
    const fetch = commands.find((command) => {
      return FetchedRun.writesToDisk({ command, commands });
    });

    if (fetch === undefined) {
      return [];
    }

    // Another fetch is a download like the first, unless it carries a program of its own to run.
    const other = commands.find((command) => {
      return (
        command !== fetch &&
        ShellPrograms.programOf({ command }).name !== '' &&
        (!FetchedRun.isFetch({ command }) || FetchedRun.carriesProgram({ command })) &&
        !FetchedRun.isReader({ command })
      );
    });

    if (other === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W00-001',
        message: `the line fetches to disk (${FetchedRun.shown({ command: fetch })}) and also runs a command that is not a plain reader (${FetchedRun.shown({ command: other })}): what runs may be what was fetched. Fetch in one command, read it, run it in the next`,
      },
    ];
  }

  private static isReader(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);
    const program = ShellPrograms.basenameOf({ word: name });

    if (program === 'git' && GIT_HOOKED.has(FetchedRun.gitSubcommand({ args }))) {
      return false;
    }

    const { command } = opts;
    const first = command.words.findIndex((word) => {
      return !KEYWORDS.has(word);
    });

    return (
      LineReader.isPlain({ command: { ...command, words: command.words.slice(first) } }) ||
      NON_RUNNING.has(program) ||
      CommandForms.isLinePrint({ program, args })
    );
  }

  /** The subcommand of `git`, past its global options. */
  private static gitSubcommand(opts: { args: string[] }): string {
    const { args } = opts;

    for (let index = 0; index < args.length; index += 1) {
      const word = args[index] ?? '';

      if (GIT_VALUED.has(word)) {
        index += 1;
        continue;
      }

      if (!word.startsWith('-')) {
        return word;
      }
    }

    return '';
  }

  /** Whether a fetcher is told to run a program: a proxy command, a remote shell, an upload pack, a password helper. */
  private static carriesProgram(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);
    const option = CARRIED.get(ShellPrograms.basenameOf({ word: name }));

    return (
      option !== undefined &&
      args.some((word) => {
        return option.test(word);
      })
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
      (program === 'git' && FetchedRun.gitSubcommand({ args }) === 'clone') ||
      (program === 'gh' && FetchedRun.isGhFetch({ args }))
    );
  }

  private static isGhFetch(opts: { args: string[] }): boolean {
    const words = opts.args.filter((word) => {
      return !word.startsWith('-');
    });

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
    const isRedirected = command.redirects.some((word) => {
      return FetchedRun.isFile({ word }) && !word.startsWith('&');
    });
    const isPiped = FetchedRun.isPipedToWriter({ command, commands });

    // `ssh` runs on the other machine; what it prints is ordinary operations work, so it is not taken for a download.
    if (program === 'ssh') {
      return false;
    }

    if (program === 'scp' || program === 'rsync') {
      return isAlways || isRedirected;
    }

    return (
      isAlways ||
      isRedirected ||
      isPiped ||
      (program === 'curl' && FetchedRun.mayBeToldToWrite({ args, commands })) ||
      (program !== 'wget' && FetchedRun.hasFileOption({ args }))
    );
  }

  /** Whether anything down the pipe of a command may write what it reads: a redirect to a file, or a program that is no reader. */
  private static isPipedToWriter(opts: {
    command: ISimpleCommand;
    commands: ISimpleCommand[];
  }): boolean {
    const { command, commands } = opts;

    return commands.some((next) => {
      return (
        next.input?.pipedFrom === command &&
        (next.redirects.some((word) => {
          return FetchedRun.isFile({ word }) && !word.startsWith('&');
        }) ||
          (!FetchedRun.isReader({ command: next }) &&
            !FetchedRun.isFedProgram({ command: next })) ||
          FetchedRun.isPipedToWriter({ command: next, commands }))
      );
    });
  }

  /** Whether a shell or an interpreter takes its program from standard input: no script word and no inline program. */
  private static isFedProgram(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);

    return (
      CONSUMERS.has(ShellPrograms.basenameOf({ word: name })) &&
      args.every((word) => {
        return word.startsWith('-') && !INLINE_PROGRAM.test(word);
      })
    );
  }

  /**
   * Whether `curl` may write a file its own words do not name: it reads options from a file (`-K`, a `.curlrc` the line
   * writes, `CURL_HOME`), or its output may go to a descriptor the line opened with `exec`.
   */
  private static mayBeToldToWrite(opts: { args: string[]; commands: ISimpleCommand[] }): boolean {
    return (
      opts.args.some((word) => {
        return word === '-K' || /^--config(?:=|$)/.test(word) || word.includes('%output{');
      }) ||
      opts.commands.some((command) => {
        return (
          [...command.assignments, ...command.words].some((word) => {
            return /^(?:CURL_HOME|HOME|XDG_CONFIG_HOME)=/.test(word);
          }) ||
          command.redirects.some((word) => {
            return word.endsWith('.curlrc');
          }) ||
          (CLOSERS.has(command.words.join(' ')) &&
            command.redirects.some((word) => {
              return FetchedRun.isFile({ word });
            }))
        );
      })
    );
  }

  /** `wget` that writes nothing: `--spider`, or its output sent to a device or to standard output. */
  private static isQuietWget(opts: { args: string[] }): boolean {
    const { args } = opts;

    if (args.includes('--spider')) {
      return true;
    }

    // The last `-O` wins.
    let value: string | undefined;

    const indexedArgs = args.entries();

    for (const [index, word] of indexedArgs) {
      if (word === '-O' || word === '--output-document') {
        value = args[index + 1];
        continue;
      }

      value = /^(?:-O|--output-document=)(.+)$/.exec(word)?.[1] ?? value;
    }

    return value !== undefined && !FetchedRun.isFile({ word: value });
  }

  /** `rsync` and `scp` fetch when a source, not only the last word, names a host (`host:path`). */
  private static isDownload(opts: { args: string[] }): boolean {
    return opts.args
      .filter((word) => {
        return !word.startsWith('-');
      })
      .slice(0, -1)
      .some((word) => {
        return /^[^/\s:=-][^/\s:]*:/.test(word);
      });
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
        /^(?:-[oDc]|--(?:output|output-dir|dump-header|cookie-jar|trace|trace-ascii|alt-svc|etag-save|hsts|libcurl|stderr)=)(.+)$/.exec(
          word,
        )?.[1];

      if (attached !== undefined) {
        return FetchedRun.isFile({ word: attached });
      }

      // Short options clustered (`-OJ`, `-sSO`, `-sSLof`): one names the fetched file, or one takes a file: the rest of the
      // cluster, or the next word.
      if (!/^-[A-Za-z]{2,}$/.test(word)) {
        return false;
      }

      if (/[OJ]/.test(word)) {
        return true;
      }

      const at = word.search(/[oDc]/);

      if (at === -1) {
        return false;
      }

      return FetchedRun.isFile({ word: word.slice(at + 1) || opts.args[index + 1] });
    });
  }
}
