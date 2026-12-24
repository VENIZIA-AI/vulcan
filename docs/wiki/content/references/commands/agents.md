---
title: vulcan agent
description: Show, add, remove, or re-choose the coding agents on this machine and manage their adapters.
---

# vulcan agent

Manages which coding agents this machine uses (stored in gitignored `.agents/local/profile.json`) and writes or removes their adapters. For scripts, [`vulcan project sync --agents <list>`](/references/commands/sync#choosing-your-agents) does the same thing.

```bash
bun node_modules/.bin/vulcan agent
bun node_modules/.bin/vulcan agent add pi,cursor
bun node_modules/.bin/vulcan agent remove cursor
bun node_modules/.bin/vulcan agent setup
```

| Command | Action |
| --- | --- |
| `vulcan agent` / `list` | Prints chosen agents, detected agents, and every agent's MCP file and skills folder. Writes nothing. |
| `vulcan agent add <ids>` | Comma-separated ids. Adds them to the stored list and writes their adapters. |
| `vulcan agent remove <ids>` | Comma-separated ids. Removes them and takes back what `sync` created for them. |
| `vulcan agent setup` | Interactive checkbox menu (previous choice ticked). Needs a terminal; plain terminal takes a typed list. |

- `--dry-run` prints planned changes and writes nothing.
- Valid ids: `claude`, `omp`, `codex`, `cursor`, `copilot-cli`, `copilot-vscode`, `antigravity`, `pi`.
- `none` is refused for `add` and `remove`; use `sync --agents none` instead.

## What remove takes back

Remove only deletes files or keys that `sync` wrote and that still match what `sync` wrote. The `AGENTS.md` Atlas block belongs to the project and stays.

| Artifact | On remove |
| --- | --- |
| Dedicated MCP file (`.cursor/mcp.json`, `.pi/mcp.json`, `.agents/mcp_config.json`, `.vscode/mcp.json`) | Deleted if it holds only the atlas entry; parent folder removed if empty (never `.agents`). |
| Shared `.mcp.json` (`claude`, `omp`, `copilot-cli`) | Atlas entry removed when no remaining agent reads it; file deleted if empty. |
| Merged MCP file or `.codex/config.toml` | Only the atlas key or `# vulcan:atlas:start`..`end` block is removed; file deleted if empty. |
| `.agents/skills` links | Removed unless another chosen agent reads that folder. User skills are untouched. |
| `CLAUDE.md` | Deleted only if it is the single line `@AGENTS.md`. |
| `.claude/settings.json` | Only `sync`-written keys are removed; file deleted if empty. |
| `.git/info/exclude` | Agent lines dropped when the block is rewritten. |

- A tracked `.mcp.json` is skipped (`tracked by git - left alone`).
- An atlas entry you edited is skipped (`the atlas entry is not the one sync wrote - left alone`).
- The same cleanup runs when `sync --agents <list>` drops a previously stored agent.

## Exit codes

- `0`: success, including `add` of an already-chosen agent or `remove` of an unchosen one (prints notice to stderr, changes nothing).
- `1`: unknown agent id, `add`/`remove` without ids, `none` passed to `add`/`remove`, or `setup` without a terminal.
- `2`: unknown action.
