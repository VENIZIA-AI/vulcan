import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { GitActivities } from '../events/common/index.ts';
import type { ISimpleCommand } from './common/index.ts';
import type { TGitActivity } from '../events/common/index.ts';
import { ghCall, gitCall } from './guard-git.ts';
import { ShellParser } from './shell.ts';
import { ShellPrograms } from './shell-programs.ts';

/** Words after a subcommand that mean the line only reads or tries: nothing was committed, opened or merged. */
const READS = new Set(['--help', '-h', '--dry-run']);

/** The option of `git` that points it at another repository than the folder the hook runs in; `PLACE_OPTION` holds the rest. */
const ELSEWHERE = new Set(['-C']);

/** Options of `gh` and `glab` that name another repository. */
const REPOSITORY = new Set(['-R', '--repo']);

/** Subcommands after a commit that move `HEAD`: the sha read at the end of the line is then not the commit's. */
const MOVES_HEAD = new Set([
  'checkout',
  'switch',
  'reset',
  'rebase',
  'merge',
  'pull',
  'stash',
  'cherry-pick',
  'revert',
]);

/** Programs that change the folder the next command runs in. */
const CHANGES_FOLDER = new Set(['cd', 'pushd']);

/** Variables and options that name a repository or work tree other than the folder: the commit's place cannot be told from the line. */
const PLACE_VARIABLE = /^(?:GIT_DIR|GIT_WORK_TREE)=/;

const PLACE_OPTION = /^--(?:git-dir|work-tree)(?:=|$)/;

/** `gh pr merge --auto` and `glab mr merge --when-pipeline-succeeds` only ask for a merge later: nothing is merged yet. */
const MERGE_LATER = new Set([
  '--auto',
  '--auto-merge',
  '--when-pipeline-succeeds',
  '--disable-auto',
]);

/** What `GitActivity.describe` says of a line that commits, opens or merges. */
export interface IGitActivityDetail {
  activity: TGitActivity;
  /** The line works in another repository than the hook's folder: `git -C`, `--git-dir`, `--work-tree`, `gh -R`, or a `cd` in the line. */
  isElsewhere: boolean;
  /** A `git commit --amend`: it rewrites a commit and adds no new work. */
  isAmend: boolean;
  /** A later command of the line moves `HEAD` (`checkout`, `reset`, `rebase` ...), so the sha at the end of the line is not the commit's. */
  isHeadMoved: boolean;
  /** Of a commit: the folders the line moves to before it, in order (`cd`, `pushd`, then `git -C`), to resolve against the call's folder. */
  directories?: string[];
  /** Of a commit: where it ran cannot be told from the line (`GIT_DIR=`, `--git-dir`, `--work-tree`, several `-C`, a target with a variable, `~` or `-`, or none). */
  isUnclear?: boolean;
  /** Of a commit: the place cannot be read even with `--git-dir` and `--work-tree` taken at their word (`GIT_DIR=`, several `-C`, a variable, `~` or `-`, or none). */
  isVague?: boolean;
  /** Of a commit: the value of `--work-tree`, in either form, before the subcommand. */
  workTree?: string;
  /** Of a commit: the value of `--git-dir`, in either form, before the subcommand. */
  gitDir?: string;
}

