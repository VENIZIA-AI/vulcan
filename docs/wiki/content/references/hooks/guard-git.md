---
title: guard-git
description: What the guard-git hook refuses and asks about in git and gh commands, and how to write a command line it can read.
---

# guard-git

`guard-git` is one of the three guards of the `guard` hook ([Hooks](/references/hooks/)). It reads each `git` and `gh` command before it runs and refuses or asks before the risky ones. It reads the command with a shell parser (quotes, `&&`, `;`, `$(...)`, `sh -c`, `git -C <dir>`), not by matching text, so `git commit -m "never push --force"` and `echo git branch -D develop` pass. `guard-outside` reads a command with the same parser.

## What it answers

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

A denial the agent can repair itself carries its fix and prints it as `Write it again: ...`; a denial only a person can lift says to hand it over.

## What it refuses or asks about

- A package fetched by name is denied (rule `V-S01-002`): `bunx`, `npx`, `bun x`, `pnpm dlx`, `yarn dlx`, `npm exec`, `bun create`, `bun add -g`.
- `git push -fu`, `git push --mirror`, `git branch -m develop x` and `git update-ref -d refs/heads/develop` are read like the plain forms.

The fetch is allowed for a package of `@venizia/*`, a package in `guard.runners.allow`, and the `--no-install` form of `bun x` for a bin that `node_modules/.bin` holds here or above. The message says to run `bun node_modules/.bin/<bin>` from the project root.

## Stages and pushes

- The blanket stage denial counts changed paths with `git status --porcelain --untracked-files=all`, one line per file, and applies past 50. A stage of named paths (`git add src/a.ts`) and `git add -p` pass.
- `git add -A api web` counts both folders together, and `cd x && git add -A` is checked in the folder the session started in.
- A plain `git push` asks for a branch the project lists in `guard.git.askPush` (names, `*` for any run of characters, such as `['develop', 'main', 'release/*']`). By default nothing is listed.
- A force-push or a delete of `develop` or `main` is denied once, not also asked about.

## What it does not follow

- A line it cannot read is denied, not allowed by silence: a quote, `$(...)`, `${...}` or arithmetic that never closes, a `<<` with no delimiter word, nesting past 64 levels. The agent writes it again, so no person is asked.
- A line over the budget is denied the same way: 2,000 commands, 20,000 words or 100,000 characters, and four levels of `sh -c`, `eval`, `watch`, `$(...)` and `env -S`.
- A branch check that fails or times out (five seconds, at most four per line) lets the command pass.
- A hook that crashes or times out asks, for a command that names `git` or `gh` ([How the hooks fail](/references/hooks/#how-the-hooks-fail)).
- `VULCAN_GUARDS=off` in the environment switches the guards off for a session.

## How to write a line the guard reads

- **Do not hide the program or the script.** A line asks when the word that says what runs comes from somewhere else: `bun $V`, `xargs` or `parallel` giving `bun`, `node`, a shell or `git` its script, and an alias set on the line.
- **Run a script you wrote by its own name.** A script a line writes is read; a copy, a filter or a rename of it is not.
- **Do not write into `.git`.** A line that writes there asks, because git runs a hook from there on a later command.
- **Do not set `BASH_ENV`, `ZDOTDIR`, `ENV` or `HOME` on a line that starts a shell**, and do not give a shell `--rcfile`.
- **A heredoc of a commit message is data;** a heredoc fed to a shell (`bash <<EOF`) is a script and is read.
- **Wrappers are read past:** `sudo`, `env`, `timeout 5`, `nice`, `nohup`, `xargs` and the others, so `sudo -E git push -f origin main` is denied like the plain command.

The full reading rules, quoting forms and limits are in the knowledge bundle of the repository.
