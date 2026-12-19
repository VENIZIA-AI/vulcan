---
title: guard-git
description: What the guard-git hook refuses and asks about in git and gh commands, how it reads a command line, and what it cannot read.
---

# guard-git

`guard-git` is one of the three guards of the `guard` hook ([Hooks](/references/hooks/)). It refuses or asks before risky `git` and `gh` commands, and it is also where the parser that `guard-outside` shares is described. It reads the command with a shell parser (quotes, `&&`, `;`, `$(...)`, `sh -c`, `git -C <dir>`), not with substring matching, so `git commit -m "never push --force"` and `echo git branch -D develop` pass.

## What it asks and refuses

- It refuses deleting or force-pushing `develop` or `main`, and `gh pr merge --delete-branch` on a pull request whose head is one of them.
- It refuses a command that runs a package fetched by name unless the package is `@venizia/*`, is in `guard.runners.allow`, or the command is the `--no-install` form of `bun x` for a bin that `node_modules/.bin` holds here or above (rule `V-S01-002`). The fetchers are `bunx`, `bun x`, `npx`, `npm exec`, `pnpm dlx`, `yarn dlx`, `bun create`, `npm init` with a name, `pnpm create`, `yarn create` and `bun add -g`, also behind `taskset`, `flock`, `runuser`, `parallel`, `su -c`, `script -c` or `find -exec`. The message says to run `bun node_modules/.bin/<bin>` from the project root.
- It denies, with the fix, a blanket stage of more than 50 changed paths and `gh pr create` with no `--base`.
- It asks before `git reset --hard`, other force-pushes and `git branch -D` of an unmerged branch.
- A word in a message, a grep or a heredoc is data, not a command.
- The event log line holds names and short labels, never a message body, a command or a path.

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

The force-push row also covers `-f`, `+develop`, `--force-with-lease` to `develop` or `main`, and no refspec while on one of them. The blanket stage row applies when the command would stage more than 50 changed paths (`-u` and `-a` count tracked files only). With `git add`, the changed paths under all the pathspecs are counted together, so `git add -A api web` counts both folders.

A denial the agent can repair itself carries its fix (`pass --base`, `name the files`, a literal path), and the hook prints it as `Write it again: ...` instead of handing the command to the owner; a denial only the owner can lift (a protected branch, a force-push of `develop`) still says to hand it over. Only what needs a person asks: a plain force-push, `git reset --hard`, a force-delete of an unmerged branch, a push to a branch the project lists in `guard.git.askPush`, `git push --mirror`, and a hook input or an install that is broken.

The blanket stage denial exists because a formatter run followed by `git add -A` can stage files nobody meant to stage. It reads `git status --porcelain --untracked-files=all`, one line per file (the default status prints a new folder as one line, which would undercount what `git add -A` takes), and refuses only past 50 paths, so a small change is never asked about. A stage of named paths with none of those flags (`git add src/a.ts`), `git add -p` and a status that cannot be read pass; a command that changes directory first (`cd x && git add -A`) is checked in the folder the session started in.

`git push -fu`, `git branch -m develop x`, `git update-ref -d refs/heads/develop` and `git push --mirror` are read too. A heredoc body (a commit message passed with `<<'EOF'`) is data and is not read as commands; a body fed to a shell (`bash <<EOF`) is a script and is read as commands.

## Pushes the project asks about

Beyond what is below, a plain `git push` asks for a branch the project lists in `guard.git.askPush` (names, `*` for any run of characters; for example `['develop', 'main', 'release/*']`). It is read from the manifest like the commands of `guard-writes`, found in compound commands too, and applies to `git push origin develop`, `git push origin HEAD:release/1.2` and a bare `git push` from a listed branch. A force-push or a delete of `develop` or `main` is still denied, once, not also asked about. By default nothing is listed and a push that is not forced and deletes nothing passes.

## Branch checks and failure

The branch checks run read-only `git` and `gh` queries with a five-second limit. A `git` query runs inert: the repository's `core.fsmonitor`, `core.hooksPath`, `core.sshCommand` and `core.pager` are set to values that name no program, no optional lock is taken, and `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE` are dropped from its environment. At most four run for one command line; a query that fails or times out lets the command pass. Input the hook cannot read asks ("the hook input could not be read"), since nothing was checked. A hook that crashes or times out asks, for a command that names `git` or `gh` (see [How the hooks fail](/references/hooks/#how-the-hooks-fail)). `VULCAN_GUARDS=off` in the environment switches the guard off for a session; it is read before any module is loaded, so it still works when an install is broken and the guard cannot start.

## How the guards read a command line

This part holds for `guard-git` and `guard-outside`, which read a command with the same parser.