export class GitActivity {
  /**
   * Where a commit ran, as the line says: the folders it moved to before the commit (`cd`, `pushd`, then `git -C`) and whether
   * the place is unclear. Resolving them against the call's folder is `isHere`.
   */
  private static placeOf(opts: {
    before: ISimpleCommand[];
    options: string[];
    dir: string | undefined;
  }): {
    directories: string[];
    isUnclear: boolean;
    isVague: boolean;
    workTree?: string;
    gitDir?: string;
  } {
    const directories: string[] = [];
    const named = GitActivity.namedPlaces({ options: opts.options });
    let isVague =
      opts.options.filter((word) => {
        return word === '-C';
      }).length > 1 ||
      opts.before.some((command) => {
        return [...command.assignments, ...command.words].some((word) => {
          return PLACE_VARIABLE.test(word);
        });
      });

    const isBlurred = (target: string): boolean => {
      return /[$~`]/.test(target) || target === '-' || target === '';
    };

    for (const value of [named.workTree, named.gitDir]) {
      isVague ||= value !== undefined && isBlurred(value);
    }

    for (const command of opts.before) {
      const program = ShellPrograms.programOf({ command });

      if (CHANGES_FOLDER.has(ShellPrograms.basenameOf({ word: program.name }))) {
        const target =
          program.args.find((word) => {
            return !word.startsWith('-');
          }) ?? '';

        directories.push(target);
        isVague ||= isBlurred(target);
      }
    }

    if (opts.dir !== undefined) {
      directories.push(opts.dir);
      isVague ||= isBlurred(opts.dir);
    }

    const hasOption = opts.options.some((word) => {
      return PLACE_OPTION.test(word);
    });

    return {
      directories,
      isVague,
      isUnclear: isVague || hasOption,
      ...(named.workTree === undefined ? {} : { workTree: named.workTree }),
      ...(named.gitDir === undefined ? {} : { gitDir: named.gitDir }),
    };
  }

  /** The values of `--work-tree` and `--git-dir` before the subcommand, as `--name value` or `--name=value`. */
  private static namedPlaces(opts: { options: string[] }): { workTree?: string; gitDir?: string } {
    const found: { workTree?: string; gitDir?: string } = {};

    const entries = [...opts.options.entries()];

    for (const [index, word] of entries) {
      const [name, ...joined] = word.split('=');
      const value = joined.length > 0 ? joined.join('=') : opts.options[index + 1];

      if (value === undefined) {
        continue;
      }

      if (name === '--work-tree') {
        found.workTree = value;
      } else if (name === '--git-dir') {
        found.gitDir = value;
      }
    }

    return found;
  }

  /**
   * Whether a commit ran in the project: its folders resolved in order from `cwd` (the folder of the call) end inside `root`, by
   * real path. A line whose place is unclear, or a folder that cannot be resolved, is not: a missing line is better than a wrong one.
   */
  static isHere(opts: { detail: IGitActivityDetail; cwd: string; root: string }): boolean {
    if (opts.detail.isUnclear === true) {
      return false;
    }

    return Fallback.of({
      read: () => {
        let folder = opts.cwd;

        for (const target of opts.detail.directories ?? []) {
          folder = resolve(folder, target);
        }

        const real = realpathSync(folder);
        const top = realpathSync(opts.root);

        return real === top || real.startsWith(top.endsWith(sep) ? top : top + sep);
      },
      orElse: false,
    });
  }

  /**
   * Whether the flow rule judges a commit: it works in this project, as the line says. A line with no place in it is judged. Otherwise the folder
   * is the call's folder moved by `cd`, `-C` and `--work-tree` (or the folder of `--git-dir`, a `.git` folder), and it is judged when it is inside
   * the project and in its git repository: a repository nested in the project is another repository. A place the line does not make clear
   * (`GIT_DIR=`, several `-C`, a variable, `~`, `-`) is not judged: the rule must not block what it cannot read.
   */
  static isJudged(opts: { detail: IGitActivityDetail; cwd: string; root: string }): boolean {
    const { detail } = opts;
    const hasPlace =
      (detail.directories?.length ?? 0) > 0 ||
      detail.workTree !== undefined ||
      detail.gitDir !== undefined;

    if (detail.isVague === true) {
      return false;
    }

    if (!hasPlace) {
      return true;
    }

    return Fallback.of({
      read: () => {
        let folder = opts.cwd;

        for (const target of detail.directories ?? []) {
          folder = resolve(folder, target);
        }

        if (detail.workTree !== undefined) {
          folder = resolve(folder, detail.workTree);
        } else if (detail.gitDir !== undefined) {
          const gitDir = resolve(folder, detail.gitDir);

          if (basename(gitDir) !== '.git') {
            return false;
          }

          folder = dirname(gitDir);
        }

        const real = GitActivity.realOf({ path: folder });
        const root = GitActivity.realOf({ path: opts.root });
        const isInside = real === root || real.startsWith(root.endsWith(sep) ? root : root + sep);

        return (
          isInside && GitActivity.topOf({ folder: real }) === GitActivity.topOf({ folder: root })
        );
      },
      orElse: false,
    });
  }

  /** The real path of a folder, or its resolved path when it is not there. */
  private static realOf(opts: { path: string }): string {
    return Fallback.of({
      read: () => {
        return realpathSync(opts.path);
      },
      orElse: resolve(opts.path),
    });
  }

  /** The folder with the `.git` entry at or above `folder`: the top of its repository; none when no folder above has one. */
  private static topOf(opts: { folder: string }): string | undefined {
    let folder = opts.folder;

    while (!existsSync(join(folder, '.git'))) {
      const parent = dirname(folder);

      if (parent === folder) {
        return undefined;
      }

      folder = parent;
    }

    return folder;
  }

  /** Which of the three the command line is; see `describe`. */
  static classify(opts: { command: string }): TGitActivity | undefined {
    return GitActivity.describe(opts)?.activity;
  }

  /**
   * Which of the three the command line is, by the guards' own shell parser and call readers (`gitCall`, `ghCall`), so
   * `git -C dir commit`, `gh -R x pr create` and a line chained with `&&` read the same way as for the git guard, and
   * whether it works elsewhere or amends. It returns a class and never the command: the event hook logs a fixed label, and for a commit the first line of its message.
   */
  static describe(opts: { command: string }): IGitActivityDetail | undefined {
    const parsed = ShellParser.parseChecked({ command: opts.command });

    const isCd = (command: (typeof parsed.commands)[number]): boolean => {
      return ShellPrograms.basenameOf({ word: ShellPrograms.programOf({ command }).name }) === 'cd';
    };

    const indexedCommands = parsed.commands.entries();

    for (const [index, command] of indexedCommands) {
      // A `cd` after the command does not change where it ran.
      const hasCd = parsed.commands.slice(0, index + 1).some((entry) => {
        return isCd(entry);
      });
      const program = ShellPrograms.programOf({ command });
      const name = ShellPrograms.basenameOf({ word: program.name });

      if (name === 'git') {
        const call = gitCall({ args: program.args });

        if (
          call.sub === 'commit' &&
          !call.rest.some((word) => {
            return READS.has(word);
          })
        ) {
          const options = program.args.slice(0, program.args.indexOf(call.sub));

          return {
            activity: GitActivities.COMMIT,
            isElsewhere:
              hasCd ||
              options.some((word) => {
                return ELSEWHERE.has(word) || PLACE_OPTION.test(word);
              }),
            isAmend: call.rest.includes('--amend'),
            ...GitActivity.placeOf({
              before: parsed.commands.slice(0, index + 1),
              options,
              dir: call.dir,
            }),
            isHeadMoved: parsed.commands.slice(index + 1).some((later) => {
              const next = ShellPrograms.programOf({ command: later });

              return (
                ShellPrograms.basenameOf({ word: next.name }) === 'git' &&
                MOVES_HEAD.has(gitCall({ args: next.args }).sub ?? '')
              );
            }),
          };
        }
      }

      if (name === 'gh' || name === 'glab') {
        const { group, action, rest } = ghCall({ args: program.args });
        const isRequest = name === 'gh' ? group === 'pr' : group === 'mr';
        const isElsewhere =
          hasCd ||
          program.args.some((word) => {
            return REPOSITORY.has(word) || word.startsWith('--repo=');
          });

        const isWrite =
          isRequest &&
          !rest.some((word) => {
            return READS.has(word);
          });

        if (isWrite && (action === 'create' || action === 'new')) {
          return {
            activity: GitActivities.PR_OPEN,
            isElsewhere,
            isAmend: false,
            isHeadMoved: false,
          };
        }

        if (
          isWrite &&
          action === 'merge' &&
          !rest.some((word) => {
            return MERGE_LATER.has(word);
          })
        ) {
          return {
            activity: GitActivities.PR_MERGE,
            isElsewhere,
            isAmend: false,
            isHeadMoved: false,
          };
        }
      }
    }

    return undefined;
  }
}
