---
title: vulcan project sync
description: Synchronize agent adapter files, Claude settings, skill links and the project manifest.
---

# vulcan project sync

`vulcan project sync` generates agent adapter files, skill links, hook registrations, and project manifests from your configuration.

Claude adapters are written only when `claude` is among your chosen agents. The local manifest is always written.

```text
$ bun node_modules/.bin/vulcan project sync --agents claude
  created   CLAUDE.md
  created   .claude/settings.json (shipped, slot and agent.claude.settings over personal keys)
  created   .claude/skills/vulz-build
  created   .claude/skills/vulz-docs
  created   .claude/skills/vulz-fix
  created   .claude/skills/vulz-plan
  created   .claude/skills/vulz-report
  created   .claude/skills/vulz-research
  created   .claude/skills/vulz-retro
  created   .claude/skills/vulz-review
  created   .claude/skills/vulz-rules
  created   .claude/skills/vulz-ship
  created   .claude/skills/vulz-visualize
  created   .mcp.json
  created   .agents/local/vulcan.manifest.json
  replaced  AGENTS.md (Atlas, rules and skills blocks)
  created   .agents/local/profile.json
  created   .agents/tmp (the project tmp folder, common.local.tmp)
  created   .agents/local (created worktrees, clones, cache, reports, prototypes)
  replaced  .git/info/exclude
```

A repository that publishes also gets `.agents/atlas.manifest.json` and `.agents/vulcan.manifest.json`; this sample is not one.

## Options

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `--quiet` | boolean | `false` | Print only changes and notes. |
| `--agents <list>` | string | stored choice | Comma-separated agent IDs, or `none`. |
| `--dry-run` | boolean | `false` | Preview planned actions without writing files. |

- `--agents list` prints the agent table and writes nothing.
- A bare `--agents` flag prompts again in a terminal.
- Your choice is saved to `.agents/local/profile.json`.

## Choosing your agents

Agent choice is stored per machine in gitignored `.agents/local/profile.json`. The eight IDs are `claude`, `omp`, `codex`, `cursor`, `copilot-cli`, `copilot-vscode`, `antigravity`, and `pi`.

Resolution order:

1. `--agents` flag
2. `.agents/local/profile.json`
3. `agent.list` in config
4. Interactive prompt ([Interactive prompts](/references/prompts))

With no source and no terminal, `sync` writes Claude files, stores nothing, and prints how to choose.

