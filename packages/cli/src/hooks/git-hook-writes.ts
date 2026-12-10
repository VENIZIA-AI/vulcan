import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { CommandForms } from './command-forms.ts';
import { ShellPrograms } from './shell-programs.ts';

/** A path in the folder git runs hooks from. */
const IN_HOOKS = /(?:^|[/=])\.git\/hooks(?:\/|$)/;

/** The programs that read the files they are given and write none of them. */
const READERS = new Set([
  '[',
  '[[',
  'bat',
  'cat',
  'cd',
  'cut',
  'diff',
  'echo',
  'egrep',
  'fgrep',
  'file',
  'grep',
  'head',
  'less',
  'ls',
  'printf',
  'rg',
  'stat',
  'tail',
  'test',
  'wc',
]);

/** The programs that make or change a file named relative to the folder they run in. */
const FILE_MAKERS = new Set(['chmod', 'cp', 'dd', 'install', 'ln', 'mv', 'rsync', 'tee', 'touch']);

/** The options with which `git config` only reads. */
const CONFIG_READS = new Set(['--get', '--get-all', '--get-regexp', '--list', '-l', 'get', 'list']);

/**
 * A write of a git hook. Git runs a hook on a later command, a commit among them, so a line that puts a file in
 * `.git/hooks` or points `core.hooksPath` somewhere else decides what that command runs: it asks, whatever else it does.
 */
export class GitHookWrites {
  /** One hit for a line that writes a hook or moves the hooks folder, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[] }): IWriteHit[] {
    const { commands } = opts;
    const isInside = commands.some((command) => GitHookWrites.entersHooks({ command }));
    const found = commands.find(
      (command) =>
        command.redirects.some((word) => IN_HOOKS.test(word)) ||
        GitHookWrites.writesHook({ command, isInside }) ||
        GitHookWrites.setsHooksPath({ command }),
    );

    if (found === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message:
          'the line writes a git hook or sets `core.hooksPath`: git runs what is there on a later command. The owner writes hooks',
      },
    ];
  }

  private static entersHooks(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);

    return ['cd', 'pushd'].includes(name) && args.some((word) => IN_HOOKS.test(word));
  }

  private static writesHook(opts: { command: ISimpleCommand; isInside: boolean }): boolean {
    const { command, isInside } = opts;
    const { name, args } = ShellPrograms.programOf({ command });
    const program = ShellPrograms.basenameOf({ word: name });

    // After a `cd` into the folder, a file is named without it.
    if (
      isInside &&
      (FILE_MAKERS.has(program) || command.redirects.some((word) => !word.startsWith('/')))
    ) {
      return true;
    }

    if (READERS.has(program) || program === 'git' || CommandForms.isLinePrint({ program, args })) {
      return false;
    }

    return args.some((word) => IN_HOOKS.test(word));
  }

  /** Whether a `git` command sets `core.hooksPath`, in a config file or for itself with `-c`. */
  private static setsHooksPath(opts: { command: ISimpleCommand }): boolean {
    const { name, args } = ShellPrograms.programOf(opts);

    if (ShellPrograms.basenameOf({ word: name }) !== 'git') {
      return false;
    }

    const at = args.findIndex((word) => /^core\.hookspath(?:=|$)/i.test(word));

    if (at === -1) {
      return false;
    }

    if (args[at - 1] === '-c' || args[at - 1] === '--config') {
      return true;
    }

    // `git config core.hooksPath` with no value prints it.
    return (
      args.includes('config') &&
      !args.some((word) => CONFIG_READS.has(word)) &&
      (args.length > at + 1 || (args[at] ?? '').includes('=') || args.includes('--unset'))
    );
  }
}
