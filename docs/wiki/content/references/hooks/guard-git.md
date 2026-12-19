---
title: guard-git
description: What the guard-git hook refuses and asks about in git and gh commands, and how to write a command line it can read.
---

# guard-git

`guard-git` is one of the three guards of the `guard` hook ([Hooks](/references/hooks/)). It reads each `git` and `gh` command before it runs and refuses or asks before the risky ones. It reads the command with a shell parser (quotes, `&&`, `;`, `$(...)`, `sh -c`, `git -C <dir>`), not by matching text, so `git commit -m "never push --force"` and `echo git branch -D develop` pass. `guard-outside` reads a command with the same parser. An ask becomes a denial in the cases of [Settings that hold for every guard](/references/hooks/#settings-that-hold-for-every-guard).

## What it answers

| Command | Answer | Rule |
|---|---|---|
| `git branch -D develop` (or `main`, `-d`, `--delete`; `-m` and `-M` too) | deny | `V-W00-001` |
| `git push origin --delete develop`, `git push origin :main` | deny | `V-W00-001` |
| `git push --force origin develop`, `git push -fu origin develop` | deny | `V-W00-001` |
| `git update-ref -d refs/heads/develop` | deny | `V-W00-001` |
| `gh api -X DELETE repos/<owner>/<repo>/git/refs/heads/develop` | deny | `V-W00-001` |
| `gh pr merge <pr> --delete-branch` when `gh pr view` reports the head branch as `develop` or `main` | deny | `V-W00-001` |
| `gh pr create` with no `--base` (`--base <branch>`, `--base=<branch>`, `-B <branch>` and `--help` pass) | deny, with the fix: pass `--base` | `V-W00-001` |
| `git add -A`, `git add --all`, `git add .`, `git add -u`, `git commit -a` past 50 changed paths | deny, with the fix: name the files | `V-W00-001` |
| A package fetched by name: `bunx`, `npx`, `bun x`, `pnpm dlx`, `yarn dlx`, `npm exec`, `bun create`, `bun add -g` | deny | `V-S01-002` |
| An install, link or patch that replaces `@venizia/vulcan` | deny | `V-S01-001` |
| `git commit`, `gh pr create` or `glab mr create` with no active flow, when the project logs events and sets a key | deny, with the fix | `V-P02-002` |
| `git reset --hard` | ask | `V-W00-001` |
| `git push --force` of another branch, and `git push --mirror` | ask | `V-W00-001` |
| `git branch -D <branch>` when the branch is not merged into the current one | ask | `V-W00-001` |

A denial the agent can repair itself carries its fix and prints it as `Write it again: ...`; a denial only a person can lift says to hand it over. The package rows are [below](#the-package-manager-and-the-guard-package) and the flow rule in [Boards and flows](/guides/scenarios/board-and-flows).

A package fetched by name passes when it is a scoped package (`@scope/name`), is in `guard.runners.allow`, or is the `--no-install` form of `bun x` for a bin that `node_modules/.bin` holds here or above. That form takes no flag other than `--bun` and `--silent`. The message says to run `bun node_modules/.bin/<bin>` from the project root.

## Stages and pushes

- The blanket stage denial counts changed paths with `git status --porcelain --untracked-files=all`, one line per file, and applies past 50. A stage of named paths (`git add src/a.ts`) and `git add -p` pass.
- `git add -A api web` counts both folders together, and `cd x && git add -A` is checked in the folder the session started in.
- A plain `git push` asks for a branch the project lists in `guard.git.askPush`.
- A force-push or a delete of `develop` or `main` is denied once, not also asked about.

| Option | Meaning | Default |
|---|---|---|
| `guard.git.askPush` | Branch names a plain `git push` asks about, `*` for any run of characters, such as `['develop', 'main', 'release/*']` | `[]` |
| `guard.runners.allow` | Packages a command may fetch by name | `[]` |

## The package manager and the guard package

The `vulcan` command the owner runs comes from `node_modules/@venizia/vulcan`, so whatever puts another package there runs when the owner next uses it. `guard-git` reads the command of `bun`, `npm`, `pnpm` and `yarn` (rule `V-S01-001`) and denies:

- `add`, `install`, `update` or `link` of `@venizia/vulcan` from a source that is not a registry version, range or tag (`file:`, `link:`, `workspace:`, a path, a URL, a git ref, an `npm:` alias).
- `link` or `patch` of it at all, including `bun patch` into the installed copy.
- A folder given to an install (`bun add ./evil`) that holds a package of that name or has no `package.json` to read.
- `--registry`, `--cache-dir` or `--config`, and `BUN_CONFIG_REGISTRY`, `npm_config_registry` or `NPM_CONFIG_REGISTRY`, on an install.

`bun add @venizia/vulcan@^0.5.0`, `bun add left-pad`, `bun install`, `bun remove` and `bun update` pass. This is a first line, not a boundary: an edit of `package.json`, `bunfig.toml`, `.npmrc` or a lockfile is not read, and install scripts an agent adds to a `package.json` run arbitrary code ([What the guards do not stop](/references/hooks/what-the-guards-do-not-stop)).

## How to write a line the guard reads

- **Run the program by its name.** A command whose program comes from a variable, a substitution, a glob or a brace pattern is denied, and `git push` with such a word asks.
- **Wrappers are read past:** `sudo`, `env`, `timeout 5`, `nice`, `nohup`, `xargs` and the others, so `sudo -E git push -f origin main` is denied like the plain command.
- **A heredoc of a commit message is data.** A heredoc fed to a shell (`bash <<EOF`) is a script and is read.
- **Run git and gh in separate calls past four queries.** A line that needs more branch queries than the guard runs is denied, and asks when a literal `for` loop makes the extra queries.

The checks on `.git` writes, aliases, hidden programs, written scripts and shell startup are in the section "What else it checks" of [guard-writes](/references/hooks/guard-writes). The full reading rules, quoting forms and limits are in the knowledge bundle of the repository.

## What it does not follow

- A line it cannot read is denied, not allowed by silence: a quote, `$(...)`, `${...}` or arithmetic that never closes, a `<<` with no delimiter word, nesting past 64 levels. The agent writes it again, so no person is asked.
- A line over the budget is denied the same way: 2,000 commands, 20,000 words or 100,000 characters, and four levels of `sh -c`, `eval`, `watch`, `$(...)` and `env -S`.
- One branch check that fails or times out (five seconds) lets the command pass; a line that needs more than four checks is denied.
- When the guard crashes or times out, a shell call is denied, except `bun install` and `vulcan project sync`; a write or an edit asks, or is denied where asks are held ([How the hooks fail](/references/hooks/#how-the-hooks-fail)).
- `VULCAN_GUARDS=off` in the environment switches off `guard-git`, `guard-outside` and the flow rule for a session. It never switches off `guard-writes`, and a guard that failed to load does not read it.
