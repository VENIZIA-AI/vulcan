---
type: Architecture
title: What guard-git reads, in full
description: The complete reading rules of guard-git and guard-outside - wrappers, git hooks, aliases, quoting, heredocs, limits, the branch checks - moved here from the wiki page, which keeps what a user writes differently.
tags: [architecture, guards, guard-git, guard-outside]
---

# What guard-git reads, in full

The wiki page [guard-git](/references/hooks/guard-git) holds what a user needs: what it refuses and asks, and how to write a line it reads. This page holds the full reading rules of the parser and of the git checks, for a change to them. The checks on `.git` writes, aliases, hidden programs, written scripts and shell startup are in [What guard-writes reads, in full](/architecture/guard-writes-reading). The bypasses that were found and their tests are in [The bypasses found in guard-git](/architecture/guard-bypasses).

## Counting and answering

The force-push row also covers `-f`, `+develop`, `--force-with-lease` to `develop` or `main`, and no refspec while on one of them. The blanket stage row applies when the command would stage more than 50 changed paths (`-u` and `-a` count tracked files only). With `git add`, the changed paths under all the pathspecs are counted together, so `git add -A api web` counts both folders.

A denial the agent can repair itself carries its fix (`pass --base`, `name the files`, a literal path), and the hook prints it as `Write it again: ...` instead of handing the command to the owner; a denial only the owner can lift (a protected branch, a force-push of `develop`) still says to hand it over. Only what needs a person asks: a plain force-push, `git reset --hard`, a force-delete of an unmerged branch, a push to a branch the project lists in `guard.git.askPush`, `git push --mirror`. A hook input that cannot be read asks too, and a guard that fails denies a shell call (see Branch checks and failure).

The blanket stage denial exists because a formatter run followed by `git add -A` can stage files nobody meant to stage. It reads `git status --porcelain --untracked-files=all`, one line per file (the default status prints a new folder as one line, which would undercount what `git add -A` takes), and refuses only past 50 paths, so a small change is never asked about. A stage of named paths with none of those flags (`git add src/a.ts`), `git add -p` and a status that cannot be read pass; a command that changes directory first (`cd x && git add -A`) is checked in the folder the session started in.

`git push -fu`, `git branch -m develop x`, `git update-ref -d refs/heads/develop` and `git push --mirror` are read too. A heredoc body (a commit message passed with `<<'EOF'`) is data and is not read as commands; a body fed to a shell (`bash <<EOF`) is a script and is read as commands.

## Pushes the project asks about

Beyond what is below, a plain `git push` asks for a branch the project lists in `guard.git.askPush` (names, `*` for any run of characters; for example `['develop', 'main', 'release/*']`). It is read from the manifest like the commands of `guard-writes`, found in compound commands too, and applies to `git push origin develop`, `git push origin HEAD:release/1.2` and a bare `git push` from a listed branch. A force-push or a delete of `develop` or `main` is still denied, once, not also asked about. By default nothing is listed and a push that is not forced and deletes nothing passes.

## Branch checks and failure

The branch checks run read-only `git` and `gh` queries with a five-second limit. A `git` query runs inert: the repository's `core.fsmonitor`, `core.hooksPath`, `core.sshCommand` and `core.pager` are set to values that name no program, no optional lock is taken, and `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE` are dropped from its environment. One query that fails or times out returns nothing and lets the command pass. A line that needs more than four queries is denied; a literal `for` loop that expands to more asks instead.

