---
title: guard-git
description: What the guard-git hook refuses and asks about in git, gh, and package manager commands, and how to write a line it can read.
---

# guard-git

`guard-git` runs inside the `guard` hook ([Hooks](/references/hooks/)). It parses shell commands (quotes, `&&`, `;`, `$(...)`, `sh -c`, `git -C <dir>`) rather than matching raw text, so `git commit -m "never push --force"` and `echo git branch -D develop` pass. `guard-outside` shares this parser. For when asks become denials and failure behavior, see [Settings that hold for every guard](/references/hooks/#settings-that-hold-for-every-guard) and [How the hooks fail](/references/hooks/#how-the-hooks-fail).

## What it does

| Command | Decision | Rule |
|---|---|---|
| `git branch -D develop` (or `main`, `-d`, `--delete`, `-m`, `-M`) | deny | `V-W00-001` |
| `git push origin --delete develop`, `git push origin :main` | deny | `V-W00-001` |
| `git push --force origin develop`, `git push -fu origin develop` | deny | `V-W00-001` |
| `git update-ref -d refs/heads/develop` | deny | `V-W00-001` |
| `gh api -X DELETE repos/<owner>/<repo>/git/refs/heads/develop` | deny | `V-W00-001` |
| `gh pr merge <pr> --delete-branch` when `gh pr view` reports head branch `develop` or `main` | deny | `V-W00-001` |
| `gh pr create` or `new` without `--base` (`--base`, `-B`, `-h`, `--help` pass) | deny (with fix) | `V-W00-001` |
| Package fetched by name: `bunx`, `pnpx`, `npx`, `bun x`, `pnpm dlx`, `yarn dlx`, `npm exec`, `npm init`, `npm create`, `pnpm create`, `yarn create`, `bun create`, `bun add -g` | deny (with fix) | `V-S01-002` |
| Shell fed from unseen input: `curl <url> \| bash`, `bash <(curl <url>)` | deny (with fix) | `V-W00-001` |
| Install, link, or patch replacing `@venizia/vulcan` | deny (with fix) | `V-S01-001` |
| `git commit`, `gh pr create`, or `glab mr create` with no active flow (when events and project key are configured) | deny (with fix) | `V-P02-002` |
| `git reset --hard` | ask | `V-W00-001` |
| `git push --force` (other branches) and `git push --mirror` | ask | `V-W00-001` |
| `git branch -D <branch>` when not merged into current branch | ask | `V-W00-001` |

Self-repairable denials print `Write it again: ...`; owner-only denials tell you to hand the command over. See [Boards and flows](/guides/scenarios/board-and-flows) for `V-P02-002`.

A package fetched by name passes when it is a scoped package (`@scope/name`), is in `guard.runners.allow`, or is the `--no-install` form of `bun x` for a bin that `node_modules/.bin` holds here or above. That form takes no flag other than `--bun` and `--silent`. The message says to run `bun node_modules/.bin/<bin>` from the project root.

## Pushes and options

A plain `git push` asks for branches matching `guard.git.askPush`. A force-push or delete of `develop` or `main` is denied once, not also asked about.

| Option | Meaning | Default |
|---|---|---|
| `guard.git.askPush` | Branch patterns a plain `git push` asks about (`*` matches any characters, e.g. `['develop', 'main', 'release/*']`) | `[]` |
| `guard.runners.allow` | Unscoped packages commands may fetch by name | `[]` |

## The package manager and the guard package

Because the owner's `vulcan` binary runs from `node_modules/@venizia/vulcan`, `guard-git` inspects `bun`, `npm`, `pnpm`, and `yarn` (`V-S01-001`) and denies:

- `add`, `install`, `update`, or `link` of `@venizia/vulcan` from anything other than a registry version, range, or tag (`file:`, `link:`, `workspace:`, paths, URLs, git refs, `npm:` aliases).
- Any `link` or `patch` of `@venizia/vulcan`, including `bun patch` into the installed copy.
- Installing a local folder (`bun add ./evil`) whose `package.json` names `@venizia/vulcan` or cannot be read.
- `--registry`, `--cache-dir`, `--config`, `BUN_CONFIG_REGISTRY`, `npm_config_registry`, or `NPM_CONFIG_REGISTRY` on an install command.

`bun add @venizia/vulcan@^0.5.0`, `bun add left-pad`, `bun install`, `bun remove`, and `bun update` pass. Bare archive specs (`.tgz`, `.tar`, `.tar.gz` without `name@`), edits to `package.json`/`bunfig.toml`/`.npmrc`/lockfiles, and install scripts are not checked ([What the guards do not stop](/references/hooks/what-the-guards-do-not-stop)).

## How to write a line the guard reads

- **Call programs by literal name.** Programs built from variables, substitutions, globs, or braces are denied; `git push` with such a word asks.
- **Wrappers do not hide commands.** The parser reads past `sudo`, `env`, `timeout 5`, `nice`, `nohup`, `xargs`, and similar launchers.
- **Commit-message heredocs are data.** Heredocs fed to a shell (`bash <<EOF`) are parsed as scripts.
- **Stay within four branch queries per line.** More than 4 `git`/`gh` queries denies the line (or asks whenever a literal `for` loop expanded a `git` call on the line). Split them into separate calls.

Checks for `.git` writes, aliases, hidden programs, written scripts, and shell startup live in [guard-writes](/references/hooks/guard-writes#what-else-it-checks).

## What it does not follow

- **Unreadable syntax is denied:** unclosed quotes, `$(...)`, `${...}`, or arithmetic; missing heredoc delimiter; nesting past 64 levels.
- **Over-budget lines are denied:** more than 2,000 commands, 20,000 words, or 100,000 characters, or more than 4 nested levels of `sh -c`, `eval`, `watch`, `$(...)`, and `env -S`.
- **Single branch query failure or timeout (5 s):** lets the command pass.
- **`VULCAN_GUARDS=off`:** disables `guard-git`, `guard-outside`, and the flow rule for a session, never `guard-writes`.
