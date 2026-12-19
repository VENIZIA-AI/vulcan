---
title: vulcan commands
description: The vulcan scopes and their commands, the exit codes of each, the shipped tools okf and atlas, and the make targets.
---

# vulcan commands

Use `vulcan` to scaffold a project or create a monorepo from a preset, write the agent adapters, check conformance, upgrade, and run okf and atlas. Always run the bin of the project, `bun node_modules/.bin/vulcan`: the name `vulcan` on npm belongs to another package. The bin is linked at the project root only; in a workspace, pass `--app <app folder>` where a command takes one.

```text
$ bun node_modules/.bin/vulcan project doctor
```

`--help` on any scope prints its commands and descriptions, except `okf` and `atlas`, which pass `--help` to the pinned tool. `vulcan help [<scope>]` does the same for a scope. An unknown top-level command prints `vulcan: unknown command 'foo' - run 'bun node_modules/.bin/vulcan help'` and exits 1; an unknown action on a known scope exits 2, and `event`, `flow` and `migrate` with no action print their usage and exit 2.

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
| `migrate` | Moving packages between releases: `plan`, `apply`, `notes` | [migrate](/references/commands/migrate), [changelog](/references/commands/changelog) |
| `flow` | The pieces of work on the board | [flow](/references/commands/flow) |
| `event` | The agent event log | [event](/references/commands/event/) |
| `board` | The page made from the log | [board](/references/commands/board) |
| `page` | One-off HTML pages | [visualize](/references/commands/visualize) |
| `profile` | How you like to work | [profile](/references/commands/profile) |
| `okf`, `atlas` | The shipped tools | [okf and atlas](/references/commands/okf-and-atlas) |

The `make` targets that wrap these commands are on [make targets](/references/commands/make-targets).

## Exit codes

- `0`: the command worked.
- `1`: the command found a problem or failed.
- `2`: the call itself is wrong (an unknown action, a missing or bad flag).

Some commands give `1` for an unknown argument and others `2`, so a script should test for zero or not zero. A command that runs another program (an install, a sync, a tool) returns that program's exit code when it fails, except `project init` without `--preset`, which returns `1` when its install fails.

The commands a CI job or a hook runs, with what fails them and what does not:

| Command | Fails (exit 1) when | Does not fail when |
|---|---|---|
| `project doctor` | Any contract violation, or an unknown argument | The project follows VULCAN |
| `package diff --check` | A file differs from the preset or is missing | You leave out `--check`: it reports and exits 0 |
| `config format --check` | A key is out of the canonical order | The order is right (no config to format is exit 2) |
| `check commit` | The message has an agent signature or breaks the subject shape | `check.commit.message` leaves the check off, or the project has no config |
| `check changelog` | An entry does not conform, or the codemod names cannot be checked | Every entry conforms |
| `check runners` | A tracked file runs an unscoped package by name | No file does; git unable to list the files is exit 2 |
| `check layout` | A finding is not in the baseline | The finding is in the baseline, or is a `long-file` warning |
| `okf check` | The bundle has an error | Only warnings print, with `--strict` too |
| `migrate plan`, `migrate apply` | The plan cannot be made, `apply` is refused, or a codemod fails | A flag with no value or for the other action is exit 2 |
| `event ship` | The transport is halted, or another shipper holds its lock | The transport is idle, done or not active (exit 0) |

`check commit` with a config and no generated manifest yet refuses agent signatures, and exits 1 on one, until `vulcan project sync` writes the manifest. `vulcan help` and `vulcan version` exit 0; `vulcan help` with an unknown scope exits 2. The exit codes of the other commands are on their pages.

## See also

- [Configuration](/references/configuration/)
