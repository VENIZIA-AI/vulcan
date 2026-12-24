---
title: vulcan project sync
description: Generate agent adapter files, settings, skill links, hooks, and manifests from your config.
---

# vulcan project sync

`vulcan project sync` writes agent adapter files, skill links, hook registrations, git exclude lines, and project manifests from your configuration. Claude adapters are written only when `claude` is chosen; `.agents/local/vulcan.manifest.json` is always written.

```bash
bun node_modules/.bin/vulcan project sync --agents claude
```

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `--quiet` | `false` | Print only changes and notes |
| `--agents <list>` | stored choice | Comma-separated agent IDs, `none`, `list` (prints agent table and writes nothing), or bare `--agents` (re-prompts in a terminal) |
| `--dry-run` | `false` | Preview actions without writing files |

## Choosing your agents

Agent choice is stored per machine in gitignored `.agents/local/profile.json`. Valid IDs: `claude`, `omp`, `codex`, `cursor`, `copilot-cli`, `copilot-vscode`, `antigravity`, `pi`.

Resolution order: `--agents` flag, `.agents/local/profile.json`, `agent.list` in config, then [interactive prompt](/references/prompts). With no source and no terminal, `sync` writes Claude files, stores nothing, and prints how to choose.

| Agent | Atlas MCP entry | File |
| --- | --- | --- |
| `claude`, `omp`, `copilot-cli` | `mcpServers.atlas` | `.mcp.json` ([below](#the-root-mcp-json)) |
| `codex` | `# vulcan:atlas:start`..`end` | `.codex/config.toml` |
| `cursor` | `mcpServers.atlas` | `.cursor/mcp.json` |
| `copilot-vscode` | `servers.atlas` | `.vscode/mcp.json` |
| `antigravity` | `mcpServers.atlas` | `.agents/mcp_config.json` |
| `pi` | `mcpServers.atlas` | `.pi/mcp.json` |

- Per-agent entries use absolute paths to `vulcan atlas mcp`, preserve other servers and custom `atlas` entries, and update VULCAN-owned entries if the project moves.
- Invalid JSON files and git-tracked files are skipped.
- Codex loads `.codex/config.toml` and `.codex/hooks.json` only after you trust the project (and approve hooks in `/hooks`). Pi loads `.pi/mcp.json` and `.agents/skills` only after you trust the project.
- Non-Claude agents read the 11 shipped skills from `.agents/skills/<name>/SKILL.md`.

## Generated outputs

| Output | Path | Committed? |
| --- | --- | --- |
| Claude import shim | `CLAUDE.md` | No (`@AGENTS.md`; hand-written files are skipped) |
| Claude settings | `.claude/settings.json` | No (shipped defaults, `agent.claude.settings`, personal keys) |
| Managed overlay | `.claude/vulcan-managed.json` | No (tracks VULCAN-written keys so removed options clean up) |
| Skill links | `.claude/skills/<name>` | No (symlinks to shipped and `.agents/skills/<name>` skills; real directories are never replaced, dead links removed) |
| Local manifest | `.agents/local/vulcan.manifest.json` | No (`schemaVersion: 1`; config and base rule hashes) |
| Atlas descriptor | `.agents/atlas.manifest.json` | Yes, publishing repos only |
| Descriptor copy | `.agents/vulcan.manifest.json` | Yes, publishing repos only (compatibility for atlas `0.5.0-6` and earlier) |

A repo is **publishing** when `knowledge.atlas.index.keys` is set, `.agents/atlas.manifest.json` is tracked, or git cannot report tracking status. Outside a git repo, existing descriptors are left untouched with a `skipped` notice.

`sync` prints `added`, `changed`, or `removed` when base rule hashes change.

## The root .mcp.json

Written only when `claude`, `omp`, or `copilot-cli` is chosen (`init` does not create it). Uses relative `"args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."]`, merges without overwriting other servers or custom `atlas` entries, excludes itself via `.git/info/exclude`, and never edits a git-tracked `.mcp.json`.

## The Atlas block in AGENTS.md

Maintains `<!-- vulcan:atlas:start -->`..`<!-- vulcan:atlas:end -->` (corpora, rule `V-P00-002`, and triggers: `symbol`, `search` then `get`, `version`/`changes`, `presets`), plus `<!-- vulcan:rules:start -->`..`<!-- vulcan:rules:end -->` and `<!-- vulcan:skills:start -->`..`<!-- vulcan:skills:end -->` (one row per linked skill, "Use when" text capped at 140 chars). Only text between markers is rewritten. If `AGENTS.md` is listed in `knowledge.okf.contents.files`, its contents list is refreshed too.

## The event hooks

When `board.events.hooks.use` is `true`, `sync` adds Claude Code hooks to `.claude/settings.json` for `SessionStart` (`event.ts` and `board-context.ts`, 5 s each), `SubagentStart` (5 s), `SubagentStop` (5 s), `PostToolUse` (5 s), `Stop` (10 s), `UserPromptSubmit` (5 s), and `PreToolUse` (`rules-before-edit.ts`, 5 s). They write to the [agent event log](/references/commands/event/) and never block the agent. Setting `use: false` removes only those entries.

## The commit-msg hook

When `check.commit.message` enables a check, `sync` installs `.git/hooks/commit-msg` (and installs `.git/hooks/post-commit` when `board.events.postCommit` is enabled).

- Existing custom hooks are left untouched and reported as `skipped`.
- If `core.hooksPath` is set, `sync` writes nothing and prints that path.
- Turning checks off removes only the VULCAN-written hook.

Details: [vulcan check commit](/references/commands/commit-check#the-hook).

## Profile migration, git exclude, and temp folder

`sync` migrates legacy keys in `.agents/local/profile.json` once (existing new keys win; `--dry-run` previews without writing): `agents` to `agent.list`, `board.agents` to `board.page.agents`, `events` to `board.events`, `local` to `common.local`. Other commands refuse old keys until `sync` runs.

- Creates `.agents/local/` and the temp folder (`common.local.tmp`, default `.agents/tmp`).
- Updates `.gitignore` for `.agents/local/`, `/.claude/settings.json`, and the temp folder.
- Deletes an untracked legacy `.agents/local/claude.launch.settings.json`.
- Writes per-machine adapter paths into `.git/info/exclude` (resolved via `git rev-parse --git-path info/exclude` for worktrees) between `# vulcan:start` and `# vulcan:end`. Tracked files are omitted; nothing is written outside git.
- Warns if `agent.hooksFolder` is pinned to an older release without `guard.ts` or is not installed (writes legacy three-guard entries that fail closed until `bun install`).

## Action statuses and exit codes

Statuses: `created`, `unchanged`, `replaced`, `removed`, `skipped` (left untouched due to custom content or invalid JSON).

Exit `0` on success. Exit `1` when `.claude/settings.json` was skipped, config failed to load, or agents could not be resolved.

## See also

- [Configuration](/references/configuration/)
- [Doctor command](/references/commands/doctor)
- [Hooks reference](/references/hooks/)