The guards that read a command (`guard-git`, `guard-outside`) look past the wrappers `sudo`, `doas`, `env`, `nice`, `ionice`, `nohup`, `setsid`, `exec`, `command`, `time`, `timeout`, `watch`, `stdbuf` and `xargs`, and past each one's own options with the right meaning for that wrapper: `-n` takes a value for `nice` and `xargs` and is a switch for `sudo`, `-E` is a switch for `sudo` and takes a value for `xargs`, `timeout 5` takes a duration. So `sudo -E git push -f origin main`, `timeout 5 git push -f origin main` and `env -i git push -f origin main` are read as the `git` push they are. `env -S "..."` and `env --split-string=...` (any unique prefix of the long option, as getopt reads it) carry a whole command line in one word. The guards split the value the way `env` does - blanks separate, quotes group, `\_` separates, `\c` ends the string, `;`, `|` and `$(...)` mean nothing - and read `env` followed by those words and the words after the value as one command, so `env`'s own options inside the value apply and `env -S "git push -f origin main"` is denied like the plain command. Only the first `-S` of a command counts, because it holds the rest of the line. `--` ends a wrapper's options.

### Git hooks

A line that writes into `.git` or anything under it asks, whatever else it does, because git runs a hook from there on a later command and reads from its config which one: a redirect, `cp`, `mv`, `ln`, `rsync`, `tee`, `chmod`, `sed -i`, `tar -C`, `unzip -d`, git's `--output` and `format-patch -o`, and any write after a `cd` into it. Paths are normalised, and a variable the line sets to a literal is put in. So does what changes which hooks run: `git` given `core.hooksPath`, `include.path`, `includeIf.*.path`, `init.templateDir`, `--git-dir`, or `init` or `clone` with `--template` or `--separate-git-dir`, also cut short; `GIT_CONFIG*`, `GIT_DIR`, `GIT_COMMON_DIR` or `GIT_TEMPLATE_DIR` set to anything but `/dev/null`; a link made to `.git`; a write to a path with a `$` or a backtick on a line that has `git rev-parse` inside `$( )` or backticks; a path with a pattern that can match `.git` (`.gi?`); `lefthook`, `pre-commit`, `prek` or `overcommit` told to install, and `husky` however it is run (by name, by path, `bun x`, `python3 -m`, `uvx`, `pipx run`); and any line that names one of these settings and builds what it runs (`xargs`, `eval`, `parallel`, `sh -c`, `env -S`). The text of a commit, tag or note does not count. Reading the setting or a file under `.git`, searching for the word, and `mkdir` do not. Limits, which no command line shows: a hook written by a file tool, or by code (`python -c`, `bun -e`).

### An expansion given to `bun` or `node`

A variable or a substitution outside double quotes (also `"$@"` and `"${a[@]}"`) asks when it is the script or stands before it (`bun $V`, `bun --cwd . $V`, `bun run $V`), wherever it was set, because the shell may make a script and its arguments of it. A path with a variable in it (`bun $R/x.ts`) asks only when the line could give a variable a blank: the word holds a substitution; any assignment or `for` list on the line holds a quoted or escaped blank or a substitution; a `${…}` on the line holds a blank or replaces text; or the line uses `source`, `.`, `IFS=`, `read`, `mapfile`, `set --`, `printf -v`, `eval`, `declare` of that name or defines a function. The code of `bun -e` and a heredoc given to no shell are not read for this. The words after the script are its own and do not ask. A variable the line sets once by a plain assignment of one literal word that always runs (`f=src/a.test.ts; bun test $f`), and a variable of an enclosing `for` over literal words, are read with the value in their place, unless the line sets it another way, sets `IFS`, or runs `eval` or `source`. A word in double quotes is one word and does not ask. Not followed: a value from the environment, `sh -c 'bun $0' "$V"` and `xargs bun <<< "$V"`.

### Aliases

The guards read the words of a line as they stand, not what an alias stands for. So a line that defines an alias asks unless every command in its value only reads (`ls`, `cat`, `grep`, `head`, `cd` and the like, with no redirect and no `;`, `&`, `|` or newline in the value), and so does a command of several lines that turns `expand_aliases` on. `alias ll='ls -la'` does not ask. Not read: `BASH_ALIASES[x]=...`, an alias in a startup file a shell on the line loads (`BASH_ENV`, `HOME=. bash -i`), and an alias the session already has.

### Words the line does not show

A command asks when the word that says what runs comes from somewhere else: `xargs` or `parallel` giving `bun`, `node`, a shell or `git` their script or subcommand, also behind an option that may take a value (`xargs bun --cwd .`), giving `ssh` anything, running `env`, or running a wrapper with no program (`xargs nice`); `find -exec` putting what it found where the program, the script or the subcommand stands (`find . -exec bun {} \;`); `git push` with a `$`, a backtick or braces (`{-f,}`) in its words, where the branch or a force flag may be, unless the variable is a `for` over words the line writes; and `git -c alias.x=...`. The string of `bun exec` is read like that of `sh -c`. `xargs wc -l`, `xargs bun test`, `find . -exec grep x {} +` and `find . -exec bash -n {} \;` do not ask.

