import { posix } from 'node:path';
import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { CommandForms } from './command-forms.ts';
import { HookInstallers } from './hook-installers.ts';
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

/** The long options that give a repository another folder or a template, by the shortest prefix git takes. */
const NEW_FOLDER_OPTIONS = [
  { option: '--template', shortest: '--te' },
  { option: '--separate-git-dir', shortest: '--sep' },
];

/** The options of `git` that take the next word, before the subcommand. */
const GIT_VALUE_OPTIONS = new Set([
  '-C',
  '-c',
  '--config-env',
  '--git-dir',
  '--namespace',
  '--work-tree',
]);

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
      !commands.some(HookInstallers.isInstall)
    ) {
      return [];
    }

    return [
      {
        rule: 'V-W00-001',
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

      if (
        [...command.assignments, ...command.words].some((word) => {
          return GIT_ENV.test(word);
        })
      ) {
        return true;
      }

      if (ShellPrograms.basenameOf({ word: name }) !== 'git') {
        return false;
      }

      const words = GitHookWrites.withoutMessages({ args });

      const subcommand = GitHookWrites.subcommandOf({ args: words });

      // `rev-parse --git-dir` asks where the folder is.
      if (
        subcommand !== 'rev-parse' &&
        words.some((word) => {
          return /^--git-dir(?:=|$)/.test(word);
        })
      ) {
        return true;
      }

      // `commit --template` names the text of a message; only a new repository takes hooks from one.
      if (['clone', 'init'].includes(subcommand) && words.some(GitHookWrites.namesNewFolder)) {
        return true;
      }

      const at = words.findIndex((word) => {
        return HOOK_SETTINGS.test(word);
      });

      if (at === -1) {
        return false;
      }

      // `git config <key>` with no value reads it.
      const isRead =
        words.includes('config') &&
        !words.some((word) => {
          return /^(?:--)?unset(?:-all)?$/.test(word);
        }) &&
        !(words[at] ?? '').includes('=') &&
        (words.includes('--get') || at === words.length - 1);

      return !isRead;
    });
  }

  /** The words of a `git` call without the text of a commit, a tag or a note, which sets nothing. */
  private static withoutMessages(opts: { args: string[] }): string[] {
    const { args } = opts;

    if (
      !args.some((word) => {
        return word === 'commit' || word === 'tag' || word === 'notes';
      })
    ) {
      return args;
    }

    return args.filter((word, index) => {
      return (
        !/^(?:-[a-zA-Z]*[mF].|--(?:message|file)=)/.test(word) &&
        !/^(?:-[a-zA-Z]*[mF]|--message|--file)$/.test(args[index - 1] ?? '')
      );
    });
  }

  /**
   * A `git rev-parse` inside a substitution or a subshell: it asks git about the repository, and the answer can be the
   * start of a path to a hook.
   */
  private static asksGit(command: ISimpleCommand): boolean {
    const { name, args } = ShellPrograms.programOf({ command });

    return (
      command.scope !== undefined &&
      ShellPrograms.basenameOf({ word: name }) === 'git' &&
      args.includes('rev-parse')
    );
  }

  /** `-e` or `-f`, alone or with the script attached, or a long form of either, cut short or not. */
  private static givesSedScript(word: string): boolean {
    const [name = ''] = word.split('=');

    return (
      /^-[a-zA-Z]*[ef]/.test(word) ||
      (name.length > 2 &&
        ['--expression', '--file'].some((option) => {
          return option.startsWith(name);
        }))
    );
  }

  private static subcommandOf(opts: { args: string[] }): string {
    const { args } = opts;

    return (
      args.find((word, index) => {
        return !word.startsWith('-') && !GIT_VALUE_OPTIONS.has(args[index - 1] ?? '');
      }) ?? ''
    );
  }

  /** `--template` or `--separate-git-dir`, written in full or cut short. */
  private static namesNewFolder(word: string): boolean {
    const [name = ''] = word.split('=');

    return NEW_FOLDER_OPTIONS.some(({ option, shortest }) => {
      return name.startsWith(shortest) && option.startsWith(name);
    });
  }

  /** A path with each part that is a pattern for `.git` read as `.git`: the shell makes `.gi?` into it. */
  private static readPath(opts: { path: string }): string {
    return posix
      .normalize(opts.path)
      .split('/')
      .map((part) => {
        return part.startsWith('.') && /[*?[]/.test(part) && new Bun.Glob(part).match('.git')
          ? '.git'
          : part;
      })
      .join('/');
  }

  private static runsBuiltWords(command: ISimpleCommand): boolean {
    const names = command.words.map((word) => {
      return ShellPrograms.basenameOf({ word });
    });

    const has = (pattern: RegExp): boolean => {
      return command.words.some((word) => {
        return pattern.test(word);
      });
    };

    return (
      names.some((name) => {
        return ['eval', 'parallel', 'xargs'].includes(name);
      }) ||
      (names.some((name) => {
        return ['bash', 'sh', 'zsh'].includes(name);
      }) &&
        has(/^-[a-zA-Z]*c$/)) ||
      (names.includes('env') && has(/^(?:-[a-zA-Z]*S|--split-string)/))
    );
  }

  private static writesGit(opts: { commands: ISimpleCommand[]; text: string }): boolean {
    const { commands, text } = opts;
    const isInside = commands.some((command) => {
      const { name, args } = ShellPrograms.programOf({ command });

      return (
        ['cd', 'pushd'].includes(name) &&
        args.some((word) => {
          return IN_GIT.test(GitHookWrites.readPath({ path: word }));
        })
      );
    });

    const isAsked = commands.some(GitHookWrites.asksGit);

    return commands.some((command) => {
      const { name, args } = ShellPrograms.programOf({ command });
      const program = ShellPrograms.basenameOf({ word: name });
      const redirected = command.redirects.filter((word) => {
        return !word.startsWith('/dev/');
      });
      const written = [...redirected, ...GitHookWrites.targetsOf({ program, args })];

      // After a `cd` into the folder, a file is named without it.
      if (isInside && written.length > 0) {
        return true;
      }

      const resolved = (word: string): string => {
        return GitHookWrites.readPath({
          path: GitHookWrites.resolve({ word, command, commands, text }),
        });
      };

      if (
        written.some((word) => {
          return IN_GIT.test(resolved(word));
        })
      ) {
        return true;
      }

      // A target built on what git says about the repository.
      if (
        isAsked &&
        written.some((word) => {
          return /[$`]/.test(word);
        })
      ) {
        return true;
      }

      // A link to the folder is another name for it.
      if (
        program === 'ln' &&
        args.some((word) => {
          return IN_GIT.test(resolved(word));
        })
      ) {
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

      return args.some((word) => {
        return IN_HOOKS.test(resolved(word));
      });
    });
  }

  /** The words of a command that name what it writes. */
  private static targetsOf(opts: { program: string; args: string[] }): string[] {
    const { program, args } = opts;
    const operands = args.filter((word) => {
      return !word.startsWith('-');
    });
    const targets: string[] = [];
    const option = OUTPUT_OPTIONS.get(program);

    if (WRITES_EACH.has(program)) {
      targets.push(...operands);
    }

    if (WRITES_LAST.has(program)) {
      targets.push(...operands.slice(-1));
    }

    if (
      program === 'sed' &&
      args.some((word) => {
        return /^(?:-[a-zA-Z]*i|--in-place)/.test(word);
      })
    ) {
      // With no `-e` or `-f`, the first operand is the script.
      const isGiven = args.some(GitHookWrites.givesSedScript);

      targets.push(...operands.slice(isGiven ? 0 : 1));
    }

    const indexedArgs = args.entries();

    for (const [index, word] of indexedArgs) {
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

    return targets.filter((word) => {
      return word !== '';
    });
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
