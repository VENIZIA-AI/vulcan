import { posix } from 'node:path';
import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { CommandForms } from './command-forms.ts';
import { ScriptRunners } from './script-runners.ts';
import { ScriptVariables } from './script-variables.ts';
import { ShellPrograms } from './shell-programs.ts';

/** A normalised path that is the repository's own folder, or inside it. */
const IN_GIT = /(?:^|\/)\.git(?:\/|$)/;

/** A normalised path in the folder git runs hooks from. */
const IN_HOOKS = /(?:^|\/)\.git\/hooks(?:\/|$)/;

/**
 * The settings that decide which hooks run, in any case: the folder, another config file that may name one, and the
 * template a new repository copies its hooks from.
 */
const HOOK_SETTINGS = /hookspath|include(?:if\..*)?\.path|init\.templatedir/i;

/** Git's config, folder or template given through the environment. `/dev/null` turns a config off, which adds no hook. */
const GIT_ENV =
  /^GIT_(?:CONFIG(?:_(?!NOSYSTEM=)\w+)?|DIR|COMMON_DIR|TEMPLATE_DIR)=(?!(?:\/dev\/null)?$)/;

/** A substitution that asks git where its folder is, which a path to a hook can be built on. */
const GIT_FOLDER_ASKED = /rev-parse[^\n;|&)]*--git-(?:path[ =]+['"]?hooks|dir|common-dir)/;

/** The programs that put hooks of their own into the repository, and the words that make them do it. */
const HOOK_INSTALLERS: ReadonlySet<string> = new Set(['lefthook', 'pre-commit']);
const INSTALLS: ReadonlySet<string> = new Set(['add', 'install']);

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
      !GitHookWrites.writesGit({ commands, text }) &&
      !commands.some(GitHookWrites.installsHooks)
    ) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message:
          'the line writes into `.git`, installs a git hook or changes which hooks git runs (`core.hooksPath`, an included config, another git folder or template): git runs them on a later command. The owner writes hooks and the config',
      },
    ];
  }

  /**
   * Whether the line moves the hooks folder: `git` is given the setting, or git's config through the environment. A line
   * that runs words it builds (`xargs`, `eval`, `sh -c`) may give them to git, so there the text alone counts.
   */
  private static movesHooks(opts: { commands: ISimpleCommand[]; text: string }): boolean {
    if (HOOK_SETTINGS.test(opts.text) && opts.commands.some(GitHookWrites.runsBuiltWords)) {
      return true;
    }

    return opts.commands.some((command) => {
      const { name, args } = ShellPrograms.programOf({ command });

      if ([...command.assignments, ...command.words].some((word) => GIT_ENV.test(word))) {
        return true;
      }

      if (ShellPrograms.basenameOf({ word: name }) !== 'git') {
        return false;
      }

      const words = GitHookWrites.withoutMessages({ args });

      // `rev-parse --git-dir` asks where the folder is.
      if (!words.includes('rev-parse') && words.some((word) => /^--git-dir(?:=|$)/.test(word))) {
        return true;
      }

      // `commit --template` names the text of a message; only a new repository takes hooks from one.
      if (
        words.some((word) => word === 'init' || word === 'clone') &&
        words.some((word) => /^--template(?:=.|$)/.test(word))
      ) {
        return true;
      }

      const at = words.findIndex((word) => HOOK_SETTINGS.test(word));

      if (at === -1) {
        return false;
      }

      // `git config <key>` with no value reads it.
      const isRead =
        words.includes('config') &&
        !words.some((word) => /^(?:--)?unset(?:-all)?$/.test(word)) &&
        !(words[at] ?? '').includes('=') &&
        (words.includes('--get') || at === words.length - 1);

      return !isRead;
    });
  }

  /** The words of a `git` call without the text of a commit, a tag or a note, which sets nothing. */
  private static withoutMessages(opts: { args: string[] }): string[] {
    const { args } = opts;

    if (!args.some((word) => word === 'commit' || word === 'tag' || word === 'notes')) {
      return args;
    }

    return args.filter((word, index) => {
      return (
        !/^(?:-[a-zA-Z]*[mF].|--(?:message|file)=)/.test(word) &&
        !/^(?:-[a-zA-Z]*[mF]|--message|--file)$/.test(args[index - 1] ?? '')
      );
    });
  }

  private static installsHooks(command: ISimpleCommand): boolean {
    const { name, args } = ScriptRunners.launchedOf(ShellPrograms.programOf({ command }));

    return (
      HOOK_INSTALLERS.has(ShellPrograms.basenameOf({ word: name })) &&
      args.some((word) => INSTALLS.has(word))
    );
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

      // A target built on where git says its folder is.
      if (GIT_FOLDER_ASKED.test(text) && written.some((word) => /[$`]/.test(word))) {
        return true;
      }

      // A link to the folder is another name for it.
      if (program === 'ln' && args.some((word) => IN_GIT.test(resolved(word)))) {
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