### Running what the line wrote

A script a line writes and runs by its own name is read. A line asks when it runs it by a way that is not: after a copy or a filter made another file of it (`cp`, `install`, `rsync`, `dd`, `tee`, `cat a > b`, `sed '' a > b`, a copy of the folder it is in), from another folder after a `cd`, with `bun` as a shell script, by a first line that names another interpreter, with `fish`, or through zsh's `=( )`; and when `bun`, `node`, `deno` or `python` get any word from `<( )` or `=( )`. Limits, which no single line shows: a script or a `.curlrc` written by an earlier command.

### What a shell loads on its own

`BASH_ENV` or `ZDOTDIR` set on the line asks, so do `ENV` or `HOME` on a line that starts a shell, a shell given `--rcfile` or `--init-file`, and an alias put into the shell's table (`BASH_ALIASES[x]=...`, zsh `aliases[x]=...`). Limits, which no single line shows: an alias the session or a sourced file already holds, and a zsh alias in a script an earlier command wrote.

### Quoting the guards read

Single quotes, double quotes (a backslash escapes only `$`, a backtick, `"`, `\` and a newline), backslashes, ANSI-C quotes `$'...'` (`\n`, `\t`, octal `\nnn`, `\xHH`, `\uHHHH`, `\UHHHHHHHH`, `\cX`; a NUL ends the string) and `$"..."`, so `$'git' push -f origin main` and `env -S $'git push -f origin main'` are read as the commands they are. **What they do not read: a variable.** `$VAR`, `${VAR}` and `${VAR:-git}` are not expanded: a static parser cannot know a variable's value. A command whose program is a variable or a substitution (`$cmd`, `"$@"`, `$(tool) push`, `eval "$(tool env)"`) asks in `guard-git` and `guard-outside` (`guard-writes` matches only the commands of its table); a variable in an argument does not. A variable anywhere in the program word counts (`$k/deploy.yaml`: the shell splits `$k` at its blanks, so its first word is the program), `$HOME/` included, because the same line can set it. The guards are drift guards, not a security boundary (an action of class C still needs the owner's own words, `V-W00-001`).

### Comments, arithmetic and heredocs

The parser reads a line once, left to right, the way bash does, and keeps its quote state across lines. A `#` at the start of a word, outside quotes, starts a comment that ends at the newline; `$#`, `${#x}`, `a#b`, `a\ #b` and a `#` right after an expansion (`$((1))#x`, `$(cmd)#x`) are not comments. A `<<` is a heredoc only outside quotes, comments and arithmetic, so `$((1 << 2))`, `(( x << 2 ))` and `$[1 << 2]` are shifts, and a `<<` inside a quoted string that spans lines is text. A heredoc body starts at the next newline and ends at the line that is exactly its delimiter (`<<-` strips leading tabs first; blanks around the delimiter make another line; the delimiter may be quoted or escaped, and any word works); several heredocs on one line read their bodies in order. In a body whose delimiter is not quoted, a backslash-newline joins two lines. A body whose delimiter is not quoted still runs its `$(...)` and backtick substitutions, so those are read as commands. A body whose delimiter never comes is data up to the end of the line, as bash reads it, and the line is denied; `guard-git` also reads its lines as commands and asks about what it would deny or ask.

### Other forms

The `)` of a `case` pattern inside `$(...)`, `<(...)` or backticks does not close the substitution. An escaped backtick inside backticks is a substitution of its own. `>(...)` is read like `<(...)`: a word, its text commands of their own. `coproc [NAME]`, `function NAME` and `builtin` are read past to the command they run, and the code `trap` sets (`trap 'cmd' EXIT`) is read as commands; `trap -p`, `trap - INT` and a lone signal set no code. A descriptor number before a redirection (`0<<EOF`, `2>file`) is not a word.

### What it cannot follow is denied

A quote, `$(...)`, `${...}` or arithmetic that never closes, a `<<` with no delimiter word, a `((` that bash reads again as subshells, or nesting past 64 levels makes the line uncertain. `guard-git` and `guard-outside` deny an uncertain line, the same way they deny a line over the budget: the agent can write it again, so a person is not asked, and the reason says how. `guard-writes` checks what the parser read.

### The budget

The parser reads at most 2,000 commands, 20,000 words and 100,000 characters of one line (the characters of nested texts count together), and nests at most four levels (`sh -c`, `eval`, `watch`, `$(...)`, `env -S`). A line past a limit, or one with a command left unread at the depth limit, is not allowed by silence: `guard-git` and `guard-outside` deny it (`guard-writes` checks what the parser read). The cost of reading a line is linear in its length, and a parse that fails for any reason (a stack or memory limit) reads nothing and is denied, instead of crashing the hook and letting the call pass.
