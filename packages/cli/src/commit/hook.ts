import { VulcanError } from '@venizia/vulcan-okf';
import { chmodSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { GitAnswer } from '../common/index.ts';
import type { TVulcanConfigOutput } from '../config/index.ts';
import type { ISyncAction } from '../sync/common/index.ts';
import { SyncStatuses } from '../sync/common/index.ts';
import { AgentSignaturePolicies, CommitHookStates, GitHooks } from './common/index.ts';
import type { ICommitHookStatus, TGitHook } from './common/index.ts';

/** A hook that calls the check: the old text (`commit-check`) and the one sync writes now (`vulcan" check commit`). */
const CALL = /vulcan["']?\s+(?:commit-check|check\s+commit)/;

/** The call sync wrote before V-S01-002, and the `bunx` forms of it: they can run a copy bunx cached, so a hook that has one is stale. */
const LEGACY_CALL = /\bbun(?:x|\s+x)\s+(?:--?[\w-]+\s+)*vulcan\s+(?:commit-check|check\s+commit)/;

/** A line break, or any other control character: a folder name that holds one cannot be written into the hook text. */
const CONTROL_CHARACTER = /\p{Cc}/u;

const CONTROL_CHARACTERS = /\p{Cc}/gu;

/** The escapes the marker line holds: `%` and `]`, and a control character as two hex digits. */
const ESCAPE = /%(25|5D|[01][0-9A-F]|7F|[89][0-9A-F])/g;

/** The linked bin of the folder the loop above found, by path: nothing is fetched and no `$PATH` is searched (V-S01-002). */
const COMMAND = 'bun "$dir/node_modules/.bin/vulcan" check commit "$1"';

/** What a developer adds to a hook of their own, run from the project folder. */
const ADVICE_COMMAND = 'bun node_modules/.bin/vulcan check commit "$1"';

/** What to say of a hook: the file, the marker of ours, and the line that calls vulcan. */
const HOOK_SPECS: Record<
  TGitHook,
  { name: string; marker: string; call: RegExp; legacy: RegExp; advice: string; leftover: string }
> = {
  [GitHooks.COMMIT_MSG]: {
    name: GitHooks.COMMIT_MSG,
    marker: '# vulcan:commit-msg',
    call: CALL,
    legacy: LEGACY_CALL,
    advice: ADVICE_COMMAND,
    leftover: 'no commit check is turned on',
  },
  [GitHooks.POST_COMMIT]: {
    name: GitHooks.POST_COMMIT,
    marker: '# vulcan:post-commit',
    call: /vulcan["']?\s+event\s+commit-hook/,
    legacy: /(?!)/,
    advice:
      '(bun node_modules/.bin/vulcan event commit-hook --repo "$(git rev-parse --show-toplevel)" --sha "$(git rev-parse HEAD)" --branch "$(git symbolic-ref --short -q HEAD)" </dev/null >/dev/null 2>&1 &)',
    leftover: 'board.events.postCommit is off',
  },
};

/**
 * The marker line, then the folder of the project that wrote it in brackets; a `commit-msg` hook of an earlier release has no brackets.
 * A `post-commit` hook has them, and the words after them: no release wrote one without.
 */
const ownerPattern = (opts: { hook: TGitHook }): RegExp => {
  return opts.hook === GitHooks.POST_COMMIT
    ? new RegExp(
        `^${HOOK_SPECS[opts.hook].marker} \\[([^\\]]*)\\] - written by vulcan project sync`,
      )
    : new RegExp(`^${HOOK_SPECS[opts.hook].marker}(?: \\[([^\\]]*)\\])?`);
};

export class CommitHook {
  /** Whether the project wants the hook of `hook`: a commit check for `commit-msg`, `board.events.postCommit` for `post-commit`. */
  static isWanted(opts: { config: TVulcanConfigOutput; hook?: TGitHook }): boolean {
    if (opts.hook === GitHooks.POST_COMMIT) {
      return opts.config.events.postCommit.use;
    }

    const { agent, subject } = opts.config.commit.message;

    return agent.signature === AgentSignaturePolicies.DENY || subject !== undefined;
  }

  /**
   * The hook file: a POSIX shell script that hands the message to `vulcan check commit` from the
   * project folder. A commit goes through, with a note on stderr, when bun is not installed, no
   * `node_modules/@venizia/vulcan` is found from the project folder up to the git top level, or the installed vulcan has
   * no `check commit` command (an older branch).
   */
  static template(opts: { prefix: string; hook?: TGitHook }): string {
    if (!CommitHook.isWritable({ prefix: opts.prefix })) {
      throw VulcanError.of({ message: CommitHook.REFUSAL });
    }

    const folder = CommitHook.folderOf({ prefix: opts.prefix });
    const enter = folder === '' ? '' : `cd ${CommitHook.quote({ text: folder })} || exit 0\n`;

    if (opts.hook === GitHooks.POST_COMMIT) {
      return CommitHook.postCommitTemplate({ folder, enter });
    }

    return `#!/bin/sh
${HOOK_SPECS[GitHooks.COMMIT_MSG].marker} [${CommitHook.encode({ folder })}] - written by vulcan project sync from commit.message in .configs/vulcan.config.mts; do not edit
message="$1"
case "$message" in /*) ;; *) message="$PWD/$message" ;; esac
top="$(git rev-parse --show-toplevel)"
cd "$top" || exit 0
${enter}if ! command -v bun >/dev/null 2>&1; then
  echo "vulcan: the commit-msg hook is skipped - bun is not installed" >&2
  exit 0
fi
dir="$PWD"
while [ ! -d "$dir/node_modules/@venizia/vulcan" ]; do
  if [ "$dir" = "$top" ] || [ "$dir" = "/" ]; then
    echo "vulcan: the commit-msg hook is skipped - run bun install" >&2
    exit 0
  fi
  dir="$(dirname "$dir")"
done
output="$(${COMMAND.replace('"$1"', '"$message"')} 2>&1)"
status=$?
if [ "$status" -eq 1 ] && printf '%s\n' "$output" | grep -q "^vulcan: unknown command 'check'"; then
  echo "vulcan: the commit-msg hook is skipped - the installed vulcan has no check commit command" >&2
  exit 0
fi
[ -z "$output" ] || printf '%s\n' "$output" >&2
exit "$status"
`;
  }

  /**
   * The `post-commit` hook: it starts `vulcan event commit-hook` in the background with every stream closed and exits 0 at once, so a
   * commit never waits for it and never fails by it. Git's own variables are dropped first, so the command finds the repository from
   * the project folder. No bun, or no installed vulcan from here up to the top level, is silence: nothing is printed.
   */
  private static postCommitTemplate(opts: { folder: string; enter: string }): string {
    return `#!/bin/sh
${HOOK_SPECS[GitHooks.POST_COMMIT].marker} [${CommitHook.encode({ folder: opts.folder })}] - written by vulcan project sync from board.events.postCommit in .configs/vulcan.config.mts; do not edit
case "$(git reflog -1 --format=%gs HEAD)" in
  'commit:'*|'commit (initial):'*|'commit (merge):'*) ;;
  *) exit 0 ;;
esac
top="$(git rev-parse --show-toplevel)" || exit 0
sha="$(git rev-parse HEAD)" || exit 0
branch="$(git symbolic-ref --short -q HEAD)"
cd "$top" || exit 0
${opts.enter}command -v bun >/dev/null 2>&1 || exit 0
dir="$PWD"
while [ ! -d "$dir/node_modules/@venizia/vulcan" ]; do
  if [ "$dir" = "$top" ] || [ "$dir" = "/" ]; then
    exit 0
  fi
  dir="$(dirname "$dir")"
done
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
(bun "$dir/node_modules/.bin/vulcan" event commit-hook --repo "$top" --sha "$sha" --branch "$branch" </dev/null >/dev/null 2>&1 3>&- 4>&- 5>&- 6>&- 7>&- 8>&- 9>&- &)
exit 0
`;
  }

  /** Why a project folder is refused: its name could end a line of the hook text and start another. */
  static readonly REFUSAL =
    'the project folder name holds a line break or another control character, so the hook is not written';

  /** Whether the hook text can name the folder: its name holds no line break and no other control character. */
  static isWritable(opts: { prefix: string }): boolean {
    return !CONTROL_CHARACTER.test(opts.prefix);
  }

  /**
   * A folder as the marker line spells it: `%` and `]` are escaped, so a name that holds a bracket cannot end the
   * field, and so is a control character, so the field stays on its line.
   */
  private static encode(opts: { folder: string }): string {
    return opts.folder
      .replaceAll('%', '%25')
      .replaceAll(']', '%5D')
      .replace(CONTROL_CHARACTERS, (char) => {
        return `%${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(2, '0')}`;
      });
  }

  private static decode(opts: { field: string }): string {
    return opts.field.replace(ESCAPE, (_, code: string) => {
      return String.fromCodePoint(Number.parseInt(code, 16));
    });
  }

  /**
   * The project folder inside the repository, without the trailing slash; empty for the top level. A folder that
   * `isWritable` refuses is still named here, so a hook of another project is told apart from this one's.
   */
  private static folderOf(opts: { prefix: string }): string {
    return opts.prefix.replace(/\/$/, '');
  }

  /**
   * The project folder a hook of ours was written for (empty: the repository's top level), or `undefined` when
   * the file is not ours. A hook of an earlier release carries no folder and is the top level's: it is the only
   * kind there was, and a project below the top level that wrote one is not told apart from it.
   */
  static ownerOf(opts: { text: string; hook?: TGitHook }): string | undefined {
    const matched = ownerPattern({ hook: opts.hook ?? GitHooks.COMMIT_MSG }).exec(
      opts.text.split('\n')[1] ?? '',
    );

    return matched === null ? undefined : CommitHook.decode({ field: matched[1] ?? '' });
  }

  private static quote(opts: { text: string }): string {
    return `'${opts.text.replaceAll("'", "'\\''")}'`;
  }

  /** A project that sets `core.hooksPath` owns its hooks: this only reads them. */
  static stateOf(opts: {
    root: string;
    config: TVulcanConfigOutput;
    hook?: TGitHook;
  }): ICommitHookStatus {
    const hook = opts.hook ?? GitHooks.COMMIT_MSG;
    const spec = HOOK_SPECS[hook];
    const location = GitAnswer.trimmed({
      root: opts.root,
      args: ['rev-parse', '--git-path', `hooks/${spec.name}`],
    });
    const prefix = GitAnswer.trimmed({ root: opts.root, args: ['rev-parse', '--show-prefix'] });
    const isWanted = CommitHook.isWanted({ config: opts.config, hook });

    if (location === undefined || location === '' || prefix === undefined) {
      return { state: isWanted ? CommitHookStates.NOT_GIT : CommitHookStates.OFF, path: '' };
    }

    const path = resolve(opts.root, location);
    const hooksPath = GitAnswer.trimmed({
      root: opts.root,
      args: ['config', '--get', 'core.hooksPath'],
    });
    const entry = lstatSync(path, { throwIfNoEntry: false });
    const text = entry?.isFile() === true ? readFileSync(path, 'utf8') : undefined;
    const folder = CommitHook.folderOf({ prefix });
    const owner = text === undefined ? undefined : CommitHook.ownerOf({ text, hook });
    // Ours is a hook this project wrote. One another project of the repository wrote is neither removed nor replaced.
    const isOurs = hooksPath === undefined && owner === folder;
    const isOtherProjects = hooksPath === undefined && owner !== undefined && owner !== folder;

    if (!isWanted) {
      return { state: isOurs ? CommitHookStates.LEFTOVER : CommitHookStates.OFF, path };
    }

    const addLine = `add '${spec.advice}' to its ${spec.name} hook`;

    const legacyNote = `it runs vulcan by name through bunx or \`bun x\`, which can run a copy bunx cached: change the line to '${spec.advice}'`;

    if (hooksPath !== undefined) {
      if (text !== undefined && spec.legacy.test(text)) {
        return {
          state: CommitHookStates.LEGACY,
          path,
          note: `core.hooksPath is ${hooksPath}: ${legacyNote}`,
        };
      }

      return text !== undefined && spec.call.test(text)
        ? { state: CommitHookStates.WIRED, path }
        : {
            state: CommitHookStates.UNWIRED,
            path,
            note: `core.hooksPath is ${hooksPath}: ${addLine}`,
          };
    }

    // Nothing is written for such a folder, whatever is there: the plan skips it and says why.
    if (!CommitHook.isWritable({ prefix })) {
      return { state: CommitHookStates.UNWIRED, path, note: CommitHook.REFUSAL };
    }

    if (entry === undefined) {
      return { state: CommitHookStates.MISSING, path };
    }

    if (text === undefined) {
      return {
        state: CommitHookStates.UNWIRED,
        path,
        note: `a symbolic link or folder, not touched: ${addLine}`,
      };
    }

    if (isOtherProjects) {
      return {
        state: CommitHookStates.OTHER_PROJECT,
        path,
        note: `the hook belongs to ${owner === '' ? 'the project at the top of the repository' : `the project in ${owner}`}, not touched: a repository has one ${spec.name} hook`,
      };
    }

    if (isOurs) {
      const isCurrent =
        text === CommitHook.template({ prefix, hook }) && (entry.mode & 0o111) !== 0;

      return { state: isCurrent ? CommitHookStates.WIRED : CommitHookStates.STALE, path };
    }

    if (spec.legacy.test(text)) {
      return {
        state: CommitHookStates.LEGACY,
        path,
        note: `a hook of yours is there, not touched: ${legacyNote}`,
      };
    }

    return spec.call.test(text)
      ? { state: CommitHookStates.WIRED, path }
      : {
          state: CommitHookStates.UNWIRED,
          path,
          note: `a hook of yours is there, not touched: ${addLine}`,
        };
  }

  static write(opts: { path: string; prefix: string; hook?: TGitHook }): void {
    const text = CommitHook.template({ prefix: opts.prefix, hook: opts.hook });

    mkdirSync(dirname(opts.path), { recursive: true });
    writeFileSync(opts.path, text);
    chmodSync(opts.path, 0o755);
  }
}

export class CommitHookPlan {
  static plan(opts: { root: string; config: TVulcanConfigOutput; hook?: TGitHook }): ISyncAction[] {
    const hook = opts.hook ?? GitHooks.COMMIT_MSG;
    const status = CommitHook.stateOf(opts);
    const prefix =
      GitAnswer.trimmed({ root: opts.root, args: ['rev-parse', '--show-prefix'] }) ?? '';
    const { path } = status;

    const write = (): void => {
      return CommitHook.write({ path, prefix, hook });
    };

    switch (status.state) {
      case CommitHookStates.MISSING: {
        return [{ path, status: SyncStatuses.CREATED, apply: write }];
      }

      case CommitHookStates.STALE: {
        return [{ path, status: SyncStatuses.REPLACED, apply: write }];
      }

      case CommitHookStates.WIRED: {
        return [{ path, status: SyncStatuses.UNCHANGED, apply: () => {} }];
      }

      case CommitHookStates.UNWIRED:
      case CommitHookStates.LEGACY:
      case CommitHookStates.OTHER_PROJECT: {
        return [{ path, status: SyncStatuses.SKIPPED, note: status.note, apply: () => {} }];
      }

      case CommitHookStates.LEFTOVER: {
        return [
          {
            path,
            status: SyncStatuses.REMOVED,
            note: HOOK_SPECS[hook].leftover,
            apply: () => {
              return rmSync(path);
            },
          },
        ];
      }

      default: {
        return [];
      }
    }
  }
}
