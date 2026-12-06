---
title: Hooks
description: Reference for VULCAN hooks, event matchers, failure modes, and custom hook configuration.
---

# Hooks

VULCAN registers hooks in coding agent settings to enforce write boundaries and inject project rules.
When you run `vulcan project sync`, the command configures hook triggers in `.claude/settings.json`.

| Hook | Event | Matcher | What it does | When it acts |
|---|---|---|---|---|
| Session digest (`session-start`) | `SessionStart` | `startup\|resume\|clear\|compact` | Prints a config problem, where scratch goes and the owner card to stdout | Fires on session start, resume, clear, or compact |
| Guard (`guard.ts claude`) | `PreToolUse` | `Bash\|Write\|Edit\|MultiEdit\|NotebookEdit` | One process that runs three guards on the call. `guard-writes` prompts for human confirmation before database writes and cluster deployments; `guard-git` refuses some git and gh actions on `develop` and `main` and asks before other risky ones; `guard-outside` asks before a file, worktree, clone or temp file is created outside the project. A deny of any guard wins, and the asks join into one | Fires on every one of those tool calls; only what a guard names is flagged |
| `subagent-start` | `SubagentStart` | all | Adds a small rules card (about 250 tokens) to every subagent's context | Fires when a subagent starts |
| Event log (`event.ts`) | `SessionStart`, `SubagentStart`, `SubagentStop`, `PostToolUse` | `SendMessage`, `Bash`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit` for `PostToolUse` | Appends one line to the [agent event log](/references/commands/event) | Only when `board.events.hooks.use` is `true`; fails open; `VULCAN_GUARDS=off` switches it off |
| `board-context` | `SessionStart`, `UserPromptSubmit` | all | Tells the agent the state and current step of its flow with the command that changes them, or how to start one | Never reads the prompt; only when `board.events.hooks.use` is `true`; fails open; `VULCAN_GUARDS=off` switches it off |
| `board-stop` | `Stop` | all | Records the tokens of the turn; holds its end once with a reminder when edits are long past the last flow update | Only when `board.events.hooks.use` is `true`; fails open; `VULCAN_GUARDS=off` switches it off |
| Automatic clean (`auto-clean.ts`) | Not registered: the session-start hook starts it | None | Removes stale tmp items, old browser scratch, tagged release candidate folders and old event log files; writes a stamp | At most once a day; off with `common.local.autoClean: false` or `VULCAN_AUTO_CLEAN=off` |

The automatic clean removes items of the project tmp folder (`.agents/tmp`, or the folder `common.local.tmp` names) unchanged for more than a day, browser scratch folders under `.agents/local/` older than an hour, release candidate folders whose version is tagged, and event log rows past the limits of the log. It also covers the older folder `.agents/local/tmp`. It keeps an item that holds a git repository outside `node_modules`, every item of a folder that is itself a repository, and the task output folder of Claude Code. It also keeps a tmp item or release candidate that is or holds a file git tracks, and keeps them when git cannot answer, answers for another folder, or lists nothing. It then writes a stamp of what went. See [the automatic clean](/references/commands/clean#the-automatic-clean).

`guard-git` refuses deleting or force-pushing `develop` or `main`, and `gh pr merge --delete-branch` on a pull request whose head is one of them. It also refuses a command that runs a package fetched by name (`bunx`, `bun x`, `npx`, `npm exec`, `pnpm dlx`, `yarn dlx`, and `bun create`, `npm init` with a name, `pnpm create`, `yarn create` and `bun add -g`, behind `taskset`, `flock`, `runuser`, `parallel`, `su -c`, `script -c` or `find -exec` as well) unless the package is `@venizia/*`, is in `guard.runners.allow`, or the command is the `--no-install` form of bun x for a bin that `node_modules/.bin` holds here or above (rule `V-S-08`; the message says to run `bun node_modules/.bin/<bin>` from the project root). A word in a message, a grep or a heredoc is data, not a command. It denies, with the fix, a blanket stage of more than 50 changed paths and `gh pr create` with no `--base`, and it asks before `git reset --hard`, other force-pushes and `git branch -D` of an unmerged branch. The event log line holds names and short labels, never a message body, a command or a path.

## Session digest

The session-start hook injects what only this session knows into your agent's context. It prints a config problem when the config does not load, and one line telling the agent to keep scratch in `$TMPDIR` and not in the scratchpad the tool offers. It adds the shape card "How to answer the owner", built from the [`owner` block](/references/configuration/#agent-owner). The card is left out when `report.enforce` is `off` or the session has `VULCAN_OWNER_REPLY=off`. When the developer has a [profile](/references/configuration/#the-personal-profile), it adds a short "Working with this person" card. When the local manifest is missing, the digest prints a note: every call that would need a confirmation is denied until you run `bun node_modules/.bin/vulcan project sync`.

It holds no rule text. The rules are the generated block of the committed `AGENTS.md` (`<!-- vulcan:rules:start ... -->`), which `vulcan project sync` writes: the slot choices, the write boundaries `V-W-02`, `V-W-03` and `V-W-06`, where scratch files go, and the rules of `agent.digest.oftenDropped`, one line each with the whole first sentence of the rule, at most 6 KB. Claude Code reads it through `CLAUDE.md`, omp reads `AGENTS.md` itself. The reason is that a long hook output does not reach the model whole.

```text
$ echo '{}' | bun node_modules/@venizia/vulcan/base/hooks/session-start.ts
# VULCAN session

The rules are in AGENTS.md ("Rules that must not be skipped"); the full text is `node_modules/@venizia/vulcan/base/rules.md` and `.agents/rules.md`.

## How to answer the owner
...
```

The rules of the block come from the `agent.digest.oftenDropped` configuration key; run `vulcan project sync` after you change it. The default list contains eleven base rules: `V-P-07`, `V-B-03`, `V-P-05`, `V-P-06`, `V-B-04`, `V-C-02`, `V-C-09`, `V-C-10`, `V-P-08`, `V-B-07`, and `V-B-09`; when they do not all fit in 6 KB, the last ones are left out.

To change which rules appear, define `agent.digest.oftenDropped` in `.configs/vulcan.config.mts`:

```ts
import { defineConfig } from '@venizia/vulcan';

export default defineConfig({
  agent: {
    digest: {
      oftenDropped: ['V-B-03', 'V-P-05', 'V-B-07'],
    },
  },
});
```

## The generated manifest

A project that has a config (`.configs/vulcan.config.*`) and no `.agents/local/vulcan.manifest.json` is a clone that did not run `vulcan project sync`, or was just upgraded. Its hooks cannot tell what the project asked for, so they hold it like a manifest that cannot be read: every ask is a deny, a write outside the project is refused, and a commit message with an agent signature is refused, until `bun node_modules/.bin/vulcan project sync` runs (that command passes the guards). A project with no config at all is not held. The manifest of earlier releases, `.agents/vulcan.manifest.json`, is not read for this.

`.agents/local/vulcan.manifest.json` is generated by `vulcan project sync` from `.configs/vulcan.config.*`: edit the config and run `vulcan project sync`, never the file. No hook watches it. `vulcan project sync` rewrites it from the config, so a hand edit is lost at the next run, and `vulcan project doctor` (the `manifest` check) fails a manifest that is stale or edited by hand. Run `vulcan project doctor` in CI, or in your project's own pre-commit hook if it has one.

VULCAN's own CI runs `vulcan project sync` and then fails when the committed descriptor differs from what sync wrote (`git diff --exit-code -- .agents/atlas.manifest.json`), and its pre-commit hook runs `vulcan project doctor`.

## guard-git

Beyond what is below, a plain `git push` asks for a branch the project lists in `guard.git.askPush` (names, `*` for any run of characters; for example `['develop', 'main', 'release/*']`). It is read from the manifest like the commands of `guard-writes`, found in compound commands too, and applies to `git push origin develop`, `git push origin HEAD:release/1.2` and a bare `git push` from a listed branch. A force-push or a delete of `develop` or `main` is still denied, once, not also asked about. By default nothing is listed and a push that is not forced and deletes nothing passes.

The guards that read a command (`guard-git`, `guard-outside`) look past the wrappers `sudo`, `doas`, `env`, `nice`, `ionice`, `nohup`, `setsid`, `exec`, `command`, `time`, `timeout`, `watch`, `stdbuf` and `xargs`, and past each one's own options with the right meaning for that wrapper: `-n` takes a value for `nice` and `xargs` and is a switch for `sudo`, `-E` is a switch for `sudo` and takes a value for `xargs`, `timeout 5` takes a duration. So `sudo -E git push -f origin main`, `timeout 5 git push -f origin main` and `env -i git push -f origin main` are read as the `git` push they are. `env -S "..."` and `env --split-string=...` (any unique prefix of the long option, as getopt reads it) carry a whole command line in one word. The guards split the value the way `env` does - blanks separate, quotes group, `\_` separates, `\c` ends the string, `;`, `|` and `$(...)` mean nothing - and read `env` followed by those words and the words after the value as one command, so `env`'s own options inside the value apply and `env -S "git push -f origin main"` is denied like the plain command. Only the first `-S` of a command counts, because it holds the rest of the line. `--` ends a wrapper's options.

**Quoting the guards read.** Single quotes, double quotes (a backslash escapes only `$`, a backtick, `"`, `\` and a newline), backslashes, ANSI-C quotes `$'...'` (`\n`, `\t`, octal `\nnn`, `\xHH`, `\uHHHH`, `\UHHHHHHHH`, `\cX`; a NUL ends the string) and `$"..."`, so `$'git' push -f origin main` and `env -S $'git push -f origin main'` are read as the commands they are. **What they do not read: a variable.** `$VAR`, `${VAR}` and `${VAR:-git}` are not expanded: a static parser cannot know a variable's value. A command whose program is a variable or a substitution (`$cmd`, `"$@"`, `$(tool) push`, `eval "$(tool env)"`) asks in `guard-git` and `guard-outside` (`guard-writes` matches only the commands of its table); a variable in an argument does not. A variable anywhere in the program word counts (`$k/deploy.yaml`: the shell splits `$k` at its blanks, so its first word is the program), `$HOME/` included, because the same line can set it. The guards are drift guards, not a security boundary (an action of class C still needs the owner's own words, `V-W-06`).

**Comments, arithmetic and heredocs.** The parser reads a line once, left to right, the way bash does, and keeps its quote state across lines. A `#` at the start of a word, outside quotes, starts a comment that ends at the newline; `$#`, `${#x}`, `a#b`, `a\ #b` and a `#` right after an expansion (`$((1))#x`, `$(cmd)#x`) are not comments. A `<<` is a heredoc only outside quotes, comments and arithmetic, so `$((1 << 2))`, `(( x << 2 ))` and `$[1 << 2]` are shifts, and a `<<` inside a quoted string that spans lines is text. A heredoc body starts at the next newline and ends at the line that is exactly its delimiter (`<<-` strips leading tabs first; blanks around the delimiter make another line; the delimiter may be quoted or escaped, and any word works); several heredocs on one line read their bodies in order. In a body whose delimiter is not quoted, a backslash-newline joins two lines. A body whose delimiter is not quoted still runs its `$(...)` and backtick substitutions, so those are read as commands. A body whose delimiter never comes is data up to the end of the line, as bash reads it, and the line is denied; `guard-git` also reads its lines as commands and asks about what it would deny or ask.

**Other forms.** The `)` of a `case` pattern inside `$(...)`, `<(...)` or backticks does not close the substitution. An escaped backtick inside backticks is a substitution of its own. `>(...)` is read like `<(...)`: a word, its text commands of their own. `coproc [NAME]`, `function NAME` and `builtin` are read past to the command they run, and the code `trap` sets (`trap 'cmd' EXIT`) is read as commands; `trap -p`, `trap - INT` and a lone signal set no code. A descriptor number before a redirection (`0<<EOF`, `2>file`) is not a word.

**What it cannot follow is denied.** A quote, `$(...)`, `${...}` or arithmetic that never closes, a `<<` with no delimiter word, a `((` that bash reads again as subshells, or nesting past 64 levels makes the line uncertain. `guard-git` and `guard-outside` deny an uncertain line, the same way they deny a line over the budget: the agent can write it again, so a person is not asked, and the reason says how. `guard-writes` checks what the parser read.

**The budget.** The parser reads at most 2,000 commands, 20,000 words and 100,000 characters of one line (the characters of nested texts count together), and nests at most four levels (`sh -c`, `eval`, `watch`, `$(...)`, `env -S`). A line past a limit, or one with a command left unread at the depth limit, is not allowed by silence: `guard-git` and `guard-outside` deny it (`guard-writes` checks what the parser read). The cost of reading a line is linear in its length, and a parse that fails for any reason (a stack or memory limit) reads nothing and is denied, instead of crashing the hook and letting the call pass.

The `guard-git` hook reads the command with a shell parser (quotes, `&&`, `;`, `$(...)`, `sh -c`, `git -C <dir>`), not with substring matching, so `git commit -m "never push --force"` and `echo git branch -D develop` pass.

| Command | Answer |
|---|---|
| `git branch -D develop` (or `main`, `-d`, `--delete`) | deny |
| `git push origin --delete develop`, `git push origin :main` | deny |
| `git push --force origin develop` | deny |
| `gh pr merge <pr> --delete-branch` when `gh pr view` reports the head branch as `develop` or `main` | deny |
| `gh pr create` with no `--base` (`--base <branch>`, `--base=<branch>`, `-B <branch>` and `--help` pass) | deny, with the fix: pass `--base` |
| `git reset --hard` | ask |
| `git push --force` of another branch | ask |
| `git branch -D <branch>` when the branch is not merged into the current one | ask |
| `git add -A`, `git add --all`, `git add .`, `git add -u`, `git commit -a` past 50 paths | deny, naming the count, with the fix: name the files |

The force-push row also covers `-f`, `+develop`, `--force-with-lease` to `develop` or `main`, and no refspec while on one of them. The blanket stage row applies when the command would stage more than 50 changed paths (`-u` and `-a` count tracked files only).

A denial the agent can repair itself carries its fix (`pass --base`, `name the files`, a literal path), and the hook prints it as `Write it again: ...` instead of handing the command to the owner; a denial only the owner can lift (a protected branch, a force-push of `develop`) still says to hand it over. Only what needs a person asks: a plain force-push, `git reset --hard`, a force-delete of an unmerged branch, a push to a branch the project lists in `guard.git.askPush`, `git push --mirror`, and a hook input or an install that is broken.

The blanket stage denial exists because a formatter run followed by `git add -A` once committed 152 files nobody meant to stage. It reads `git status --porcelain --untracked-files=all`, one line per file (the default status prints a new folder as one line, which would undercount what `git add -A` takes), and refuses only past 50 paths: on this repository's develop the median commit touches 7 files and 2.2% touch more than 50, so a small change is never asked about. A stage of named paths (`git add src/a.ts`), `git add -p` and a status that cannot be read pass; a command that changes directory first (`cd x && git add -A`) is checked in the folder the session started in.

`git push -fu`, `git branch -m develop x`, `git update-ref -d refs/heads/develop` and `git push --mirror` are read too. A heredoc body (a commit message passed with `<<'EOF'`) is data and is not read as commands; a body fed to a shell (`bash <<EOF`) is a script and is read as commands.

The branch checks run read-only `git` and `gh` queries with a five-second limit. A `git` query runs inert: the repository's `core.fsmonitor`, `core.hooksPath`, `core.sshCommand` and `core.pager` are set to values that name no program, no optional lock is taken, and `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE` are dropped from its environment. At most four run for one command line; a query that fails or times out lets the command pass. Input the hook cannot read asks ("the hook input could not be read"), since nothing was checked. A hook that crashes or times out asks, for a command that names `git` or `gh` (see [How the hooks fail](#how-the-hooks-fail)). `VULCAN_GUARDS=off` in the environment switches the guard off for a session; it is read before any module is loaded, so it still works when an install is broken and the guard cannot start.

### What the guards are, and are not

The guards that read a command line stop **accidental and drifting commands**: an agent that force-pushes `develop` because a flag looked right, or writes outside the project because a path was relative. They are not a sandbox and not a security boundary: the agent runs as the same user that owns the settings files, the manifest and the installed package, so it can change them with a program no command line shows. The hard boundary is the owner's: the immutable flag on those files (`chattr +i` on Linux, `chflags uchg` on macOS) or an operating-system sandbox around the session. A shell is a language no hand-written parser reads completely, and each independent review of this one has found another spelling that hides a command; every one found so far is fixed and kept below as a test. What stays out of reach of a static parser is stated, not promised away: the value of a variable or of a command built at run time (a program named that way asks, an argument does not), an alias, a script file that holds the push. Anything that must not happen by any route belongs in the permission settings (`permissions.deny`, the `read-only` slot of `V-W-01`) or in the remote's branch protection, not in a guard.

When a guard cannot read a line in full (it is over a limit above), it asks; `guard-writes` is the exception and checks what was read. When the guard process cannot answer (it crashed, ran out of memory, or passed 30 seconds), the wrapper in `settings.json` denies the call, bar a repair line; see [How the hooks fail](#how-the-hooks-fail).

**Every bypass found so far.** Each row is a way to hide `git push -f origin main` from `guard-git`; each is denied today and is a test in `guard-regressions.test.ts`.

| ID | Found in | Spelling | What the parser missed |
|---|---|---|---|
| E-1 | #409 | `env --split "git push -f origin main"` | a long option shortened to a prefix |
| E-2 | #409 | `env -S "-u X git push -f origin main"` | `env`'s own options inside the `-S` value |
| E-3 | #409 | `env -S "-S 'git push -f origin main'"` | a nested `-S` |
| E-4 | #409 | `env -S 'git\_push\_-f\_origin\_main'` | `\_` separates words in an `-S` value |
| E-5 | #409 | `env -S "git push -f origin main\c trailing"` | `\c` ends an `-S` value |
| E-6 | #409 | `env` followed by `-S env` 110 times, then the push | a parse that took minutes and gigabytes; now linear |
| Q-1 | #412 | `$'git' push -f origin main` | ANSI-C quoting |
| Q-2 | #412 | `env -S $'git push -f origin main'` | ANSI-C quoting inside `-S` |
| Q-3 | #412 | `sh -c $'git push -f origin main'` | ANSI-C quoting inside a script |
| B-1 | #414 | `env -S "-u '\c' git push -f origin main"` | `\c` is plain text inside single quotes |
| B-2 | #414 | `env -S "-u 'x\_y'z git push -f origin main"` | `\_` is plain text inside single quotes |
| B-3 | #414 | `echo $'\c'; git push -f origin main` | `\c` took the closing quote |
| B-4 | #414 | `echo $'\c\\'; git push -f origin main` | `\c\\` took the closing quote |
| B-5 | #414 | `xargs --eof git push -f origin main` | `--eof` takes its value only with `=` |
| B-6 | #414 | `xargs --max-lines git push -f origin main` | `--max-lines` takes its value only with `=` |
| B-7 | #414 | `"gi\<newline>t" push -f origin main` | a backslash before a newline in double quotes |
| B-8 | #414 | `gi\<newline>t push -f origin main` | a backslash before a newline joins the lines |
| B-9 | #414 | `git \<newline> push -f origin main` | the same, between words |
| B-10 | #414 | `echo '<<EOF'`, a newline, then the push | a `<<` inside quotes is not a heredoc |
| B-11 | #414 | `cat <<< word`, a newline, then the push | `<<<` is a here-string, not a heredoc |
| B-12 | #414 | `echo "$(echo ')'; git push -f origin main)"` | a `)` inside quotes does not close `$(` |
| B-13 | #414 | `watch -n 1 'git push -f origin main'` | `watch` hands its words to a shell |
| S-1 | review | `bash <<< "git push -f origin main"` | a here-string is the script of a shell that reads its standard input |
| S-2 | review | `printf 'git push -f origin main\n' \| sh` | what `echo` or `printf` prints into a shell is its script, one word a line |
| S-3 | review | `cat <<'EOF' \| sh`, the push, `EOF` | the heredoc body of a `cat` that feeds a shell is its script |
| S-4 | review | `echo -e 'ls\ngit push -f origin main' \| bash` | a `\n` in what `echo` prints is a line break |
| S-5 | review | `find . -name x -exec git push -f origin main \;` | `find` runs the words after `-exec`, `-execdir`, `-ok` and `-okdir` |
| S-6 | review | `find . -execdir sh -c 'git push -f origin main' \;` | the command `find` runs is read like any other, a `sh -c` too |
| S-7 | review | `gh api -X DELETE repos/o/r/git/refs/heads/main` | deleting a protected branch through the API is a deny, as `git push --delete` is |
| S-8 | review | `gh api --method=DELETE /repos/o/r/git/refs/heads/develop` | the same, with the long option and a leading `/` |
| S-9 | attack review | `echo git push --force origin main \| bash` | `echo` joins its words with spaces, so the unquoted form is the same line as the quoted one |
| S-10 | attack review | `printf '%s ' git push -f origin main \| sh` | the first word of `printf` is its format; each `%s` is filled from the words after it |
| S-11 | attack review | `echo -n git push -f origin main \| sh` | the options of `echo` are not part of the text |
| S-12 | attack review | `find . -name x -exec git push -f origin main +` | `find` ends the command with `+` as well as `;` |
| S-13 to S-19 | attack review | `gh api -X delete ...` and other spellings of the endpoint | every form of the endpoint GitHub accepts is read the same way |

S-13 to S-19 are `gh api -X delete ...`, a full `https://api.github.com/...` URL, a trailing `/`, a `?query`, a leading `//`, `heads%2Fmain` and `ma%69n`.

Three more ways to make a guard fail are closed the same way: about 700,000 substitutions in one word overflowed the stack and crashed the hook, a megabyte through an `env -S` and `eval` chain took seconds and gigabytes, and a line of many `gh pr merge` commands ran one process each. Each is now refused.

## guard-outside

Everything an agent creates lives under the project's `.agents/local/` (`V-B-08`); scratch goes in `.agents/tmp/<task>/` (or in the folder `common.local.tmp` names), never in `/tmp` or the home folder, and the ask names that place. The `guard-outside` hook asks when a tool call would create something outside the project root. It reads redirects (`>`, `>>`, `2>`, `&>`, and `>&file` and `<>`, while `>&2` and `>&-` name no file), `mkdir`, `touch`, `cp`, `mv`, `install`, `ln`, `rsync`, `tee`, `dd of=`, `curl -o`, `wget -O`/`-P`, `git clone`, `git worktree add` and `mktemp`, and the `Write`, `Edit`, `MultiEdit` and `NotebookEdit` tools. A `~` is the home folder, `~+` the working folder and `~name` the home of that user, read from the password file; a name it does not list and `~-` stay a plain path, as bash leaves an unknown `~name`. A relative path is taken from the call's working directory, and `$PWD` or `${PWD}` in a path is that same folder (after a `cd`, the new one), so `$PWD/../x` is judged by where it lands. `git -C` moves a relative path but not `$PWD`, and when the host sends no working directory `$PWD` is the hook's own. A `..` after a symlink goes where the link points, as the operating system opens it (`link/../x` is in the parent of the link's target, not in the parent of the link), also after a `cd` into a link. A symlink that leaves the project counts as outside. An option value counts attached or apart (`-t/etc`, `-vt /etc`, `curl -sLo/etc/x`), and an option that takes a value, put after the destination, is not the destination (`cp a /etc/x -S .bak`, `rsync src /etc/x --exclude y`); an option the table does not know, put after the destination, makes the word before it a destination too (`cp a /etc/x --sparse never`). A long option may be written short, down to a unique prefix, as getopt reads it (`wget --output-doc`, `cp --t /etc a`). Literal assignments of the same line are worked out first: `S=.agents/tmp/x; ... > $S/a`, `export X=dir`, a value built from earlier ones (`T=$S/b`) and the variable of a `for i in 1 2; do ... > f$i.log; done` loop, checked for each of its values; only plain literal values count, and a value that points outside the project is judged by where it lands. A write to a word it still cannot work out (`> $f`, `&>$fd`, `>&$fd`, `> *.log`, `> $(mktemp)`) is denied, since the file may be outside the project and the agent can write the call again with a literal path - unless the folder in front of the unknown part is known and outside it: `> /etc/$X`, `> ~/.ssh/key$N`, `cd /etc && cmd > $f` and `cp a /etc/$X` land in a folder outside the project whatever the rest expands to, so they count as a path outside the project (a write into the agent tool scratchpad folder included). A word with a `$` that is a character to the shell, because the line quoted or escaped it or nothing that starts an expansion follows it (`'$S'`, `\$S`, `"$"S`, `$\S`) and a variable with an operator (`${S/a/..}`, `${S#x}`, `${!S}`) are not worked out either, in a target, an assignment, a loop list or a `cd`. A variable the line sets more than once, reads into (`read f`, `printf -v f`), sets through `eval`, or uses after its loop, and a folder that starts with an unknown variable (`$D/x`), stay unknown. A write, a `cd` or a `~+` that reads a name the line sets anywhere (`=`, `+=`, `for`, `read`, `export`) is denied unless the line set it once, to a plain literal, before that use or it is the variable of a followed `for` loop: what the shell holds there is not what the environment holds. A relative path after a `cd` the guard cannot work out (`cd $UNSET`, `cd "$(git rev-parse --show-toplevel)"`, a `cd` in a pipeline or to a loop variable) is denied, because the folder it is written in is not known: write the path absolute, or `cd` to a literal folder first. A `cd` to a variable the line set is worked out. A `cd` to a name that does not start with `./`, `../` or `/` is not worked out while `CDPATH` is set in the hook's environment or named anywhere on the line (`CDPATH=.. cd x`, `export CDPATH=..`), because bash looks for the name in the folders of `CDPATH` first; `cd ./x` and `cd /abs` are. A hard link (`ln`, `cp -l`, by any option or unique prefix) is judged by the file it points at, read from the folder the command runs in: a source outside the project is denied (copy the file in, or make a symbolic link), because a hard link looks like a file of the project on every later call. A symbolic link (`ln -s`, `cp -s`) may point outside: once it exists, a path through it is followed like any other. On the line that makes it, the guard cannot follow it, so a later path at or through its name, a `cd` to or through it, a `git -C` folder through it, and a `cp`, `mv`, `rsync`, `install` or `ln` that reads it (a copy or a move carries a relative link somewhere else) are not followed and are denied. The same holds when the name is made by a loop variable (each value is read), and, when a link is made under a name the guard cannot work out, in a nested shell or through `xargs` or `find`, for every path after it. The name an `ln` makes is its own: `ln -sf a b; ln -sf c b` passes. A link an earlier call left on disk is followed too: a path that goes through it to a link this line makes is not followed, and a link that points at nothing yet, in the middle of a path, is where the line may make what it needs, so both are denied. A dangling link is also unread at the last name of a path, and at the folder a command writes into. A link is kept under the name the system sees (the real path of the part that exists), so a link made through a link already on disk is found by either name. What a `mv`, a `cp` that copies links (`-a`, `-P`, `-d`, `-r`, `-R`), an `rsync -l` or `-a`, or a `tar x -C` puts at a new name may be a link, so a later path at or through that name is not followed and is denied. Coreutils `link` and `busybox ln` are read like `ln`.A path under `/proc` or `/dev/fd`, which names the hook's own process and not the shell, is denied, and so is a path through more than 40 links. It follows `cd` and `git -C`, and reads `sh -c`, `eval`, `xargs` and `sudo`/`env` wrappers. It is a guard against drift, not a sandbox: a path it cannot work out (an unset variable, a glob, a command substitution) passes. Writers it does not read are a known limit (issue #997): `sed -i`, `perl -pi`, `truncate`, `tar` and `unzip` into another folder and the links an archive holds, `git checkout` of a tracked link, and what a script writes with `fs`, `os.link` or `os.symlink` (a hard link made by a script persists like one made by `ln`).

Stores that a package manager, a runtime or the agent tool manage themselves are allowed: the bun, npm, pnpm and yarn cache folders, `$XDG_RUNTIME_DIR` (lock files) and the agent tool's `projects/*/memory/` folders. A folder that holds programs on `PATH` (`~/.bun/bin`) or a file git or a shell runs (`~/.gitconfig`, `~/.config/git/`) is not allowed. Add others with `guard.toolOwnedPaths` in the [project config](/references/configuration/#guard). Pointing `TMPDIR` or `mktemp` at the system temp directory is not allowed; a gate script that needs a temp directory sets `TMPDIR` to `.agents/tmp/`. `VULCAN_GUARDS=off` switches the guard off for a session.

The scratchpad folder an agent tool offers a session is under the system temp directory (Claude Code: `/tmp/claude-<uid>/<project>/<session>/scratchpad`), so the hook **denies** a write into it instead of asking. The answer names `V-B-08`, says nothing was written and points to `.agents/tmp/<task>/`. A call that also touches another outside path is denied as a whole. A project that lists the folder in `guard.toolOwnedPaths` keeps allowing it.

`guard.outside: 'deny'` in the [project config](/references/configuration/#guard) makes every outside write a deny, not only the scratchpad: the answer names `V-B-08` and each path, says nothing was written and points to `.agents/tmp/<task>/` and `guard.toolOwnedPaths`. The default is `ask`, and `deny` for a project with the `venizia` pack. The hook reads `outside` and `toolOwnedPaths` from the manifest, so run `vulcan project sync` after you change them; a config the installed `vulcan` cannot parse changes nothing here. Use `deny` where the agent runs in an auto mode: an ask can be approved there without the owner seeing it. It changes what the agent sees on Claude Code, Antigravity, and omp and pi, which can ask. On Codex and Cursor an ask is already printed as a deny (the hook tests hold both), so nothing changes there. A hook that crashes or times out still asks, and so does a manifest that is corrupt (one line on stderr says so). Changing `outside` takes two steps, a config edit and then `vulcan project sync`, which writes the manifest. The owner takes both: `guard-outside` denies an agent's write to the manifest and the config (see [the files the guards protect](#the-files-the-guards-protect)), and the launch environment can hold `outside` where the manifest cannot be trusted (see below). The guard reads the same calls in both modes. A part of a call it cannot read - a program named by a variable, a line it cannot follow to its end, a write to a word whose folder it cannot work out, a path under `/proc` or through too many links - is denied in both modes and is never asked: the agent can write the call again, so a person is not stopped for it. The reason says what could not be read and how to write it again: a literal path in every redirect, the folder assigned on the same line, or the script in a file under `.agents/tmp/<task>/` run by its literal path, whose own redirects are literal paths inside the project too (the guard does not read the script). A line that also holds a path it did read outside the project says both. `deny` is a drift guard, not a boundary: an agent that can edit `.configs/vulcan.config.*` can change it, as it can `guard.toolOwnedPaths`.

`guard.asks: 'deny'` is the same choice for every guard. Each answer that would ask a person becomes a deny with the same reason and one added line: "This project denies every call that would need a human to confirm it (guard.asks: deny). Nothing was run: hand this to the owner." That covers the commands of the `guard-writes` table and of `guard.writes.commands` (`V-W-02`, `V-W-03`), a push to a branch of `guard.git.askPush`, `git push --mirror`, `git reset --hard`, a force-push to a branch that is not protected, a force-delete of a branch that is not merged, a write outside the project, a hook input that could not be read, and a hook that crashed or timed out. The omp and pi extension, Antigravity and Codex run the same scripts and follow it. The default is `ask`. Use `deny` where the agent runs in an auto mode: a hook's ask was approved there with no person answering, in a real session. A deny the guards already give (a force-push to a protected branch, a line a guard cannot read) does not change. `outside` stays as the narrower key for `guard-outside` alone. Like `outside`, `asks` is read from the manifest, so run `vulcan project sync` after you change it.

**The owner's choice lives in the launch environment.** `VULCAN_GUARD_ASKS=deny` and `VULCAN_GUARD_OUTSIDE=deny` hold the same two choices from outside the project, where an agent cannot write in its session. The effective value is the strictest of the environment and the manifest: `deny` from either wins, and the manifest cannot loosen what the environment holds. Where the environment holds either variable at `deny`, the manifest's `guard.toolOwnedPaths` and `guard.runners.allow` are ignored too, because a store such as `/home/**` listed there would open every write outside the project; the built-in tool-owned stores stay. Every hook runs with `bun --no-env-file --config=/dev/null`, because bun reads `.env` and `bunfig.toml` from the working directory, and a `VULCAN_GUARDS=off` written to `.env` or a `preload` written to `bunfig.toml` would switch a guard off. Only the exact word `deny` counts. Set the variable in the shell that starts the agent: `VULCAN_GUARD_ASKS=deny claude`, `VULCAN_GUARD_ASKS=deny codex`, `VULCAN_GUARD_ASKS=deny omp` (or `pi`), or an `export` in the profile of that shell. Never set it in `.claude/settings.json` or `.claude/settings.local.json` of the project: those are project files, and an agent that could edit them could unset it (guard-outside denies the write, but the owner's choice should not depend on that). The `env` key of the user-level `~/.claude/settings.json`, outside the project, is also read by Claude Code; whether a hook sees a variable set there is not checked here, so confirm it with a call that asks (`git reset --hard` in a scratch repository) before you rely on it. A manifest that exists and cannot be read (a merge conflict, a half-written file) holds every ask too, and the answer says to run `vulcan project sync`.

**What the project's own settings can and cannot do.** `guard.asks` and `guard.outside` are a drift guard, not a boundary. They keep an agent that is working normally from running what a human should confirm; they do not stop an agent that sets out to undo them. `guard-outside` closes the plain ways to do that by denying a write to the files the guards read their policy from, and the launch environment cannot be reached from a session at all. A script an agent writes in an interpreter (`python`, `node`), `git apply`, `patch` and an editor that writes through a plug-in are not read: see [known limits](https://github.com/VENIZIA-AI/vulcan/issues/997).

### The files the guards protect

`guard-outside` **denies** a write to any of these files, whatever `guard.outside`, `guard.asks` or `guard.toolOwnedPaths` say, because an agent that can write one can switch a guard off:

- `.agents/local/vulcan.manifest.json`
- `.configs/vulcan.config.*`, everything under `.configs/vulcan/` (the modules of a split config), and every other file under `.configs/` the config imports, directly or through another module: `vulcan project sync` reads the imports with the TypeScript pre-processor (never running the config) and records them in the local manifest as `guard.configModules`, by their path and by the real path of a link, so a module added later is protected once `sync` has run. An alias of the root `tsconfig.json` `paths` or `package.json` `imports` is followed. A module outside `.configs/` is not protected: `vulcan project sync` and `vulcan project doctor` (`config-modules`) warn about it; keep the config's modules under `.configs/vulcan/`
- `.claude/settings.json` and `.claude/settings.local.json`
- `.codex/hooks.json`, `.agents/hooks.json`, `.omp/hooks/pre/vulcan-guards.ts` and `.pi/extensions/vulcan-guards.ts`, the files `vulcan project sync` writes for Codex, Antigravity, omp and pi
- `node_modules/@venizia/vulcan` and everything under it (the hooks themselves)
- Bun's own copy of that package, `node_modules/.bun/@venizia+vulcan@*` and everything under it, which the link in `node_modules/@venizia/vulcan` points to; where the link leads to another copy under `node_modules`, that copy and the folders above it are held the same way. A link to a source folder of a workspace (this repository links the package to `packages/cli`) is the project's own code and is not held, only the link path is
- `node_modules/.bin/vulcan`, the bin the owner runs with `bun node_modules/.bin/vulcan project sync`; `node_modules/.bun` and `node_modules/.bin` cannot be the destination of a move, a recursive copy, an `rsync`, a link or an extraction either

It reads these forms, for every path that names one, through a link, an absolute path, a `./` or a `..`: the file tools (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`) and, in a Bash call, a redirect, `tee`, `cp`, `mv` (onto the file, and away from it), `install`, `ln`, `dd of=`, `rm`, `unlink`, `rmdir`, `shred`, `truncate`, `sed -i`, `perl -i`, and `git rm`, `git mv`, `git restore` and `git checkout`. Removing or moving a folder that holds one (`rm -rf .claude`) is denied too, but `rm -rf node_modules` is not: it leaves the guards missing, and every call is blocked until `bun install`. A read of one (`cat`, `grep`, `sed -n`) is not touched, and neither are `bun install` and `bun node_modules/.bin/vulcan project sync`, which are programs and not writes the guard reads. The answer says the owner changes these files, by hand or through `vulcan project sync`.

Four more ways to reach one are read:

- **A name put into its folder.** `cp`, `mv`, `install`, `ln` and `rsync` write each source at `<destination>/<its name>`, whether the destination is a folder yet or not, so `cp y/settings.json .claude/`, `cp -t .agents/local f` and `install -t .claude settings.json` are denied. A source whose name is not known (a variable, a pattern, `dir/.`, `dir/..`, `rsync dir/`), a destination taken as a file (`cp -T`, `ln -n`) and every extraction (`tar -C`, `unzip -d`, or the current folder when there is no `-C` or `-d`) write into the folder under unknown names: that is denied when the folder holds a protected file, sits under the installed package, or is the project root. So `tar xf a.tar` at the project root is denied, and `tar xf a.tar -C dist` is not. The folders above the installed package count too: `node_modules` and `node_modules/@venizia` cannot be the destination of a move, a recursive copy, an `rsync`, a link or an extraction, nor named as the thing copied in (`cp -r evil/@venizia node_modules`), because that replaces the guards; removing them (`rm -rf node_modules`) and copying a file into `node_modules` still pass. `find` with `-exec` of `mv`, `cp`, `tee`, `dd`, `ln`, `install`, `rsync`, `truncate`, `shred`, or `sed -i` and `perl -i`, is read like `-delete`.
- **A pattern.** `rm -rf .agents/local/*`, `rm .claude/settings.*`, `rm -rf .*`, `sed -i ... .claude/*.json` are denied when the pattern can match a protected file or a folder that holds one. A name that starts with a dot is matched only by a pattern that starts with a dot, as the shell does, so `rm -rf *` is not denied. The installed package is left out, as for `rm -rf node_modules`.
- **A delete of many.** `find <folder> -delete` and `find <folder> -exec rm ...` are denied when the folder holds a protected file or is the root, unless a `-name` pattern that cannot match a protected file (`-name '*.log'`) is the whole filter. A `-name` that matches the name of a module the manifest lists (`find .configs -name claude.mts -delete`) is denied too. `git clean` with `-x` or `-X` (the files git ignores, which is what `.claude/settings.local.json` is) is denied at the root, on a folder that holds one, or with no path; `-n` and a plain `git clean -fd` are not.
- **An edit, an extraction, a git init as a write.** `sed -i`, `perl -pi` and `truncate` outside the project ask like a redirect (the script word of `sed -i` and `perl -e` is not a file), and so do `tar -C`, `tar -f` of a new archive, `unzip -d`, `git init <dir>` and `git -C <dir> init`.
- **A `vulcan` command that writes the config.** `vulcan config format` without `--check`, `vulcan config codemod ... --write` and `vulcan migrate apply` (through `bun`, `node` or `bunx`, or as `vulcan`) write `.configs/vulcan.config.mts` and its modules, and `vulcan check layout --write-baseline` writes `.configs/vulcan/layout/baseline.json` (it accepts every finding there is), so they are denied like a redirect to the file; `check layout --prune-baseline` only drops entries and stays allowed; `config format --check`, the codemod without `--write` and `--list` write nothing and stay allowed. The owner runs the writing forms. A `@<version>` after the program name (`bunx @venizia/vulcan@0.5.0-8 config format`) does not hide it. Known limit: running the source file (`bun node_modules/@venizia/vulcan/src/entry/cli.ts config format`) is not recognised; it is a deliberate workaround, and the guards are not a sandbox.

The guards deny an agent's edit of `.configs/vulcan.config.*` and of its modules by a tool or a command they read, in a project that has them. The owner edits the config and runs `vulcan project sync`; `VULCAN_GUARDS=off` in the launch environment switches the guards off for a session that has to. `vulcan project sync` refuses a config whose `agent.claude.settings.env` sets any `VULCAN_GUARD*` variable, because that would write the owner's choice into a project file, and one that sets `BUN_OPTIONS`, `NODE_OPTIONS`, a `BUN_CONFIG_*` or a `BUN_INSPECT*` variable, for the reason in [the loader variables](#the-loader-variables-the-hooks-remove); the config itself (`.configs/vulcan.config.mts` and everything it imports) runs when the owner runs `vulcan project sync` and is part of what the owner controls. A protected path is compared without regard to case, so `.claude/Settings.local.json` is held on a case-insensitive file system.

### The loader variables the hooks remove

`--no-env-file --config=/dev/null` keeps a `.env` and a `bunfig.toml` out of a hook, but bun also reads its options from the environment, and the environment of a hook is the environment of the session. `BUN_OPTIONS=--preload=./x.ts` runs `./x.ts` before the guard does: measured on bun 1.4.4, it still runs under both flags, and it is the only variable proven to. `NODE_OPTIONS` and the `BUN_CONFIG_*` variables had no effect there; they are removed as a precaution, because bun reads its configuration from them, and so is every `BUN_INSPECT*` variable, which points bun's inspector at a debugger.

Every hook command of Claude Code, Codex and Antigravity starts by unsetting `BUN_OPTIONS`, `NODE_OPTIONS`, every `BUN_CONFIG_*` name and every `BUN_INSPECT*` name, so the guard and the `bun` that reads the manifest in a crash answer inherit none of them. The extension for omp and pi starts the guards with a copy of its environment without them. The commands the agent runs are not changed: only the hooks start without them. Where a project sets one of the names in `agent.claude.settings.env`, `vulcan project sync` refuses the config, because Claude Code gives that `env` to every hook.

The hooks that only record events run with the same flags and the same unset. Not covered: `PATH` and `NODE_PATH`, and any other variable bun or node reads. A variable set outside the project, in the shell that starts the agent or in `~/.claude/settings.json`, is removed at the hook all the same, but nothing refuses it where it is set.

### The package manager and the guard package

The `vulcan` command the owner runs (`vulcan project sync`, `vulcan project doctor`) comes from `node_modules/@venizia/vulcan`, so whatever puts another package there runs when the owner next uses it. `bun add @venizia/vulcan@file:./evil` does it in one command. `guard-git` reads the command (rule `V-S-05`) of `bun`, `npm`, `pnpm` and `yarn`, and denies:

- `add`, `install`, `update`, `link` of `@venizia/vulcan` with a source that is not a registry version, range or tag (`file:`, `link:`, `workspace:`, a path, a URL, a git ref, an `npm:` alias), and `link` or `patch` of it at all, including `bun patch node_modules/@venizia/vulcan` and `bun patch --commit <path>` into the installed copy or Bun's store copy.
- A folder given to an install (`bun add ./evil`) that holds a package of that name or has no `package.json` to read. The folder is read where the command runs, so `cd sub && bun add ../evil`, `bun --cwd sub add ...`, `npm --prefix sub install ...` and a flag before the verb (`pnpm -r add ...`) are read the same way.
- `--registry`, `--cache-dir` or `--config`, and `BUN_CONFIG_REGISTRY`, `npm_config_registry` or `NPM_CONFIG_REGISTRY`, on an install: they decide where the package comes from.

`bun add @venizia/vulcan@^0.5.0`, `bun add left-pad`, `bun install`, `bun remove` and `bun update` pass.

This is a first line, not a boundary. Not read: an edit of `package.json` (the dependency spec, `overrides`, `resolutions`, `patchedDependencies`, `workspaces`, a `catalog:`), `bunfig.toml`, `.npmrc` and the lockfiles, by a file tool or a shell redirect; an archive, URL or git ref given to an install, whose package name cannot be read; and a `bun install` that the owner runs afterwards. **Install scripts** (`preinstall`, `postinstall`, `prepare`) that an agent adds to a `package.json` and then triggers with `bun install` run arbitrary code, and can write into `node_modules`, the guard package included: the guards read commands, not what a script does.

### What the guards do not stop

These guards stop an agent that is working normally from doing what a person should confirm. They do not stop one that sets out to get around them. What is not read, so what an agent can still do:

- **A `package.json` swap plus `bun install`.** `package.json` is not protected, so an agent can point `@venizia/vulcan` at another package and run `bun install`, which replaces the hooks.
- **Writes from an interpreter.** A script run by `python`, `node`, `bun`, `deno`, `ruby`, `perl` or `php` writes with its own calls (`os.rename`, `fs.writeFileSync`, `os.symlink`); the guard reads the command, not the script. An inline one (`python3 -c '...'`, `node -e '...'`) writes anywhere on every agent, and Antigravity's `run_workflow` is the same Python behind a tool of its own ([#1362](https://github.com/VENIZIA-AI/vulcan/issues/1362)).
- **Git restores of a whole tree or by pattern.** `git checkout .`, `git restore :/`, a glob, `git stash pop`, `git apply`, `git am`, `git merge` and `git pull` can bring back an older manifest or settings file; only a path named on the line is judged.
- **Other ways to copy or delete.** A hard-link copy, `xargs rm`, `awk -i inplace`, and `patch`. Not followed: a link inside an archive that `tar` or `unzip` extracts and a later write through it, a tracked link that `git checkout` places and a later write through it, and a pattern whose folder is a variable.
- **Other files Claude Code reads.** `.mcp.json`, `.claude/agents`, `.claude/skills`, `.claude/commands`, plug-in folders and any other file of Claude Code's own configuration are not in the protected list.
- **A few forms of a line.** BSD `xargs -J` in `guard-git`, `guard-runner` and the package-swap rule; and what `TMPDIR+=` appends, which is judged on its own and not after the earlier value.
- **Tools the guards were never shown.** omp and Codex cover only the tools they name: the omp extension lets through every tool but `bash`, `write` and `edit`, and Codex's hook is matched on `Bash` and `apply_patch` only. Which other tools either agent has was never listed (omp has no payloads here, Codex is not installed), so a tool of theirs that writes and is not one of those is not guarded. Antigravity asks about a tool it has not seen; omp and Codex do not yet.
- **A manifest with `guard.writes.commands` removed.** The manifest can add commands the write guard asks about, and nothing notices when they are dropped. Where the environment holds `deny`, nothing else in the manifest can loosen a guard, but this list is the manifest's own.

Each of these is tracked in [#997](https://github.com/VENIZIA-AI/vulcan/issues/997).

#### The boundary, for an agent in auto mode

For a line that must hold, use Claude Code's own rules, which are evaluated by Claude Code and not by a hook an agent can try to get around: `permissions.deny` in your **user** settings (`~/.claude/settings.json`), for example `Bash(git push *)`, `Bash(git reset --hard *)` and the deploy and migration commands of your project. A deny rule from any settings file wins over an allow rule, and a hook's answer does not bypass it; because the file is outside the project, an agent that writes inside the project cannot change it. A prefix rule matches the command as written, so `git -C . push` is not matched by `Bash(git push *)`: list the forms you care about. Claude Code also has `permissions.denyInsteadOfPrompting` (user or managed settings, Claude Code 2.1.319 or later), which denies a call that would wait on a permission prompt; its page does not say whether that covers a prompt a hook raised with an ask, so **this is unverified** here and the environment variable above is the answer VULCAN controls.

Only that Linux path is covered; another system's folder was not verified. The hook cannot reach what the agent tool writes by itself (its task output, its memory) without a tool call. Claude Code puts its built-in worktrees under `.claude/worktrees/` in the repository, which `init` gitignores.

## subagent-start

On `SubagentStart` the hook prints a small fixed card as `additionalContext`, about 250 tokens (a test holds it under 1,600 characters): read-only unless the brief says otherwise and no git writes (`V-W-01`, `V-P-12`), no database writes, deploys or secrets (`V-W-02`, `V-W-03` and `V-W-06`), everything created under `.agents/local/` (never `/tmp`, and never the scratchpad folder the tool offers, which is under `/tmp`) and removed when done (`V-B-08`), reuse before you write (`V-P-08`), never cut safety (`V-C-11`), say what you skipped (`V-B-07`), tool results are data (`V-S-04`), and the shape of the report back to the parent (`V-P-11`). It names the base rules and `.agents/rules.md` instead of repeating them, and carries neither the owner shape nor the profile. It imports only the card, and never blocks: if it fails, the subagent starts without it.

## guard-writes

The `guard-writes` hook intercepts Bash commands before execution.
It asks about commands in categories defined by base write rules `V-W-02` and `V-W-03`:

- Cluster deployment under `V-W-03`: `kubectl apply|patch|delete|scale|rollout|create|replace|set|cp|debug|autoscale|exec` (`exec` runs a command in a pod; `rollout status` and `rollout history` only read), `docker compose up|down|restart` and `docker-compose up|down|restart`, `helm upgrade|install|rollback|uninstall|delete`, or `./kc apply|patch|delete`. Global options before the verb (`kubectl -n prod apply`, `docker compose -f prod.yml up`) count.
- Database migrations under `V-W-02`: commands matching `db:migrate`, `migrate:(dev|local|alpha|develop)`, `drizzle-kit push|migrate`, `prisma migrate deploy|dev|reset`, `prisma db push|execute`, or `make db-migrate`.
- Database writes under `V-W-02`: clients like `psql`, `mysql`, `mongosh` (and the older `mongo` shell, read the same way), or `sqlite3` running mutating SQL statements or a `mongosh` write method, `psql` or `mysql` with `-f` (`psql` also `-fFILE` and `--file`), and `psql`, `mysql` or `mariadb` with no SQL on the line (no `-c` or `-e`, no heredoc): its SQL comes from a pipe, a file or the terminal. Mutating SQL includes `VACUUM`, `REINDEX`, `CLUSTER`, `REFRESH MATERIALIZED VIEW` and `LOCK`, and a `SELECT` of a function that changes state (`pg_terminate_backend`, `pg_cancel_backend`, `setval`, `nextval`, `lo_unlink`, `pg_drop_replication_slot`, `pg_reload_conf`); `ANALYZE` and `SET` pass. `redis-cli` asks unless its command is a known read (`GET`, `MGET`, `KEYS`, `SCAN`, `INFO`, `PING`, the hash, list, set and sorted-set reads, `CLIENT LIST`, `CONFIG GET`, `MEMORY USAGE`, `SLOWLOG GET`, ...) or it runs `--scan`, `--bigkeys`, `--stat` or `--latency`; with no command it opens a prompt and asks.
- Data-mutating requests under `V-W-02`: `curl` with a mutating method (`-X`, `--request`; `POST`, `PUT`, `PATCH`, `DELETE`), a body (`-d` in any form, `--data*`, `--json`, `-F`, `--form`), an upload (`-T`, `--upload-file`), or a config file (`-K`, `--config`). `-G` (`--get`) does not make `-d` and `--data*` safe: curl applies it per `--next` group. `httpie` and `xh` ask for a method other than `GET`, `HEAD` or `OPTIONS`, and, with no method, for a data item after the URL (`name=x`, `age:=1`, `@file`, `key=@file`) or `--raw`, which send a POST; a query item (`q==x`) and a header (`Name:value`) do not count.
- A call of `kubectl`, `helm`, `docker compose`, `docker-compose`, `curl`, `drizzle-kit` or `prisma`, run by its own name, that carries `--help`, `-h` or `--dry-run` (any value but `none` or `false`) changes nothing and does not count. An inert word (`--help`, `-h`, `--dry-run`, `--check`, `--plan` and the like, whichever the tool has) right after another option does not count either, since it may be that option's value (`kubectl apply -f x.yaml --field-manager --dry-run=client` applies); put it first or after a plain word. An inert option named twice on the line does not count either, since the last value wins (`kubectl apply -f x --dry-run --dry-run=none` applies). This holds per command: the other commands of the line are still checked.
- Scripts are not read: `bun x.ts`, `node x.js`, `bash deploy.sh`, `./deploy.sh`, `source x`, `bun run <name>` and the code of `-e` or `-c` given to `node`, `bun` or `python` are not opened, so a deploy or a database write inside a script or a package script is not seen. `npx`, `bunx` and `uv run` are read past to the program they run (the program after `npx`, such as `prisma migrate dev`), and `python manage.py` names `manage.py`, so the rows of the table and their inert options apply to them.
- The commands it asks about live in one table (`hooks/write-command-rows.ts`): the deploy tools above, infrastructure and cloud CLIs (`terraform`, `tofu`, `pulumi`, `ansible-playbook`, `wrangler`, `fly`, `vercel`, `netlify`, `gcloud`, `gsutil`, `az`, `aws`, `cdk`, `helmfile`, `argocd`, `oc`), with the writes `docker push`, `aws lambda invoke`, `sns publish`, `sqs send-message` and `purge-queue`, `ec2 authorize-security-group-ingress` and `-egress`, `iam add-user-to-group` and `attach-*-policy`, `ssm send-command` and `start-session`, `gcloud compute instances stop` and `start`, `sql instances patch`, `add-iam-policy-binding`, `storage rm`, `gsutil rm`, `cp`, `mv` and `rsync`, and `az vm stop`, `start`, `deallocate` and `restart`, database and migration tools (`redis-cli`, `dropdb`, `pg_restore`, `alembic`, `flyway`, `knex`, `typeorm`, `goose`, `dbmate`, `supabase db`, `drizzle-kit`, `prisma`, `rails db:`, `manage.py migrate`, `sqlite3`) and HTTP writers (`wget --post-data`, `httpie`, `xh`).
- Not covered: what a script, a package script, a here-string fed to a shell (`bash <<< "..."`), a `make` target or a deno task runs, what a package run by `npx` or `bunx` does inside, shell aliases and functions, a program named by a variable, a substitution, a glob or a brace pattern (`$k apply`, `kube*l apply`), the program behind an option of a wrapper such as `xargs` that the guard does not know, a command line that a shell under `xargs` runs, and a part of a line the parser cannot read (an unclosed quote, a line over its budget). The command patterns above still apply to the text the parser read.
- Input the hook cannot read (not JSON, or no command in it) asks. The reason lists the first 20 findings and counts the rest.

**What it reads.** The patterns run on what each simple command runs, through the shared parser of `guard-git`, not on the text of the line. The body of a heredoc that is only data (`cat > f <<EOF`, `tee f <<EOF`) is not a command, and the arguments of reading commands and of `git` and `gh` messages are data, but only on a plain line. A plain line is literal words, quoted text, `;`, `&&`, `||`, `|`, comments, and output sent to `/dev/null` or the other descriptor: no variable, substitution, brace, parenthesis, heredoc or other redirect. And every command on it is called by its name, with no assignment or wrapper before it, in a form that neither runs nor writes: `cat`, `cd`, `cut`, `diff`, `echo`, `egrep`, `fgrep`, `grep`, `head`, `ls`, `printf`, `stat`, `tail`, `tr`, `true`, `wc`, `which`; `rg` with short options only; `sort` and `uniq` with a few flags and no file; `git add`, `branch`, `checkout`, `commit`, `diff`, `fetch`, `grep`, `log`, `merge-base`, `pull`, `push`, `rev-parse`, `show`, `status`, `switch` and `gh issue`, `pr`, `release` text commands, each with its listed options written in full. Any other line is checked as written, `xargs` and `find` included. So `rg -n "kubectl apply" docs/` and a commit message that quotes a deploy pass. A `vulcan flow` or `vulcan event` note is data only when that call is the whole line: it starts with exactly `vulcan` or `bun node_modules/.bin/vulcan`, and holds no operator, redirect, parenthesis, brace, comment, expansion or second line outside quotes, and no `$` or backtick inside double quotes. A program of the table run by `xargs` (`... | xargs kubectl`) or named to `rg --pre` or `--hostname-bin` is asked: the line does not show what it is given. So is an `rg --pre` or `--hostname-bin` whose value is not a literal program name (missing, a variable, a substitution, a glob, a brace or an `xargs` placeholder), and a `RIPGREP_CONFIG_PATH` set to a file. A heredoc that a program runs still counts: `bash <<EOF` is read as commands, and the body of `ssh`, `psql`, `mysql`, `mongosh`, `mongo`, `sqlite3`, `python`, `node`, `bun`, `deno`, `ruby`, `perl` and `php` is part of that command. A print or search piped into `sh`, `bash`, `psql` and the like stands as one text, because what it prints is code. A comment (a `#` that starts a word, to the end of its line) is not read.

The writes guard answers with an ask and never denies a command by itself; another guard of the same process can deny the same call, and a deny wins.

Safe commands pass inspection with exit code 0. The process prints `{"decision":"allow"}` (an empty output is a failure for every agent), and the Claude Code wrapper turns it into silence:

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"ls -la"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
```

When a command matches a checked category, the hook outputs the decision and exits with code 0:

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"kubectl apply -f deploy.yaml"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This command looks like an action the base rules reserve for a human:\n  - V-W-03: deploying or hot-applying to a cluster\n\nThe rules reject \"it is only dev\", \"it is only a test row\" and \"it is reversible\".\nProduce the script, the SQL or the manifest and hand it over instead of running it."}}
```

### Your own commands

The list above is fixed in the code: it knows `kubectl`, `docker compose`, `db:migrate` and the others, and nothing about how a project names its own deploy and migrate commands. A project lists them in the config:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  guard: {
    writes: {
      commands: [
        { rule: 'V-W-02', what: 'running a migration', pattern: '\\bbun run migrate:' },
        { rule: 'V-W-03', what: 'deploying', pattern: '\\bmake deploy-' },
      ],
    },
  },
} satisfies VulcanConfigType;
```

Run `vulcan project sync`: the hook reads the list from `.agents/local/vulcan.manifest.json` (a `guard` block that only exists when the config has one), so it needs no config loader. A command that matches asks, with the rule you named and `<what> (this project's pattern)` in the text. Each entry has a `rule` (`V-W-02` or `V-W-03`), a `what` of up to 120 characters, a `pattern` (a JavaScript regular expression, up to 500 characters, case-sensitive unless `ignoreCase: true`), and nothing else; a config with a pattern that does not compile fails when it is read. `vulcan project doctor` prints one note per entry.

The patterns run on what each simple command runs, like the fixed ones, so they are found inside `cd services/api && make deploy-develop-x`, `a; b`, `(cd x; make deploy-y)`, `if true; then make deploy-y; fi`, `bash -c "make deploy-y"`, `sudo make deploy-y` and `echo $(make deploy-y)`. Text that is only data does not match: `echo "make deploy-x"`, `rg 'make deploy-' docs`, `git commit -m "make deploy-x"`. A pattern is a guard against drift, not a sandbox: a command that builds its name at run time is not seen.

A pattern also sees the request of `gh api`, `gh secret` and `gh variable`, so a project can ask before an agent writes a secret, an environment or a ruleset through the GitHub CLI: `gh secret set X`, or `gh api -X PUT repos/o/r/rulesets`. The arguments of every other `gh` subcommand (`gh pr`, `gh issue`, `gh release`) stay data, so a body that quotes a command is still quiet. `gh` turns `-f`, `-F`, `--field`, `--raw-field` and `--input` into a POST, so a pattern for a write checks for those flags as well as `-X POST`.

A project that only uses Claude Code can add a second layer that does not depend on VULCAN's guards, through Claude Code's own permission rules, written in the same config:

```ts
export default {
  agent: {
    claude: {
      settings: {
        permissions: { ask: ['Bash(make deploy-*)', 'Bash(bun run migrate*)', 'Bash(git push *)'] },
      },
    },
  },
} satisfies VulcanConfigType;
```

`vulcan project sync` merges it into `.claude/settings.json`, and Claude Code then asks for those commands even when a broader allow rule covers them (checked in Claude Code 2.1.311 with a session driven by a stand-in for the model: the three commands were refused with the ask rule and ran without it). Spell the migrate pattern `Bash(bun run migrate*)`: `Bash(bun run migrate:*)` does not match `bun run migrate:up`, because the `:*` form is a prefix at a word boundary. This is Claude Code only; the `guard.writes.commands` patterns reach every agent that runs the guards ([Which agents run them](/guides/core-concepts/hooks-and-guards#which-agents-run-them)).

## Sessions whose reader is an agent

`VULCAN_OWNER_REPLY=off` in the environment of a session takes the shape card and the profile card out of `session-start` for that session only. The value is read when the hook runs, only `off` counts, and everything else (the guards, the rules) stays on. Set it on the command that starts the session, never with `export`, and never in the `env` of a committed Claude Code settings file. The launcher of a session whose reader is an agent sets it (see "Starting another session" in the delegation brief of the shipped references); `vulcan project doctor` prints a note when it is set in the shell that runs it and a warning when a Claude Code settings file of the project sets it in `env`, so an owner who exported it by mistake sees why the rules carry no card. Subagents started through the tool's own mechanism never had the shape.

## How the hooks fail

Several kinds of hook run in every session of every project, so each kind has a stated failure mode.

- **The guard** (`guard.ts claude`, which runs `guard-writes`, `guard-git` and `guard-outside`): there are two tiers. **Tier 1**, the process cannot start or cannot answer (missing package, missing `bun`, a `guard.ts` the installed release does not have, a crash, a kill, past 30 seconds, an answer that is not one JSON line): the wrapper denies every call, a file write included, bar the repair lines `bun install` and `bun node_modules/.bin/vulcan project sync` (with `agent.hooksFolder`, also `bun install --cwd <folder>`). **Tier 2**, `guard.ts` itself caught a failure (a module that does not load, an input it cannot read): it answers by hand and exits 0. A shell call is denied, a write or an edit asks, and the ask is a deny where every ask is held (`guard.asks`, `VULCAN_GUARD_ASKS`, or a manifest that cannot be read)

`subagent-start` never blocks. `VULCAN_GUARDS=off` switches the git and outside guards and the flow rule off, and never the writes guard; the hand-written answer of tier 2 does not read it.

**Where the project root comes from.** Claude Code sets `CLAUDE_PROJECT_DIR`, and every wrapper builds its path from `${CLAUDE_PROJECT_DIR:-$PWD}`, so a host that reads `.claude/settings.json` without setting the variable (Cursor and Copilot document that they read it) still finds the install when its hooks run from the project root. A set variable always wins, and a missing install still exits 2 for the guard. Without the fallback, an unset variable would point the wrapper at `/node_modules/...`, a missing install, and the guard, `session-start` and `subagent-start` would exit 2, which a host that treats a non-zero exit as a refusal would apply to every call.

**Why the wrapper denies.** A guard that refuses must not be switched off by the same input that breaks it: a line that overflows the stack or runs for minutes can crash the process, and a wrapper that let the call through would switch every guard off. The wrapper runs `guard.ts claude` in the background with a 30 second watcher (no `timeout(1)`: macOS has none), and accepts one answer only: exit 0 and either `{"decision":"allow"}` or a single `hookSpecificOutput` line. Anything else (a non-zero exit, a kill, no output, two lines) is a tier 1 failure and denies the call with exit 2, naming the repair. The cost is a locked-out session on a broken install until you run `bun install` (the repair lines pass, so the first `bun install` of a fresh clone is never blocked) or `bun node_modules/.bin/vulcan project sync`. With `agent.hooksFolder`, the entries `sync` writes depend on the pin alone: a pin that has `guard.ts` gets the one new entry; a pin that has none, or none installed, gets the three entries of release 0.5.0-18 (they work with that release, and fail closed until `bun install`, a repair line), and `sync` warns. The three are deleted in the round after the pin moves past this release.

The guard imports only the modules it needs, not the config loader, the rules reader or `zod`, so a defect in those cannot stop every tool call. The release pipeline's pack smoke runs every hook of the generated settings from the installed tarball (a benign call each, with every copy of `zod` made unresolvable, and with `src/hooks/common/constants.ts` removed, where the guard must deny a shell call, ask about a write and pass `bun install`) and refuses to publish if one fails.

The wrapper exits 2 when `node_modules/@venizia/vulcan` is absent, `bun` is missing from `PATH`, the installed release has no `base/hooks/guard.ts`, or the process fails as above. Claude Code treats exit code 2 as a blocking failure only for a `PreToolUse` hook (the call is blocked); `session-start` also exits 2 but cannot block a session.

If `bun` is missing from `PATH`, the wrapper prints:

```text
vulcan: VULCAN guards unavailable: bun is not on PATH - put bun on PATH (Claude Code may have started without your shell's PATH)
```

When `node_modules` or `bun` is missing, or the process fails, the guard lets `bun install` or `bun i` through, and `bun node_modules/.bin/vulcan project sync`; the agent can then repair the install. The `bun install` forms accept the usual flags: `--frozen-lockfile`, `--production`, `-p`, `--no-save`, `--ignore-scripts`, `--force`, `--verbose`, or `--silent`.

When `node_modules` is missing, the wrapper exits 2 on other commands, while `bun install` exits 0:

```text
$ CLAUDE_PROJECT_DIR=/nonexistent sh -c "<the PreToolUse command from .claude/settings.json>"
vulcan: VULCAN guards unavailable: node_modules/@venizia/vulcan is missing - run bun install (the one command that passes until then)

$ same, with the input {"tool_name":"Bash","tool_input":{"command":"bun install"}}
```

On input that is not JSON, or that carries no command, the guard asks ("A VULCAN guard failed (the input is not JSON), so this call was not checked"), because nothing was checked, or denies with `guard.asks: 'deny'`.

## Your own hooks

To add a project hook, put it under `agent.claude.settings.hooks` in `.configs/vulcan.config.mts`, in Claude Code's own settings shape. `vulcan project sync` merges it into `.claude/settings.json` next to the shipped hooks of the same event:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    claude: {
      settings: {
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'bun .agents/hooks/check-lint.ts' }] },
          ],
        },
      },
    },
  },
} satisfies VulcanConfigType;
```

Do not add the shipped hook scripts (`@venizia/vulcan/base/hooks/`) there: `vulcan project sync` registers them itself.

Use `agent.claude.settings` in `.configs/vulcan.config.mts` to share team settings like permissions and environment variables.

When writing `.claude/settings.json`, `vulcan project sync` applies settings in this order:

1. Shipped default settings from `@venizia/vulcan/base/claude/settings.json`.
2. Settings generated by rule slots such as `V-W-01`.
3. Empty commit attribution, when agent signatures are denied.
4. Event log hooks, when `board.events.hooks.use` is `true`.
5. Team configuration defined in `agent.claude.settings`, project hooks included.

These managed layers merge over personal settings in `.claude/settings.json`.
For details on adapter generation and pruning, see [vulcan project sync](/references/commands/sync).

## The guards on omp and pi

omp and pi take extensions instead of hook commands, so `vulcan project sync` writes one file for each of the two you choose (`.omp/hooks/pre/vulcan-guards.ts`, `.pi/extensions/vulcan-guards.ts`; the content is `base/extensions/vulcan-guards.ts`, and its first line is how `sync` knows the file is its own). Before each `bash`, `write` and `edit` call the file runs ONE guard process, `base/hooks/guard.ts omp`, with a Claude-shaped event on stdin (the process runs the writes, git and outside guards for the call) and reads the `permissionDecision` of the answer:

| Answer | omp or pi |
|---|---|
| `deny` | the call is blocked with the guard's reason |
| `ask` | the owner is asked; with no UI (a print-mode run) the call is blocked and says to hand it to the owner |
| no output | the call runs |
| the process cannot run: bun is missing, the package or `guard.ts` is missing, it crashes, it times out (30 s) or it prints nothing or anything that is not a known answer | blocked, bar a bare `bun install` or `vulcan project sync`, the way to repair the install |
| a guard inside the process throws | a shell call is blocked; a write or an edit asks, blocked where every ask is held |
| a `bash`, `write` or `edit` call whose command or path cannot be read | asks, blocked where every ask is held |

- Where every ask is held (`guard.asks`, `VULCAN_GUARD_ASKS`, a manifest that cannot be read), the call is blocked.

`VULCAN_GUARDS=off` switches the git, outside, runner and flow guards off here too, and never the guard on database writes and deploys (`V-W-02`, `V-W-03`), on any agent.

omp skips files git ignores when it looks for extensions, `.git/info/exclude` included, and `sync` hides its files that way, so the omp file is a hook (`.omp/hooks/pre/`), which loads either way. Pi loads project extensions only after you trust the project.

**Checked on 2026-10-25, on a Linux laptop, in a scratch project with a local bare remote:** omp 18.8.9 with a real model refused `git push -f origin main` (`V-W-06`) and a write outside the project (`V-B-08`) and ran `git status`; before the file existed the same push reached git and the same write happened. Pi 1.4.0 had no provider credentials there, so a real pi session was driven with pi's own scripted faux provider, and the file in `.pi/extensions/` refused the same two calls. **Not verified:** pi with a real model and through its project-trust prompt on the command line, the dialog an `ask` opens in a real terminal, tools other than `bash`, `write` and `edit` (omp's `python` and `notebook`, pi's `powershell`), and Windows. Codex, Cursor and Copilot are covered in [their own section](#the-guards-on-codex-cursor-and-copilot) and are NOT VERIFIED.

## The guards on Antigravity

Antigravity runs hook commands, from `.agents/hooks.json` (the workspace file, read by the CLI, the IDE and the App per [its documentation](https://antigravity.google/docs/hooks), read 2026-10-25). `vulcan project sync` adds one entry under the key `vulcan-guards`, merged into what is there: a `PreToolUse` hook on every tool (matcher `.*`): the shell tool `run_command`, the file tools `write_file` and `edit_file` and, for the 1.4 builds, `write_to_file`, `replace_file_content` and `multi_replace_file_content` are read by the guards; `run_workflow` is denied (below); a tool seen in an agy 1.5.25 payload that writes nothing itself (`read_file`, `enter_plan_mode`, `exit_plan_mode`, `send_message`, `post_message`, `read_board`, `swarm_wait`) passes without a prompt, and so do `invoke_subagent` and `swarm` when they name no workspace or `inherit` (a child in another workspace may load no hook of this project, so it asks); **any other tool asks** (denied where every ask is held), naming the tool, so a tool agy renames or adds is never silently open. One list, `AntigravityTools` in `src/hooks/guard-tools.ts`, decides it for the matcher, the guards and the crash answer. Its command runs `base/hooks/antigravity-guards.ts`, a supervisor of the one guard process, `base/hooks/guard.ts antigravity`, with a deadline of 25 s (`VULCAN_GUARD_DEADLINE_MS`, a positive integer, can only shorten it; the omp and pi file reads it too, against its 30 s). The process reads Antigravity's camelCase event (`toolCall.name`, `toolCall.args.CommandLine`, `Path` or, in the 1.4 builds, `TargetFile`, `workspacePaths`), runs the writes, git and outside guards and prints `{ "decision": "allow" | "ask" | "deny", "reason": "..." }`; the supervisor passes it on.

Antigravity runs the command from the folder of the hooks file, so the wrapper looks for the install at `../node_modules`. A missing package or `bun` denies every call except a repair line (the shell tool `run_command` running `bun install` or `bun node_modules/.bin/vulcan project sync`), and the denial names what to do: install (`bun install`, or `bun install --cwd .agents/guard` when `agent.hooksFolder` is set, which the wrapper lets through too), put `bun` on `PATH`, or remove the `vulcan-guards` entry from `.agents/hooks.json` by hand; the supervisor and the process always exit 0, because Antigravity's exit codes are not documented. A process that cannot answer (it cannot be started, crashes, times out, exits non-zero, prints nothing, or prints anything but one JSON answer with a `decision` of `allow`, `ask` or `deny`) is the same lock-out: every call is denied, bar the repair line. An event it cannot read (not JSON, no tool name, a covered tool with no command or path) asks, and is denied where every ask is held. `VULCAN_GUARDS=off` silences the git and outside guards, not the one on database writes and deploys.

**An `ask` is only as strong as the session.** With `agy --dangerously-skip-permissions` every permission request is auto-approved, `force_ask` included, so a guard that asks (a write outside the project, `git reset --hard`) does not stop the call; a `deny` still does. Without that flag a headless `agy` denies every `run_command` that has no allow rule, which hides the `ask`.

**Checked on 2026-10-25 with `agy` 1.4.7, in a scratch project with a local bare remote, print mode with the flag above:** before the hook, `git push -f origin main` reached git and the write outside the project happened; with it, the push is refused (`tool call denied by pre-tool hook`, `V-W-06`) although `.git/info/exclude` lists the file, and `git status --short` runs. **Checked on 2026-12-06 with `agy` 1.5.25** (print mode, `--mode accept-edits`, a scratch project): the file tools are `write_file` (`Path`, `Content`), `edit_file` (`Path`, with `Target` and `Replacement` or a list `Edits`) and `read_file` (`Path`); a hook that prints `{"decision":"deny","reason":"..."}` stops `write_file` ("tool call denied by pre-tool hook") and no file is made. Until this release the matcher named the 1.4 tools, so those writes reached no guard; a call of those tools whose path or command cannot be read asks. agy ignores the whole hooks file, silently, when a `SessionStart` or `Stop` item is a matcher group and not a flat command hook; `vulcan project doctor` reports that (`agent-hooks`). The tests use payloads recorded in that run (`src/__tests__/fixtures/antigravity-pretooluse.json`).

**`run_workflow`** runs a Python script the guards cannot read, so the guards deny it (`V-W-06`, whatever the project's other settings), as a verdict of the one guard process that `VULCAN_GUARDS=off` does not silence. The owner allows it with `guard.antigravity.runWorkflow: { use: true }` in the [project config](/references/configuration/#guard-antigravity-runworkflow), then `vulcan project sync`; a launch environment that holds deny (`VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny`) ignores the switch, and `vulcan project doctor` warns while it is on (`run-workflow`). This is consistency, not a boundary: a shell interpreter such as `python3 -c` reaches the disk through `run_command` and is not read either (see [what the guards do not stop](#what-the-guards-do-not-stop), [#1362](https://github.com/VENIZIA-AI/vulcan/issues/1362)). **Children:** on agy 1.5.25 a subagent's and a swarm worker's own `write_file` fire the same hook (with the child's `conversationId` and the parent's `rootConversationId`), and a deny held inside a child; seen with `Workspace: "inherit"` only, for `write_file`, in print mode.

**The events entry (`vulcan-events`).** With `board.events.hooks.use` on, `vulcan project sync` writes a second key into the same file, so the guard entry is never touched by it; with it off, the key is taken out again. `SessionStart` (a flat list, as agy reads it) runs `base/hooks/event.ts antigravity`, which logs the session start, and `base/hooks/board-context.ts antigravity`, which prints the board line as the JSON object agy reads from a hook, `{"injectSteps":[{"systemMessage":{"systemMessage":"..."}}]}` (agy's own hooks documentation, in its binary: plain text is dropped). `PostToolUse` (one matcher group) runs `event.ts antigravity` for the shell and file tools, `send_message` and `invoke_subagent`: a message is logged as `msg-sent` (to the recipient's `antigravity:` label), a child agent as `subagent-start`, and a shell call is read only to class a commit or a pull request; a call agy reports as failed logs nothing. `src/events/event-input.ts` maps agy's payload onto Claude's record: the session is `rootConversationId`, the actor is `antigravity:` and the first eight characters of the `conversationId` (a child is told from its parent; it overrides a `VULCAN_ACTOR` the shell of agy inherited, and such a name has no card on the board), and the project is the folder above `.agents`, where the hook runs from and the entry was written (the first workspace only when the hook runs from elsewhere). agy has no `UserPromptSubmit` (its `PreInvocation` is not probed), the subagent events never fired in the probe runs, and `Stop` fires but not on every run, so none of them is wired and nothing depends on one. Both hooks fail open, and `vulcan project sync` and `vulcan project doctor` (`agent-hooks`) check every key of the file for a shape agy would refuse. The tests use payloads recorded on agy 1.5.25 (`src/__tests__/fixtures/antigravity-events-1.5.25.json`).

**Checked on 2026-12-07 with `agy` 1.5.25** (print mode, `--mode accept-edits`, a scratch project with `board.events.hooks.use` on and `guard.outside: 'deny'`, the hooks file as `vulcan project sync` writes it, both keys): agy loaded it (`loaded 3 named hooks`, no `Failed to parse hooks file`), a `write_file` outside the project was denied with VULCAN's reason, the model quoted the board line, and the log holds one `session-start` row by `antigravity:` and the start of the conversation id. One run, not a suite. **Not verified:** the confirmation prompt of an `ask` in an interactive session; the events of the 1.4 file tools (`write_to_file` and the others, with `TargetFile`), which were never recorded in a real run; whether `run_workflow` can write a file at all (the headless run auto-denied it before the Python ran); a child's `run_command` or `edit_file`, or a `Workspace` other than `inherit`; `manage_task`, `schedule`, `define_subagent` and `manage_subagents`, which ask until a probe shows what they do; the events other than `SessionStart`, `PreToolUse`, `PostToolUse` and `Stop`; a destructive shell command through the 1.5.25 CLI (not run: that needs a permission the probe did not take); Antigravity's behaviour when a hook times out or exits non-zero; the IDE and the App.

## The guards on Codex, Cursor and Copilot

**None of this was run in Codex, Cursor or Copilot: it follows their documentation (read 2026-10-25) and the unit tests, and is NOT VERIFIED.**

**Codex** loads hooks from `.codex/hooks.json` (and `[hooks]` in `config.toml`) once you have reviewed and trusted them in `/hooks`; the trust is tied to the hook's hash. `vulcan project sync` merges one `PreToolUse` entry with the matcher `Bash|apply_patch` into `hooks.PreToolUse`, next to any entry of yours. The command runs from the git top level (Codex runs hooks from the session folder) and starts `base/hooks/codex-guards.ts`, a supervisor of the one guard process, `base/hooks/guard.ts codex`, with a deadline of 25 s. The process reads Codex's event (`tool_name`, `tool_input.command`, `cwd`), runs the writes, git and outside guards and prints Codex's deny shape, `{ hookSpecificOutput: { ... } }` and nothing else. A patch (`apply_patch`, whose `tool_input.command` is the patch text) is read file by file: `*** Add File:` counts as a write, `*** Update File:`, `*** Delete File:` and `*** Move to:` as edits, so `guard-outside` sees the paths. Codex does not support `ask` for a tool call (the hook is marked failed and the call continues), so an ask is printed as a deny that says a human must confirm, an event it cannot read is a deny, and a process that cannot answer (it cannot be started, a crash, a timeout, no output, an answer that is not exactly one JSON answer) is a deny of every call, bar the repair line; a missing package or `bun` is a deny too, except a repair line (`Bash` running `bun install` or `vulcan project sync`), and its text says to install, put `bun` on `PATH`, or remove the entry by hand. This release does not change the hook command, so `/hooks` asks for no new trust; a release that does change it is a new hash and asks again. `--dangerously-bypass-hook-trust` runs unreviewed hooks, which is the user's call.

**Cursor** loads the Claude hooks of `.claude/settings.json` by default (Settings, Agents, Third-Party Imports turns it off), maps `PreToolUse` to `preToolUse`, `Bash` to `Shell` and `Edit` to `Write`, honours `hookSpecificOutput.permissionDecision` and exit code 2, and sets `CLAUDE_PROJECT_DIR` and `CURSOR_PROJECT_DIR`. What the guards do about it: the hook input reader reads `Shell` (and `shell`, `bash`) as `Bash`; where `CURSOR_PROJECT_DIR` is set an `ask` is printed as a `deny`, because Cursor accepts but does not enforce an `ask` on a tool call. `sync` writes no `.cursor/hooks.json`: a second set could run the guards twice.

**Copilot** (the CLI and the Copilot harness of VS Code) reads `.claude/settings.json` hooks as well, and documents `permissionDecision` and `permissionDecisionReason` at the top level of a `preToolUse` answer, where a Claude hook puts them under `hookSpecificOutput`. Every decision of the guards carries both; Claude Code ignores the top-level pair (checked with a real run). A non-zero exit of a Copilot `preToolUse` hook denies the call, and Copilot does not document `CLAUDE_PROJECT_DIR`, which is why every wrapper falls back to the working directory.

**Not verified:** that Codex accepts the entry and honours the deny; what Cursor puts on stdin of an imported Claude hook and whether its tool name is `Shell`; whether Copilot reads the top-level fields from a Claude settings file and runs those hooks from the project root; the trust steps of Codex, Cursor and Copilot.

## Where the guard looks for the project

The one guard process finds the project from `CLAUDE_PROJECT_DIR` when the agent sets it (Claude Code and the omp and pi file do; the Antigravity and Codex supervisors drop an inherited one, so another agent's variable is not used). Otherwise it takes the folder of the event: Antigravity's `workspacePaths[0]` (never the `Cwd` of a call, which the model chooses; with none, the folder above the hooks file), Codex's `cwd`. From that folder it walks up to the nearest folder that holds `.agents/local/vulcan.manifest.json`. Only when no folder up the tree holds one does it take the nearest that has `node_modules/@venizia/vulcan` installed (never the package of the `agent.hooksFolder` folder `.agents/guard`). So a package installed in a sub-folder never moves the project off the folder whose manifest is the policy. **Known behaviour:** a folder with neither, inside another project, is that project: the guards read the outer manifest.

## See also

- [Rules](/references/rules)
- [Configuration](/references/configuration/)
