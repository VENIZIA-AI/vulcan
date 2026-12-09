import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { ShellModes } from './common/index.ts';
import { CommandView } from './command-view.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The programs that bring a file or a tree from another machine. */
const DOWNLOADERS = new Set(['curl', 'wget', 'aria2c', 'sftp', 'ftp']);

/** The subcommands of `git` that bring commits and files from a remote. */
const GIT_FETCHES = new Set(['clone', 'fetch', 'pull']);

/** The interpreters that run the file they are given. */
const INTERPRETERS = new Set(['bun', 'node', 'python', 'python3', 'perl', 'ruby', 'deno', 'tclsh']);

/** The folders whose programs are the system's own: a path into one of them runs no file the line fetched. */
const SYSTEM_FOLDERS = new Set(['/bin', '/usr/bin', '/usr/local/bin', '/sbin', '/usr/sbin']);

/**
 * A line that fetches something from another machine and also runs something the project does not list. What it runs may
 * be what it fetched, under a name the line does not show (`curl -OJ url; bash run.sh`, `git clone url; ./r/install.sh`),
 * so it asks. No file name is followed: a download and a run in two tool calls are out of reach.
 */
export class FetchedRun {
  /** The one hit for a line that fetches and runs, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[] }): IWriteHit[] {
    const fetch = opts.commands.find((command) => FetchedRun.isFetch({ command }));

    if (fetch === undefined) {
      return [];
    }

    const run = opts.commands.find(
      (command) =>
        command !== fetch && FetchedRun.isRun({ command }) && !CommandView.isTrusted({ command }),
    );

    if (run === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message: `the line fetches (${FetchedRun.shown({ command: fetch })}) and runs a program or a script the project does not list (${FetchedRun.shown({ command: run })}): what runs may be what was fetched. Fetch in one command, read it, run it in the next`,
      },
    ];
  }

  private static shown(opts: { command: ISimpleCommand }): string {
    const text = opts.command.words.join(' ');

    return text.length > 60 ? `${text.slice(0, 57)}...` : text;
  }

  /** `rsync` and `scp` fetch when a source, not only the last word, names a host (`host:path`). */
  private static isDownload(opts: { program: string; args: string[] }): boolean {
    if (opts.program !== 'rsync' && opts.program !== 'scp') {
      return false;
    }

    return opts.args
      .filter((word) => !word.startsWith('-'))
      .slice(0, -1)
      .some((word) => /^[^/\s:=-][^/\s:]*:/.test(word));
  }

  private static isFetch(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);
    const program = ShellPrograms.basenameOf({ word: name });
    const first = args.find((word) => !word.startsWith('-')) ?? '';

    return (
      DOWNLOADERS.has(program) ||
      (program === 'git' && GIT_FETCHES.has(first)) ||
      (program === 'gh' && args.includes('download')) ||
      FetchedRun.isDownload({ program, args })
    );
  }

  /** Whether a command runs a file: a shell or `source` with a script or standard input, `./path`, `exec`, an interpreter with a file, `make -f`, `awk -f`, `sed -f`. */
  private static isRun(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);
    const program = ShellPrograms.basenameOf({ word: name });

    if (name === '') {
      return false;
    }

    if (ShellPrograms.SHELL_SET.has(program)) {
      return ShellPrograms.shellCallOf({ args }).mode !== ShellModes.COMMAND;
    }

    if (name.includes('/') && !SYSTEM_FOLDERS.has(name.slice(0, name.lastIndexOf('/')))) {
      return true;
    }

    return (
      program === 'source' ||
      program === '.' ||
      program === 'exec' ||
      (INTERPRETERS.has(program) && args.some((word) => !word.startsWith('-'))) ||
      (program === 'make' && args.some((word) => word === '-f' || word.startsWith('--file'))) ||
      ((program === 'awk' || program === 'sed') && args.some((word) => /^-[A-Za-z]*f/.test(word)))
    );
  }
}
