---
title: vulcan commands
description: The vulcan scopes and their commands, the exit codes of each, the shipped tools okf and atlas, and the make targets.
---

# vulcan commands

Use `vulcan` to scaffold a project or create a monorepo from a preset, write the agent adapters, check conformance, upgrade, and run okf and atlas. Always run the bin of the project, `bun node_modules/.bin/vulcan`: the name `vulcan` on npm belongs to another package. The bin is linked at the project root only; in a workspace, pass `--app <app folder>` where a command takes one.

```text
$ bun node_modules/.bin/vulcan project doctor
```

`--help` on any scope prints its commands and flags; this page names the scopes and what each command exits with. An unknown command prints `vulcan: unknown command 'foo' - run 'bun node_modules/.bin/vulcan help'` and exits 1.

## The scopes

| Scope | What it is for | Pages |
|---|---|---|
| `project` | This project's VULCAN setup: `init`, `sync`, `doctor` | [init](/references/commands/init), [sync](/references/commands/sync), [doctor](/references/commands/doctor) |
| `project upgrade`, `project clean` | Pin another release; remove what agents left | [upgrade](/references/commands/upgrade), [clean](/references/commands/clean) |
| `package` | The apps and libraries of a monorepo: `add`, `codemod`, `diff` | [add](/references/commands/add), [codemod](/references/commands/codemod), [preset](/references/commands/preset) |
| `agent` | The coding agents on this machine | [agents](/references/commands/agents) |
| `config` | The config file: `effective`, `diff`, `format`, `codemod` | [config](/references/commands/config) |
| `rules` | The rules this project follows: `search`, `get`, `list` | [rules](/references/commands/rules) |
| `check commit`, `check changelog` | Checks that fail a commit or CI | [commit](/references/commands/commit-check), [changelog](/references/commands/changelog) |
| `check runners`, `check layout` | Checks that fail CI | [runners](/references/commands/runners), [layout](/references/commands/layout) |
| `migrate` | Moving packages between releases: `plan`, `apply`, `notes` | [migrate](/references/commands/migrate) |
| `flow` | The pieces of work on the board | [flow](/references/commands/flow) |
| `event` | The agent event log | [event](/references/commands/event) |
| `board` | The page made from the log | [board](/references/commands/board) |
| `page` | One-off HTML pages | [visualize](/references/commands/visualize) |
| `profile` | How you like to work | [profile](/references/commands/profile) |
| `okf`, `atlas` | The shipped tools | [okf and atlas](/references/commands/okf-and-atlas) |

The `make` targets that wrap these commands are on [make targets](/references/commands/make-targets).

## Exit codes

Every command exits `0` on success. A command that runs another program (an install, a sync, a codemod, a tool) returns that program's exit code when it fails: `vulcan okf` with no action exits 2 with its usage.

| Command | Exits 1 | Exits 2 |
|---|---|---|
| `project init` | A refusal, a missing name flag, an unknown argument | A bad `--key` without `--preset` |
| `package add` | A refusal, a missing name flag, an unknown argument | |
| `package codemod` | An unknown argument | An unknown codemod, a folder that does not exist |
| `package diff` | A refusal, an unknown argument, or with `--check` a file that differs or is missing | |
| `project sync` | Invalid config, an unresolved agent choice, a `.claude/settings.json` that is not an object, an unknown argument | |
| `agent` | An unknown agent or subcommand, a missing list, a failed write, `setup` without a terminal, invalid config | An unknown action |
| `page new` | The spec is missing or not renderable, nothing is written, `.agents/local/` is missing or outside the project | |
| `profile` | Cancelled, unreadable, not gitignored, an unknown argument | |
| `config` | The config cannot be loaded, or `format --check` finds a key to move | Bad input, no config to format, a codemod that cannot be reversed |
| `project clean` | An item cannot be removed, an unknown flag | |
| `check commit` | A problem in the message | Bad input |
| `board` | The file cannot be written, `serve` cannot start, `ingest` cannot use its config or data folder | Bad input |
| `event` | The log cannot be written or read | Bad input |
| `project doctor` | Any contract violation, an unknown argument | |
| `project upgrade` | See [upgrade](/references/commands/upgrade#exit-codes) | |
| `check changelog` | An entry does not conform, `notes` finds no version folder, invalid config | Arguments that match no form |
| `migrate` | The plan cannot be made, `apply` is refused, a codemod fails | Another subcommand, a missing `--to`, an unknown flag |
| `rules` | The config cannot be read | Bad arguments |
| `check runners` | A file runs an unscoped package by name | Other arguments, git cannot list the files |
| `check layout` | A new finding, or the check cannot run | Bad arguments |
| `okf`, `atlas` | A missing or unknown tool, an unresolvable package, invalid config | |

`check commit` checks nothing until `check.commit.message` turns a check on, and exits `0` then. `check layout` exits `0` when every finding is in the baseline; `--prune-baseline` exits as a plain run does. `help` and `version` (`--help`, `-h`, `--version`, `-v`) exit `0`.

## See also

- [Configuration](/references/configuration/)
