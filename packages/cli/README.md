<h1 align="center">
  <a href="https://vulcan.venizia.ai">
    <img src="https://vulcan.venizia.ai/readme/vulcan-cli.webp" alt="@venizia/vulcan - One setup, one workflow and one set of rules for every coding agent." width="100%">
  </a>
</h1>

[![npm](https://img.shields.io/npm/v/@venizia/vulcan.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan) [![License: MIT](https://img.shields.io/badge/License-MIT-3DA639.svg?style=flat-square)](LICENSE.md) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.5.0-f472b6.svg?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)

Every coding agent works in its own way. It starts each session without your project's rules, and it can
run a command you never wanted, such as a force-push to `main`.

VULCAN is one setup for all of them. After it, every agent in the repository reads the same rules, gets
the same skills and project knowledge, and has guards that refuse dangerous commands.

## What it looks like

An agent tries this:

```bash
git push --force origin main
```

VULCAN refuses it before it runs, and tells the agent why:

```text
This command is refused by the base rules:
  - V-W00-001: force-pushing to 'main'

Hand the exact command to the owner instead (V-W00-001);
VULCAN_GUARDS=off switches the guards off for a session.
```

This check is called a [guard](https://vulcan.venizia.ai/guides/core-concepts/hooks-and-guards). Guards stop accidents; they
are not a sandbox, and they are not yet verified on Codex, Cursor and Copilot.

## Install

You need [Bun](https://bun.sh) 1.5.0 or newer and a project with a `package.json`.

```bash
bun add -d --exact \
  @venizia/vulcan \
  @venizia/dev-configs
bun node_modules/.bin/vulcan project init
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

| Step | What it leaves in your project |
|---|---|
| `init` | The files your team commits: the config in `.configs/`, `AGENTS.md`, and a page for facts about the project |
| `sync` | The files your own agent reads: its settings with the guards, the skills and the search server. Git ignores them, so each developer runs `sync` |
| `doctor` | Nothing. It checks the setup and lists what is missing |

**The first `doctor` run fails on purpose**: only you can say what your project is. Open
`.agents/knowledge/index.md`, describe the project in a few lines, delete the line that contains
`vulcan:scaffold`, and run `doctor` again.

`@venizia/dev-configs` holds the shared lint and format style that `doctor` checks for.

Starting from nothing? [Create a new project](https://vulcan.venizia.ai/guides/scenarios/new-project) with a backend and a
web app.

## Commands

Run each one as `bun node_modules/.bin/vulcan <command>`. The npm package named only `vulcan` is another
project.

| You want to | Command |
|---|---|
| Set up a project, or create one from a preset | [`project init`](https://vulcan.venizia.ai/references/commands/init) |
| Write the files your agents read | [`project sync`](https://vulcan.venizia.ai/references/commands/sync) |
| Check the setup | [`project doctor`](https://vulcan.venizia.ai/references/commands/doctor) |
| Move to another release | [`project upgrade`](https://vulcan.venizia.ai/references/commands/upgrade) |
| Add an app or a library to a monorepo | [`package add`](https://vulcan.venizia.ai/references/commands/add) |
| Find the rule for the work in hand | [`rules search`](https://vulcan.venizia.ai/references/commands/rules) |
| See the work of your agents on one page | [`board show`](https://vulcan.venizia.ai/references/commands/board) |

[All commands](https://vulcan.venizia.ai/references/commands/), with their flags and exit codes.

## Config

`init` writes a config that works. This is the part about agents, in `.configs/vulcan/agent.mts`:

```ts
import type { VulcanConfig } from '@venizia/vulcan';

export const agent = {
  list: ['claude'],
  // an agent commits or pushes only when you say so
  rules: { 'V-W02-001': 'on-user-word' },
} satisfies VulcanConfig.AgentType;
```

[Every key](https://vulcan.venizia.ai/references/configuration/), with its type and default.

## Read next

- [What VULCAN is](https://vulcan.venizia.ai/guides/get-started/what-is-vulcan), and what it does not do
- [Your first day with it](https://vulcan.venizia.ai/guides/get-started/first-day)
- [The coding agents it sets up](https://vulcan.venizia.ai/references/agents), such as Claude Code, Codex and Cursor
- [Changelog](https://vulcan.venizia.ai/changelogs/)

MIT licensed - see [LICENSE.md](LICENSE.md).

---

<p align="center">
  <a href="https://venizia.ai">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://venizia.ai/assets/logo-white.svg">
      <img src="https://venizia.ai/assets/logo.svg" alt="VENIZIA" height="28">
    </picture>
  </a>
  <br>
  <sub><code>@venizia/vulcan</code> is part of VULCAN, built and maintained by <a href="https://venizia.ai">VENIZIA</a>.</sub>
</p>
