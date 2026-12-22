<p align="center">
  <a href="https://vulcan.venizia.ai">
    <img src="https://vulcan.venizia.ai/readme/vulcan-cli.webp" alt="@venizia/vulcan - One setup, one workflow and one set of rules for every coding agent." width="100%">
  </a>
</p>

<h1><sub><sup>@venizia/vulcan</sup></sub></h1>

[![npm](https://img.shields.io/npm/v/@venizia/vulcan.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan) [![License: MIT](https://img.shields.io/badge/License-MIT-3DA639.svg?style=flat-square)](LICENSE.md) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.5.0-f472b6.svg?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)

The `vulcan` command and everything it gives a project: rules, guards, skills, knowledge and search for
your coding agents. One pinned devDependency and one config file. Bun-only.

```bash
bun add -d --exact \
  @venizia/vulcan@next \
  @venizia/dev-configs@next
bun node_modules/.bin/vulcan project init
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

`doctor` fails with `[scaffold]` until you describe the project in `.agents/knowledge/index.md` and
delete the `vulcan:scaffold` line; it is the first item `init` lists under `left to do`.

Always run `bun node_modules/.bin/vulcan`: the unscoped npm name `vulcan` belongs to an unrelated package.

## Commands

| You want to | Run |
|---|---|
| Set up a project, or create one from a preset | [`project init`](https://vulcan.venizia.ai/references/commands/init) |
| Write the files your agents read | [`project sync`](https://vulcan.venizia.ai/references/commands/sync) |
| Check that the project follows VULCAN | [`project doctor`](https://vulcan.venizia.ai/references/commands/doctor) |
| Move to another release | [`project upgrade`](https://vulcan.venizia.ai/references/commands/upgrade) |
| Add an app or a library to a monorepo | [`package add`](https://vulcan.venizia.ai/references/commands/add) |
| Find the rule for the work in hand | [`rules search`](https://vulcan.venizia.ai/references/commands/rules) |
| See the work of your agents on one page | [`board show`](https://vulcan.venizia.ai/references/commands/board) |

`vulcan help` lists every command, and [vulcan commands](https://vulcan.venizia.ai/references/commands/) has a page for each,
with the exit codes. Diagnostics go to stderr; a command that produces a result prints only that on
stdout, and `vulcan atlas mcp` is a clean MCP stdio server.

## The project config

`.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    list: ['claude'],
    rules: { 'V-W02-001': 'on-user-word' }, // slot choice: 'on-user-word' | 'read-only'
    // team-shared, committed
    claude: { settings: { permissions: { allow: ['Bash(make test)'] } } },
  },
  knowledge: {
    bundle: '.agents/knowledge',
  },
} satisfies VulcanConfigType;
```

An unknown key is an error, and every error names the file and the field. Each key, with its type and
default: [configuration](https://vulcan.venizia.ai/references/configuration/).

## What ships

| Folder in `base/` | What it holds |
|---|---|
| `rules/` | The [base rules](https://vulcan.venizia.ai/references/rules), one file each; `slots.json` has the wording a project picks |
| `skills/` | The [skills](https://vulcan.venizia.ai/references/skills) an agent loads when the task fits |
| `hooks/`, `extensions/` | The [guards](https://vulcan.venizia.ai/references/hooks/), as hooks and for an agent that loads an extension, such as omp or pi |
| `references/`, `templates/` | The pages the skills link to, and the files `init` starts from |
| `checks/`, `make/` | The wiki link and anchor gates, and the [make targets](https://vulcan.venizia.ai/references/commands/make-targets) |
| `claude/`, `agents.json`, `commit-agents.json` | The shared Claude Code settings, the [agents](https://vulcan.venizia.ai/references/agents) `sync` writes for, and the agent names a [commit check](https://vulcan.venizia.ai/references/commands/commit-check) looks for |

A project **extends** this: it adds rules with bare IDs (the base owns `V-`), skills, hooks and make
targets, and never edits or shadows a shipped one.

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
