---
title: What is VULCAN
description: VULCAN is the rules and workflow centre for coding agents in a repository - what it offers today, how mature each part is, and what it does not do.
---

<script setup>
import { COUNTS } from '../../../site/.vitepress/theme/home-content'

const glance = [
  { title: `${COUNTS.rules} base rules`, text: 'In five groups. A block in AGENTS.md summarises the ones that must not be skipped.' },
  { title: `${COUNTS.skills} skills`, text: 'Workflows an agent loads when the task matches.' },
  { title: `${COUNTS.agents} coding agents`, text: 'Each developer chooses theirs on their own machine.' },
  { title: `${COUNTS.tools} atlas tools`, text: 'An MCP server that searches your docs, changelogs and symbols.' },
]
</script>

# What is VULCAN

Coding agents start every session with no memory of your rules and project facts, so every project rebuilds that setup alone. VULCAN is the rules and workflow centre for the coding agents in your repository: install it once per project, and the project gets the same rules, guards, skills, project knowledge and search. It is built for [VENIZIA](https://venizia.ai) projects whose teams want that setup written once and shared.

Install it with four commands:

```bash
bun add -d --exact @venizia/vulcan
bun node_modules/.bin/vulcan project init
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

- `bun add -d --exact @venizia/vulcan` installs VULCAN as a dev dependency pinned to an exact version.
- `vulcan project init` writes the project layer - the set of files VULCAN manages for the project, including the config and the knowledge root. Run it where a `package.json` exists; it also installs the shared style package and, in a single-package project, the lint tools it lacks, as pinned dev dependencies ([init reference](/references/commands/init)).
- `vulcan project sync` writes the files your agents read.
- `vulcan project doctor` checks the result.

`doctor` fails with `[scaffold]` until you describe the project in `.agents/knowledge/index.md` and delete the `vulcan:scaffold` line; it is the first item `init` lists under `left to do`.

> [!NOTE]
> VULCAN needs Bun 1.5.0 or newer.
> It sets up seven coding agents: Claude Code, omp, Codex, Cursor, Copilot (CLI and in VS Code), Antigravity and Pi. Each developer chooses theirs on their own machine ([Coding agents](/references/agents)).

<AtAGlance :items="glance" />

## What you get today

| Part                                                                     | What it does                                                                                                 | Where to read more                                           |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| [Base rules](/guides/core-concepts/rules-and-slots)                      | 48 rules in five groups; a block in `AGENTS.md` summarises the ones that matter most                         | `node_modules/@venizia/vulcan/base/rules/`, `.agents/rules/` |
| [Guards](/guides/core-concepts/hooks-and-guards)                         | Hooks that ask or refuse before certain risky actions                                                        | `vulcan project sync` and `guard` in the config              |
| [Skills](/references/skills)                                             | 11 workflows an agent loads when the task matches, such as plan, build, fix, review and ship                 | `vulcan project sync` links them                             |
| [The owner and the reply shape](/guides/core-concepts/owner-and-replies) | The agent is told to answer its owner (the person it works for) in a fixed shape and in the owner's language | `agent.owner` in the config, `vulcan profile`                |
| [Work items](/guides/core-concepts/work-items)                           | A template for a unit of work a person can read and a fresh agent can do                                     | `base/references/work-item.md`                               |
| [Knowledge bundle](/guides/core-concepts/knowledge-bundle)               | Markdown facts about your project, checked in Open Knowledge Format v0.2                                     | `vulcan okf`                                                 |
| [atlas](/guides/core-concepts/atlas)                                     | An MCP server with 7 tools that searches your docs, changelogs and symbols                                   | `vulcan atlas mcp`                                           |
| [doctor](/references/commands/doctor)                                    | Checks that the repository follows the contract                                                              | `vulcan project doctor`                                      |
| Presets for apps and libraries                                           | `vulcan package add` creates an app or a shared library from a framework preset                              | [commands](/references/commands/)                            |
| Housekeeping                                                             | `vulcan project clean` lists leftover scratch items older than a day; `--yes` removes them                   | [commands](/references/commands/)                            |
| Pages                                                                    | `vulcan page new` makes a small HTML page from a JSON spec                                                   | [commands](/references/commands/)                            |

On the agents they run on, the guards ask or refuse before, for example, a database write or a deploy command that VULCAN lists, a force-push to `develop` or `main`, or some file writes outside the project.

The base rules fall into five groups: write boundaries, security, process, build and coding style.

MCP, the protocol of the atlas server, is how a coding agent calls outside tools. atlas can also search the docs, changelogs and symbols of other projects.

A framework preset is a ready-made setup for a framework. `vulcan package diff` shows where an app drifted from its preset.

`vulcan project clean` removes nothing without `--yes`. In Claude Code, the start of a session also clears stale temporary files and some other leftovers on its own, at most once a day ([what clean covers](/references/commands/clean)).

## What VULCAN does not do

- It is not a tooling OS: it has no deploy command, and it does not replace your tools. It does run some commands for you during setup: `package add` and `init --preset` run `bun install` at the repository root and the preset's check scripts (`bun run <check>`, such as `typecheck` or `test`) in the new app or library.
- It does not write to your database. On the agents they run on, the guards ask or refuse before an agent runs a database write command that VULCAN lists. In an auto mode an ask can be approved with no person answering; [`guard.asks: 'deny'`](/references/configuration/#guard-asks) and `vulcan project sync` make it a refusal.
- The guards are not a sandbox. They catch many accidental commands, not all of them, and they do not stop a determined one.
- The atlas server does not read `vulcan.config.*` itself: `vulcan atlas` loads (runs) the config and hands atlas a manifest. atlas does not execute your source files. To read symbols it loads the project's own TypeScript from `node_modules`, and `atlas migrate apply` runs the codemod binaries from the app's `node_modules`. It reads the manifest, the files the manifest lists, installed packages, and remote sources and npm tarballs it fetches.

## How mature it is

VULCAN is on the 0.5.0 prerelease line: the config schema and the commands can still change between releases, breaking changes included, so run `vulcan project sync` after every upgrade. 0.5.0 refuses the old flat config shape until you move it into the new groups: run `bun node_modules/.bin/vulcan config codemod config-groups . --write` (without `--write` it only lists what it would write; see [the config command](/references/commands/config)). It has other breaking changes with their own steps, and not every changelog entry says what to do: read the [changelog](/changelogs/) before you upgrade.

What has been run, and what has not:

| Part                  | Checked                                                                                                          | Not checked                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Guards                | Claude Code, omp (with a real model), Antigravity; pi through its SDK with a scripted provider, not a real model | **NOT VERIFIED**: Codex, Cursor and Copilot guards; the ask prompt in interactive use on omp, pi and Antigravity |
| Rules, skills, doctor | Covered by the test suite and the release gates                                                                  | The shipped skills have no measured effect on the quality of an agent's work                                     |
| atlas, okf            | Tests, and a smoke that installs the packed tarball and talks to it                                              | Windows                                                                                                          |
| Owner reply shape     | Tests and daily use on Claude Code                                                                               | Languages other than English with real transcripts                                                               |

The Codex, Cursor and Copilot guards were built from their documentation and unit tests and were never run. The checks on omp, pi and Antigravity saw refusals; they did not cover the guard that asks before the commands VULCAN lists.

The [changelog](/changelogs/) lists what changed in each release; it does not systematically say what was verified or left open.

## Three packages, one install

Of these three, a project installs only `@venizia/vulcan`. The other two ship inside it as dependencies, and all three share one version.

| Package                 | What it provides                                                               |
| ----------------------- | ------------------------------------------------------------------------------ |
| `@venizia/vulcan`       | The `vulcan` CLI, base rules, hooks, skills and configuration schemas          |
| `@venizia/vulcan-okf`   | Open Knowledge Format v0.2 checks, generator and coverage tool                 |
| `@venizia/vulcan-atlas` | The MCP server that indexes and searches documentation, changelogs and symbols |

## What a project looks like

These are the main files of a single-package repository after `vulcan project init` and `vulcan project sync` with Claude Code. The [init reference](/references/commands/init) lists what `init` writes.

```text
./AGENTS.md                      # committed: points agents to the rules and facts
./.agents/rules/                 # committed: your project's own rules
./.agents/knowledge/index.md     # committed: your project's facts
./.configs/vulcan.config.mts     # committed: configuration, with its modules in .configs/vulcan/
./CLAUDE.md                      # gitignored: written by sync for Claude Code
./.claude/                       # gitignored: written by sync for Claude Code
./.agents/local/                 # gitignored: files of this machine
./.agents/tmp/                   # gitignored: scratch files
```

A single-package repository also gets `.configs/linters/lint.toml`; a monorepo keeps it in each app. Every project gets `.configs/formatters/fmt.toml`. What else `sync` writes depends on the agents you choose (omp, pi, Antigravity and Codex get a guard file). See the [project layer guide](/guides/core-concepts/the-project-layer) for the full contract.

## The loop

Day to day, you edit the config and re-run two commands:

```bash
# edit the config: .configs/vulcan.config.mts or its modules in .configs/vulcan/
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

## Where next

- [Adopt VULCAN in a project](/guides/get-started/adopt-vulcan) - install, configure, and meet the contract.
- [First day with VULCAN](/guides/get-started/first-day) - learn the daily workflow for developers and agents.
- [The commands](/references/commands/) - every command and flag.
