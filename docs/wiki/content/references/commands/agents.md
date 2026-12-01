---
title: vulcan agent
description: Show, add, remove or re-choose the coding agents you use on this machine, and write or take back their adapters.
---

# vulcan agent

Use this page to see which coding agents this machine uses, to add or drop one, or to re-choose the whole set, and to write or take back their adapters. Which agents you use is your choice on your machine, stored in `.agents/local/profile.json` (not committed). `vulcan agent` changes that choice without retyping the whole list. In scripts, [`vulcan project sync --agents <list>`](/references/commands/sync#choosing-your-agents) is the same thing.

Run `vulcan agent` to see what is chosen and what exists. The `detected` line lists what this machine has, so yours differs:

```text
$ bun node_modules/.bin/vulcan agent
chosen on this machine: claude
detected: claude, omp, codex, copilot-vscode
claude          Claude Code          MCP .mcp.json                  skills .claude/skills
omp             omp (oh-my-pi)       MCP .mcp.json                  skills .agents/skills
codex           Codex                MCP .codex/config.toml         skills .agents/skills
cursor          Cursor               MCP .cursor/mcp.json           skills .agents/skills
copilot-cli     Copilot CLI          MCP .mcp.json                  skills .agents/skills
copilot-vscode  Copilot in VS Code   MCP .vscode/mcp.json           skills .agents/skills
antigravity     Antigravity CLI      MCP .agents/mcp_config.json    skills .agents/skills
pi              Pi                   MCP .pi/mcp.json               skills .agents/skills
```

## Commands

| Command | What it does |
|---|---|
| `vulcan agent` or `vulcan agent list` | Prints the chosen and detected agents and a table of every agent. Writes nothing |
| `vulcan agent add pi,cursor` | Adds to the stored list and writes the adapters of the new agents |
| `vulcan agent remove cursor` | Removes from the list and takes back what `sync` created for that agent |
| `vulcan agent setup` | Asks again as a checkbox menu. Needs a terminal |

- `vulcan agent list` prints the agents chosen on this machine, the ones it detected, and the table of every agent with the MCP file and skills folder it reads.
- `vulcan agent setup` shows your earlier choice ticked (`chosen before`). Enter keeps it, space ticks or unticks, nothing ticked is `none`. A plain terminal takes a typed list instead.

`--dry-run` prints what would change and writes nothing. The ids are `claude`, `omp`, `codex`, `cursor`, `copilot-cli`, `copilot-vscode`, `antigravity` and `pi`. An unknown id is refused. `none` is refused for `add` and `remove`; use `sync --agents none` for an empty list.

## Adding an agent

`add` writes the adapters of the new agents and prints one line per file. A file that did not change is `unchanged`:

```text
$ bun node_modules/.bin/vulcan agent add pi
  unchanged CLAUDE.md
  unchanged .claude/settings.json
  unchanged .claude/skills/build-a-feature
  unchanged .claude/skills/docs-update
  unchanged .claude/skills/docs-writing
  unchanged .claude/skills/fix-a-bug
  unchanged .claude/skills/plan-a-change
  unchanged .claude/skills/report-back
  unchanged .claude/skills/research
  unchanged .claude/skills/retro
  unchanged .claude/skills/review-a-change
  unchanged .claude/skills/ship
  unchanged .claude/skills/visualize-work
  unchanged .mcp.json
  created   .agents/skills/build-a-feature
  created   .agents/skills/docs-update
  created   .agents/skills/docs-writing
  created   .pi/mcp.json
  unchanged .agents/local/vulcan.manifest.json
  unchanged .agents/atlas.manifest.json
  unchanged AGENTS.md
  replaced  .agents/local/profile.json
  replaced  .git/info/exclude
  note      pi: Pi loads .pi/mcp.json and .agents/skills only after you trust this project: start pi here and answer the trust prompt.
```

## Removing an agent

`remove` takes back what `sync` made for that agent:

```text
$ bun node_modules/.bin/vulcan agent remove pi
  removed   .pi/mcp.json
  removed   .agents/skills/docs-writing
  removed   .agents/skills/build-a-feature
  removed   .agents/skills/docs-update
  unchanged CLAUDE.md
  unchanged .claude/settings.json
  unchanged .claude/skills/build-a-feature
  unchanged .claude/skills/docs-update
  unchanged .claude/skills/docs-writing
  unchanged .claude/skills/fix-a-bug
  unchanged .claude/skills/plan-a-change
  unchanged .claude/skills/report-back
  unchanged .claude/skills/research
  unchanged .claude/skills/retro
  unchanged .claude/skills/review-a-change
  unchanged .claude/skills/ship
  unchanged .claude/skills/visualize-work
  unchanged .mcp.json
  unchanged .agents/local/vulcan.manifest.json
  unchanged .agents/atlas.manifest.json
  unchanged AGENTS.md
  replaced  .agents/local/profile.json
  replaced  .git/info/exclude
```

## What remove takes back

Remove takes back only what `sync` created for that agent, and only while it is still what `sync` wrote:

| Created for the agent | On remove |
|---|---|
| A MCP file that holds only the atlas entry (see below) | Deleted; its agent folder too when left empty (see below) |
| The root `.mcp.json` of Claude Code, omp and Copilot CLI, when no remaining agent reads it | The atlas entry is taken out; the file is deleted if nothing else is in it (see below) |
| The atlas entry merged into a file that has your servers or keys | The atlas key is taken out, the rest stays |
| The block between `# vulcan:atlas:start` and `# vulcan:atlas:end` in `.codex/config.toml` | The block is taken out; the file is deleted if nothing else is in it |
| The shipped-skill links in `.agents/skills` | Removed unless another chosen agent reads the same folder; your own skills are never touched |
| `CLAUDE.md`, the settings `sync` wrote in `.claude/settings.json`, the links in `.claude/skills` | The shim is deleted only if it is the single line `@AGENTS.md`; your own keys in the settings stay |
| The agent's lines in `.git/info/exclude` | Dropped when the block is rewritten |

MCP files that hold only the atlas entry are `.cursor/mcp.json`, `.pi/mcp.json`, `.agents/mcp_config.json` and `.vscode/mcp.json`. When such a file is deleted, its folder is removed too if it is left empty, for example `.cursor`, `.pi` or `.vscode`. `.agents` is not removed this way.

A tracked `.mcp.json` is left: `skipped   .mcp.json (tracked by git - left alone)`.

`.claude/settings.json` is deleted when only what `sync` wrote was in it. Otherwise only those settings are taken out, and your own stay.

An atlas entry that is not the one `sync` wrote (you changed it) is left, and the line says so: `skipped   .cursor/mcp.json (the atlas entry is not the one sync wrote - left alone)`. The same cleanup runs when `sync --agents <list>` leaves out an agent that was stored before. The `AGENTS.md` Atlas block belongs to the project, not to an agent, so it stays.

## When it fails

An agent that is already chosen (`add`) or not chosen (`remove`) is named on stderr, nothing else happens and the exit code is `0`: `vulcan agent: already chosen: pi`.

- An id that does not exist exits `1`:

```text
$ bun node_modules/.bin/vulcan agent add nope
vulcan agent: unknown agent 'nope' - one of: claude, omp, codex, cursor, copilot-cli, copilot-vscode, antigravity, pi, none
```

- `vulcan agent setup` without a terminal exits `1`.
- `add` or `remove` without a list of agents exits `1`.