| Agent | Atlas MCP entry | File |
| --- | --- | --- |
| `claude`, `omp`, `copilot-cli` | `mcpServers.atlas` | `.mcp.json` ([below](#the-root-mcp-json)) |
| `codex` | `# vulcan:atlas:start`..`end` block | `.codex/config.toml` |
| `cursor` | `mcpServers.atlas` | `.cursor/mcp.json` |
| `copilot-vscode` | `servers.atlas` | `.vscode/mcp.json` |
| `antigravity` | `mcpServers.atlas` | `.agents/mcp_config.json` |
| `pi` | `mcpServers.atlas` | `.pi/mcp.json` |

- Per-agent entries use absolute paths to `vulcan atlas mcp`.
- Other servers in the file are kept untouched.
- A custom `atlas` entry is left alone; a VULCAN-owned entry is updated if the project moves.
- Codex and Pi ignore their MCP file until you trust the project.
- Invalid JSON files and git-tracked files are skipped.
- Non-Claude agents read the 11 shipped skills from `.agents/skills/<name>/SKILL.md`.

## Generated outputs

| Output | Where | Committed? | Built from |
| --- | --- | --- | --- |
| Agent instructions | `CLAUDE.md` | No | `@AGENTS.md` import line |
| Claude settings | `.claude/settings.json` | No | Shipped defaults, `agent.claude.settings`, and personal keys |
| Managed overlay | `.claude/vulcan-managed.json` | No | Record of keys managed by VULCAN |
| Skill links | `.claude/skills/<name>` | No | Links to shipped and project skills |
| Local manifest | `.agents/local/vulcan.manifest.json` | No | Config for hooks, board, doctor, and base rule hashes |
| Atlas descriptor | `.agents/atlas.manifest.json` | Yes, publishing repos only | Public metadata for atlas and wiki build |
| Descriptor copy | `.agents/vulcan.manifest.json` | Yes, publishing repos only | Copy for atlas `0.5.0-6` and earlier |

A repository is **publishing** when `knowledge.atlas.index.keys` is set, `.agents/atlas.manifest.json` is tracked, or git cannot report tracking status. Non-publishing apps get neither descriptor.

## The root .mcp.json

Written only when `claude`, `omp`, or `copilot-cli` is chosen. `init` does not create it.

- Uses relative `"args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."]`.
- Merged without overwriting other servers or custom `atlas` entries.
- Excluded through `.git/info/exclude`.
- Never edits a git-tracked `.mcp.json`.

## The Atlas block in AGENTS.md

`sync` maintains `<!-- vulcan:atlas:start -->`..`<!-- vulcan:atlas:end -->` in `AGENTS.md`. It lists the corpora, rule `V-P00-002`, and the four triggers (`symbol`, `search` then `get`, `version`/`changes`, and `presets`).

Only text between the markers is rewritten. `doctor` prints an `info` line if the block is missing or stale.

## The skills block in AGENTS.md

`sync` maintains `<!-- vulcan:skills:start -->`..`<!-- vulcan:skills:end -->` with one row per linked skill. Each "Use when" text is capped at 140 characters.

If `AGENTS.md` is listed in `knowledge.okf.contents.files`, `sync` refreshes its contents list too.

## The event hooks

When `board.events.hooks.use` is `true`, `sync` adds Claude Code hooks to `.claude/settings.json`. They cover `SessionStart`, `SubagentStart`, `SubagentStop`, `Stop` (10 s limit), `UserPromptSubmit`, and `PostToolUse` (5 s limit).

The hooks write to the [agent event log](/references/commands/event/) and never block the agent. Setting `use: false` removes only those entries.

## The commit-msg hook

When `check.commit.message` enables a check, `sync` installs `.git/hooks/commit-msg`.

- Existing custom hooks are left alone and reported as `skipped`.
- If `core.hooksPath` is set, `sync` writes nothing and prints that path.
- Turning all commit checks off removes a VULCAN-written hook.

Details: [vulcan check commit](/references/commands/commit-check#the-hook).

## Your own skills

Put project skills in `.agents/skills/<name>/SKILL.md`. Non-Claude agents read them directly, and `sync` links them into `.claude/skills/<name>` for Claude.

Dead links are removed on the next `sync`. Real directories in `.claude/skills` are never replaced.

## Profile migration and temp folder

`sync` migrates legacy keys in `.agents/local/profile.json` once:

| Old key | New key |
| --- | --- |
| `agents` | `agent.list` |
| `board.agents` | `board.page.agents` |
| `events` | `board.events` |
| `local` | `common.local` |

- `board.serve` stays where it is.
- Existing values at the new key win.
- Run with `--dry-run` to preview the migration.
- Commands refuse old keys until `sync` migrates them.
- `sync` creates `.agents/local/` and the temp folder (`common.local.tmp`, default `.agents/tmp`).
- It updates `.gitignore` for `.agents/local/`, `/.claude/settings.json`, and the temp folder.
- It deletes an untracked legacy `.agents/local/claude.launch.settings.json`.

## Keeping the adapters out of git

- `sync` writes per-machine adapter paths into `.git/info/exclude` between `# vulcan:start` and `# vulcan:end`.
- It resolves the path with `git rev-parse --git-path info/exclude` so worktrees work.
- Tracked files are omitted from the block.
- Sub-projects keep their own anchored block.
- Nothing is written outside a git repository.

## Claude settings

Your own keys in `.claude/settings.json` stay, and `agent.claude.settings` wins over shipped defaults. `.claude/vulcan-managed.json` tracks keys written by VULCAN so removed options are cleaned up on the next `sync`.

## Action statuses and exit codes

| Status | Meaning |
| --- | --- |
| `created` | File or symlink written. |
| `unchanged` | Already matched planned content. |
| `replaced` | Rewritten because content or target changed. |
| `removed` | Dead link, removed adapter, or unused hook removed. |
| `skipped` | Left untouched due to custom content or invalid JSON. |

Exit code is `0` on success. Exit code is `1` when `.claude/settings.json` was skipped, the config failed to load, or agents could not be resolved.

## The project manifest

`.agents/local/vulcan.manifest.json` (`schemaVersion: 1`) records project config and base rule hashes. `sync` prints `added`, `changed`, or `removed` when a base rule hash changes.

## See also

- [Configuration](/references/configuration/)
- [Doctor command](/references/commands/doctor)
- [Hooks reference](/references/hooks/)
