import { posix } from 'node:path';
import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { CommandForms } from './command-forms.ts';
import { ScriptVariables } from './script-variables.ts';
import { ShellPrograms } from './shell-programs.ts';

/** A normalised path that is the repository's own folder, or inside it. */
const IN_GIT = /(?:^|\/)\.git(?:\/|$)/;

/** A normalised path in the folder git runs hooks from. */
const IN_HOOKS = /(?:^|\/)\.git\/hooks(?:\/|$)/;

/** The setting that moves the hooks folder, in any case. */
const HOOKS_PATH = /hookspath/i;

/** Git's config given through the environment, which may carry that setting. */
const GIT_CONFIG_ENV = /^GIT_CONFIG_(?:COUNT|KEY_\w*|PARAMETERS)=/;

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

/** The programs that write every file they are given. */
const WRITES_EACH = new Set(['chmod', 'tee', 'touch', 'truncate']);

/** The programs that write their last operand, from the others. */
const WRITES_LAST = new Set(['cp', 'install', 'ln', 'mv', 'rsync']);

/** The option that names the file or folder a program writes, by program. */
const OUTPUT_OPTIONS: ReadonlyMap<string, RegExp> = new Map([
  ['cp', /^(?:-t|--target-directory)$/],
  ['curl', /^(?:-o|--output|--output-dir)$/],
  ['install', /^(?:-t|--target-directory)$/],
  ['mv', /^(?:-t|--target-directory)$/],
  ['tar', /^(?:-C|--directory)$/],
  ['unzip', /^-d$/],
  ['wget', /^(?:-O|--output-document|-P|--directory-prefix)$/],
]);

/**
 * A write into the repository's own folder, or a move of the hooks folder. Git runs a hook on a later command, a commit
 * among them, and reads from its config which one, so a line that writes there decides what that command runs: it asks,
 * whatever else it does.
 */
export class GitHookWrites {
  /** One hit for a line that writes into `.git` or moves the hooks folder, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[]; text: string }): IWriteHit[] {
    const { commands, text } = opts;

    if (
      !GitHookWrites.movesHooks({ commands, text }) &&
      !GitHookWrites.writesGit({ commands, text })
    ) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message:
          'the line writes into `.git` or moves the git hooks folder (`core.hooksPath`): git runs what is there on a later command. The owner writes hooks and the config',
      },
    ];
  }

  /**
   * Whether the line moves the hooks folder: `git` is given the setting, or git's config through the environment. A line
   * that runs words it builds (`xargs`, `eval`, `sh -c`) may give them to git, so there the text alone counts.
   */
  private static movesHooks(opts: { commands: ISimpleCommand[]; text: string }): boolean {
    if (HOOKS_PATH.test(opts.text) && opts.commands.some(GitHookWrites.runsBuiltWords)) {
      return true;
    }

    return opts.commands.some((command) => {
      const { name, args } = ShellPrograms.programOf({ command });

      if ([...command.assignments, ...command.words].some((word) => GIT_CONFIG_ENV.test(word))) {
        return true;
      }

      const at = args.findIndex((word) => HOOKS_PATH.test(word));

      if (ShellPrograms.basenameOf({ word: name }) !== 'git' || at === -1) {
        return false;
      }

      // `git config <key>` with no value reads it.
      const isRead =
        args.includes('config') &&
        !args.some((word) => /^(?:--)?unset(?:-all)?$/.test(word)) &&
        !(args[at] ?? '').includes('=') &&
        (args.includes('--get') || at === args.length - 1);

      return !isRead;
    });
  }

  private static runsBuiltWords(command: ISimpleCommand): boolean {
    const names = command.words.map((word) => ShellPrograms.basenameOf({ word }));
    const has = (pattern: RegExp): boolean => command.words.some((word) => pattern.test(word));

    return (
      names.some((name) => ['eval', 'parallel', 'xargs'].includes(name)) ||
      (names.some((name) => ['bash', 'sh', 'zsh'].includes(name)) && has(/^-[a-zA-Z]*c$/)) ||
      (names.includes('env') && has(/^(?:-[a-zA-Z]*S|--split-string)/))
    );
  }

  private static writesGit(opts: { commands: ISimpleCommand[]; text: string }): boolean {
    const { commands, text } = opts;
    const isInside = commands.some((command) => {
      const { name, args } = ShellPrograms.programOf({ command });

      return (
        ['cd', 'pushd'].includes(name) && args.some((word) => IN_GIT.test(posix.normalize(word)))
      );
    });

    return commands.some((command) => {
      const { name, args } = ShellPrograms.programOf({ command });
      const program = ShellPrograms.basenameOf({ word: name });
      const redirected = command.redirects.filter((word) => !word.startsWith('/dev/'));
      const written = [...redirected, ...GitHookWrites.targetsOf({ program, args })];

      // After a `cd` into the folder, a file is named without it.
      if (isInside && written.length > 0) {
        return true;
      }

      const resolved = (word: string): string =>
        posix.normalize(GitHookWrites.resolve({ word, command, commands, text }));

      if (written.some((word) => IN_GIT.test(resolved(word)))) {
        return true;
      }

      // Any other program given a hook may write it.
      if (
        READERS.has(program) ||
        program === 'git' ||
        CommandForms.isLinePrint({ program, args })
      ) {
        return false;
      }

      return args.some((word) => IN_HOOKS.test(resolved(word)));
    });
  }

  /** The words of a command that name what it writes. */
  private static targetsOf(opts: { program: string; args: string[] }): string[] {
    const { program, args } = opts;
    const operands = args.filter((word) => !word.startsWith('-'));
    const targets: string[] = [];
    const option = OUTPUT_OPTIONS.get(program);

    if (WRITES_EACH.has(program)) {
      targets.push(...operands);
    }

    if (WRITES_LAST.has(program)) {
      targets.push(...operands.slice(-1));
    }

    if (program === 'sed' && args.some((word) => /^(?:-[a-zA-Z]*i|--in-place)/.test(word))) {
      targets.push(...operands);
    }

    for (const [index, word] of args.entries()) {
      if (option?.test(word) === true) {
        targets.push(args[index + 1] ?? '');
      }

      // `dd of=`, and git's own writers: `--output=`, `--output-directory`, `format-patch -o`.
      const attached = /^(?:of|--output|--output-directory|--target-directory)=(.*)$/.exec(
        word,
      )?.[1];

      if (attached !== undefined) {
        targets.push(attached);
      }

      if (
        program === 'git' &&
        (word === '--output' ||
          word === '--output-directory' ||
          (word === '-o' && args.includes('format-patch')))
      ) {
        targets.push(args[index + 1] ?? '');
      }
    }

    return targets.filter((word) => word !== '');
  }

  /** A word with each variable the line sets once, to a plain literal, put in. */
  private static resolve(opts: {
    word: string;
    command: ISimpleCommand;
    commands: ISimpleCommand[];
    text: string;
  }): string {
    const { word, command, commands, text } = opts;

    return word.replace(/\$(?:(\w+)|\{(\w+)\})/g, (whole, bare, braced) => {
      const name = String(bare ?? braced);

      return ScriptVariables.plainValueOf({ commands, name, use: command, text }) ?? whole;
    });
  }
}