When a guard throws, crashes or times out, a shell call is denied, except a repair line (`bun install`, `vulcan project sync`). A write or an edit asks, and is denied where every ask is held. Input the hook cannot read asks ("the hook input could not be read"), since nothing was checked, and is denied where every ask is held; see [How the hooks fail](/references/hooks/#how-the-hooks-fail).

`VULCAN_GUARDS=off` in the environment switches off `guard-git`, `guard-outside` and the flow rule for a session. It never switches off `guard-writes`, and it is read by the pipeline after the modules load, so the hand-written answer of a guard that failed to start does not read it.

## How the guards read a command line

The guards that read a command (`guard-git`, `guard-outside`) look past the wrappers `sudo`, `doas`, `env`, `nice`, `ionice`, `nohup`, `setsid`, `exec`, `command`, `time`, `timeout`, `watch`, `stdbuf` and `xargs`, and past each one's own options with the right meaning for that wrapper: `-n` takes a value for `nice` and `xargs` and is a switch for `sudo`, `-E` is a switch for `sudo` and takes a value for `xargs`, `timeout 5` takes a duration. So `sudo -E git push -f origin main`, `timeout 5 git push -f origin main` and `env -i git push -f origin main` are read as the `git` push they are. `env -S "..."` and `env --split-string=...` (any unique prefix of the long option, as getopt reads it) carry a whole command line in one word. The guards split the value the way `env` does - blanks separate, quotes group, `\_` separates, `\c` ends the string, `;`, `|` and `$(...)` mean nothing - and read `env` followed by those words and the words after the value as one command, so `env`'s own options inside the value apply and `env -S "git push -f origin main"` is denied like the plain command. Only the first `-S` of a command counts, because it holds the rest of the line. `--` ends a wrapper's options.

### Quoting the guards read

Single quotes, double quotes (a backslash escapes only `$`, a backtick, `"`, `\` and a newline), backslashes, ANSI-C quotes `$'...'` (`\n`, `\t`, octal `\nnn`, `\xHH`, `\uHHHH`, `\UHHHHHHHH`, `\cX`; a NUL ends the string) and `$"..."`, so `$'git' push -f origin main` and `env -S $'git push -f origin main'` are read as the commands they are. **What they do not read: a variable.** `$VAR`, `${VAR}` and `${VAR:-git}` are not expanded: a static parser cannot know a variable's value. A command whose program is a variable or a substitution (`$cmd`, `"$@"`, `$(tool) push`, `eval "$(tool env)"`) is denied by `guard-git` and `guard-outside` (`guard-writes` matches only the commands of its table); a variable in an argument does not. A variable anywhere in the program word counts (`$k/deploy.yaml`: the shell splits `$k` at its blanks, so its first word is the program), `$HOME/` included, because the same line can set it. The guards are drift guards, not a security boundary (an action of class C still needs the owner's own words, `V-W00-001`).

### Comments, arithmetic and heredocs

The parser reads a line once, left to right, the way bash does, and keeps its quote state across lines. A `#` at the start of a word, outside quotes, starts a comment that ends at the newline; `$#`, `${#x}`, `a#b`, `a\ #b` and a `#` right after an expansion (`$((1))#x`, `$(cmd)#x`) are not comments. A `<<` is a heredoc only outside quotes, comments and arithmetic, so `$((1 << 2))`, `(( x << 2 ))` and `$[1 << 2]` are shifts, and a `<<` inside a quoted string that spans lines is text. A heredoc body starts at the next newline and ends at the line that is exactly its delimiter (`<<-` strips leading tabs first; blanks around the delimiter make another line; the delimiter may be quoted or escaped, and any word works); several heredocs on one line read their bodies in order. In a body whose delimiter is not quoted, a backslash-newline joins two lines. A body whose delimiter is not quoted still runs its `$(...)` and backtick substitutions, so those are read as commands. A body whose delimiter never comes is data up to the end of the line, as bash reads it, and the line is denied; `guard-git` also reads its lines as commands and asks about what it would deny or ask.

### Other forms

The `)` of a `case` pattern inside `$(...)`, `<(...)` or backticks does not close the substitution. An escaped backtick inside backticks is a substitution of its own. `>(...)` is read like `<(...)`: a word, its text commands of their own. `coproc [NAME]`, `function NAME` and `builtin` are read past to the command they run, and the code `trap` sets (`trap 'cmd' EXIT`) is read as commands; `trap -p`, `trap - INT` and a lone signal set no code. A descriptor number before a redirection (`0<<EOF`, `2>file`) is not a word.

### What it cannot follow is denied

A quote, `$(...)`, `${...}` or arithmetic that never closes, a `<<` with no delimiter word, a `((` that bash reads again as subshells, or nesting past 64 levels makes the line uncertain. `guard-git` and `guard-outside` deny an uncertain line, the same way they deny a line over the budget: the agent can write it again, so a person is not asked, and the reason says how. `guard-writes` checks what the parser read.

### The budget

The parser reads at most 2,000 commands, 20,000 words and 100,000 characters of one line (the characters of nested texts count together), and nests at most four levels (`sh -c`, `eval`, `watch`, `$(...)`, `env -S`). A line past a limit, or one with a command left unread at the depth limit, is not allowed by silence: `guard-git` and `guard-outside` deny it (`guard-writes` checks what the parser read). The cost of reading a line is linear in its length, and a parse that fails for any reason (a stack or memory limit) reads nothing and is denied, instead of crashing the hook and letting the call pass.
