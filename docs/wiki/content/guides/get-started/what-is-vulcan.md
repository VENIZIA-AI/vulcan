---
title: What is VULCAN
description: VULCAN is the rules and workflow center for coding agents in a repository, with what it offers today, how mature each part is, and what it does not do.
---

<script setup>
import { COUNTS } from '../../../site/.vitepress/theme/home-content'

const glance = [
  { title: `${COUNTS.rules} base rules`, text: 'In five groups. Summarized in AGENTS.md.' },
  { title: `${COUNTS.skills} skills`, text: 'Workflows an agent loads when the task matches.' },
  { title: `${COUNTS.agents} coding agents`, text: 'Chosen per developer, per machine.' },
  { title: `${COUNTS.tools} atlas tools`, text: 'MCP search over docs, changelogs, and symbols.' },
]
</script>

# What is VULCAN

Coding agents start every session with no memory of your rules or project facts. VULCAN installs once per repository so every agent shares the same rules, guards, skills, knowledge bundle, and search.

```bash
bun add -d --exact @venizia/vulcan
bun node_modules/.bin/vulcan project init
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

`vulcan project init` requires a `package.json` and installs `@venizia/dev-configs` (exact pin) if missing. `doctor` fails with a `[scaffold]` violation until you replace the placeholder in `.agents/knowledge/index.md` and delete the `vulcan:scaffold` line.

> [!NOTE]
> VULCAN needs Bun 1.5.0 or newer. It supports seven coding agents: Claude Code, omp, Codex, Cursor, Copilot (CLI and VS Code), Antigravity, and Pi ([Coding agents](/references/agents)).

<AtAGlance :items="glance" />

## What you get today

| Part | What it does |
| --- | --- |
| [Base rules](/guides/core-concepts/rules-and-slots) | 48 rules in five groups (write boundaries, security, process, build, coding style); `AGENTS.md` summarizes the key ones |
| [Guards](/guides/core-concepts/hooks-and-guards) | Hooks that ask or refuse before listed risky commands (database writes, deploys, force-push to `develop`/`main`, writes outside the project); see [Which agents are guarded](/guides/get-started/first-day#which-agents-are-guarded) |
| [Skills](/references/skills) | 11 workflows an agent loads on matching tasks (`plan`, `build`, `fix`, `review`, `ship`, and others) |
| [Owner reply shape](/guides/core-concepts/owner-and-replies) | Tells the agent to reply to its owner in a fixed shape and language (`agent.owner`, `vulcan profile`) |
| [Work items](/guides/core-concepts/work-items) | Template for a unit of work a person can read and a fresh agent can execute |
| [Knowledge bundle](/guides/core-concepts/knowledge-bundle) | Project facts in Open Knowledge Format (OKF) v0.2, checked with `vulcan okf check` |
| [atlas](/guides/core-concepts/atlas) | An MCP server with 7 tools that searches docs, changelogs, and symbols (own and other projects) |
| [doctor](/references/commands/doctor) | Checks that the repository follows the project contract |
| Presets | `vulcan package add` creates apps or shared libraries from framework presets; `vulcan package diff` checks drift |
| Housekeeping | `vulcan project clean` lists stale scratch items (`--yes` deletes); Claude Code session start also cleans daily ([details](/references/commands/clean)) |
| Pages | `vulcan page new` renders a small HTML page from a JSON spec |

## What VULCAN does not do

- It is not a tooling OS or deployer. During setup, `package add` and `init --preset` run `bun install` and the preset's check scripts (`bun run <check>`).
- It does not write to your database. Guards ask or refuse before listed database write commands. In auto mode, an ask can be approved without a human: set [`guard.asks: 'deny'`](/references/configuration/guard#guard-asks) and run `vulcan project sync` to force a refusal.
- Guards are not a sandbox. They catch accidental commands, not determined ones.
- The atlas server does not read `vulcan.config.*` directly: `vulcan atlas` loads (runs) the config and passes a manifest. Atlas does not execute your source files, but loads TypeScript from `node_modules` to read symbols, and `atlas migrate apply` runs codemod binaries from the app's `node_modules`. It also reads manifest-listed files, installed packages, remote sources, and fetched npm tarballs.

## How mature it is

The stable line is 0.5 (pre-1.0). Config schemas and commands can still break between releases. Read the [changelog](/changelogs/) and [Upgrade VULCAN](/guides/scenarios/upgrade) before upgrading, and run `vulcan project sync` afterward. Breaking items in 0.5.0+ include migration steps.

| Part | Checked | Not checked |
| --- | --- | --- |
| Guards | Claude Code, omp (real model), Antigravity; pi via SDK with scripted provider | **NOT VERIFIED**: Codex, Cursor, and Copilot guards; interactive ask prompt on omp, pi, and Antigravity |
| Rules, skills, doctor | Test suite and release gates | Measured effect of skills on agent work quality |
| atlas, okf | Tests and tarball install smoke test | Windows |
| Owner reply shape | Tests and daily use on Claude Code | Non-English real transcripts |

NOT VERIFIED means built from agent documentation and unit tests, never run in that agent. Checks on omp, pi, and Antigravity verified force-push refusal on all three and outside-write refusal on omp and pi, not `guard-writes` asks.

## Three packages, one install

Install only `@venizia/vulcan`. The other two ship inside it at the same version:

| Package | What it provides |
| --- | --- |
| `@venizia/vulcan` | CLI, base rules, hooks, skills, and config schemas |
| `@venizia/vulcan-okf` | OKF v0.2 checks, generator, and coverage tool |
| `@venizia/vulcan-atlas` | MCP server for docs, changelogs, and symbols |

## What a project looks like

Main files of a single-package repository after `init` and `sync` with Claude Code (full list in [init reference](/references/commands/init) and [project layer](/guides/core-concepts/the-project-layer)):

```text
./AGENTS.md                      # committed: rules and facts pointer
./.agents/rules/                 # committed: project rules
./.agents/knowledge/index.md     # committed: project facts
./.configs/vulcan.config.mts     # committed: config (modules in .configs/vulcan/)
./.configs/formatters/fmt.toml   # committed: formatter config
./.configs/linters/lint.toml     # committed: single-package only (per app in monorepos)
./CLAUDE.md                      # gitignored: written by sync for Claude Code
./.claude/                       # gitignored: written by sync for Claude Code
./.agents/local/                 # gitignored: machine-local state
./.agents/tmp/                   # gitignored: scratch files
```

Day to day, edit `.configs/vulcan.config.mts` (or `.configs/vulcan/`), then run:

```bash
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

## Where next

- [Adopt VULCAN](/guides/get-started/adopt-vulcan)
- [First day with VULCAN](/guides/get-started/first-day)
- [Commands reference](/references/commands/)
