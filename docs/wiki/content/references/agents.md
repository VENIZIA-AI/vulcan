---
title: Coding agents
description: Coding agents VULCAN configures, what vulcan project sync writes for each, and differences from Claude Code.
---

# Coding agents

VULCAN configures seven coding agents (eight entries; Copilot has two products). Run [`vulcan project sync`](/references/commands/sync#choosing-your-agents) to write files for your chosen agents.

## Your agent choice

Your choice lives in `.agents/local/profile.json` (never committed), managed by [`vulcan project sync`](/references/commands/sync#choosing-your-agents) or [`vulcan agent`](/references/commands/agents). That file can also override `board.page.agents`, `board.serve.autoStart`, and `common.local.tmp` using the config's shape; valid values replace the committed ones and survive `sync`.

Every project commits `AGENTS.md`. All agents read it directly except Claude Code, which uses a `CLAUDE.md` shim.

| Agent | Name | Instructions | Atlas MCP entry | Skills | Guards | The atlas server's own text |
|---|---|---|---|---|---|---|
| `claude` | Claude Code | `AGENTS.md` through `CLAUDE.md` (`@AGENTS.md`) | `.mcp.json` (shared) | `.claude/skills` | hooks in `.claude/settings.json` | shown to the model |
| `omp` | omp (oh-my-pi) | `AGENTS.md` | `.mcp.json` (shared) | `.agents/skills` | `.omp/hooks/pre/vulcan-guards.ts` | shown to the model |
| `codex` | Codex | `AGENTS.md` | `.codex/config.toml` | `.agents/skills` | `.codex/hooks.json` | shown to the model (documented) |
| `cursor` | Cursor | `AGENTS.md` | `.cursor/mcp.json` | `.agents/skills` | `sync` writes nothing; reads Claude's hooks (not verified) | not documented |
| `copilot-cli` | Copilot CLI | `AGENTS.md` | `.mcp.json` (shared) | `.agents/skills` | `sync` writes nothing; reads Claude's hooks (not verified) | not documented |
| `copilot-vscode` | Copilot in VS Code | `AGENTS.md` | `.vscode/mcp.json` | `.agents/skills` | `sync` writes nothing; reads Claude's hooks (not verified) | not documented |
| `antigravity` | Antigravity CLI | `AGENTS.md` | `.agents/mcp_config.json` | `.agents/skills` | `.agents/hooks.json` | not shown: keeps text in files, lists tool names only |
| `pi` | Pi | `AGENTS.md` | `.pi/mcp.json` | `.agents/skills` | `.pi/extensions/vulcan-guards.ts` | one line only, as a server summary |

## What you get

- **Rules and Atlas block:** `AGENTS.md` routes to the rules, knowledge bundle, and the [Atlas block](/references/commands/sync#the-atlas-block-in-agents-md) (corpora, `V-P00-002`, triggers). The block exists because some agents hide MCP server instructions.
- **Atlas MCP file:** `claude`, `omp`, and `copilot-cli` share root `.mcp.json` (relative `--root .`, gitignored locally). If a project still tracks `.mcp.json`, `sync` leaves it untouched. Other agents merge an absolute-path entry into their own file; re-run `sync` if you move the project.
- **Skills:** `sync` links shipped skills into `.agents/skills` (shared with your own `.agents/skills/<name>/SKILL.md`), or into `.claude/skills` for Claude Code (which also links yours).

## What the other agents lose

- **Claude Code only:** the session-start digest (which carries the reply card; no hook checks a reply), and `agent.claude.settings`.
- **Rules block:** written into `AGENTS.md` for all agents. Real runs verified delivery for Claude Code and `omp` only.
- **Guards on four other agents:** `omp`, `pi`, Antigravity, and Codex run the same guard scripts as Claude Code through the files listed above. See [omp and pi](/references/hooks/other-agents#the-guards-on-omp-and-pi), [Antigravity](/references/hooks/other-agents#the-guards-on-antigravity), and [Codex, Cursor and Copilot](/references/hooks/other-agents#the-guards-on-codex-cursor-and-copilot). The Codex hook was built from documentation and not run.
- **Cursor and Copilot:** documented to read `.claude/settings.json` hooks (not verified), so `sync` writes no guard file for them.

## Things only you can do

`sync` prints these as `note` lines:

- Codex loads .codex/config.toml only for trusted projects: trust this project in Codex.
- Codex runs the guard hook of .codex/hooks.json only after you review and trust it in /hooks.
- Pi loads .pi/mcp.json and .agents/skills only after you trust this project: start pi here and answer the trust prompt.

## Temporary files

Rule `V-B01-001` keeps scratch files in `.agents/tmp/` (or `common.local.tmp`). Commands read `TMPDIR`.

Behavior measured in Claude Code 2.1.311:

| How `TMPDIR` is set | Bash commands | Task-output files | MCP servers |
|---|---|---|---|
| Nothing | system temp | `/tmp/claude-<uid>/` | system temp |
| `env` in project `.claude/settings.json` or `settings.local.json` | **not applied** | not applied | not applied |
| `sync` session-start hook | yes | **no** | **no** |
| Launch environment or user settings file | yes | yes | yes |

For Claude Code, the session-start hook appends `export TMPDIR=<folder>` to the environment file Claude Code sources before each Bash command. It does **not** reach Claude Code's task-output files, MCP servers (including Playwright), or its offered scratchpad; `guard-outside` refuses writes to that scratchpad, and manual `/tmp/x` paths still prompt. To redirect Claude Code's own files too, export `CLAUDE_CODE_TMPDIR` before launching:

```sh
export CLAUDE_CODE_TMPDIR="$PWD/.agents/tmp"
```

Other agents have no equivalent hook. Export `TMPDIR` before starting them (whether each agent can configure it internally is not checked):

```sh
export TMPDIR=$PWD/.agents/tmp
```

`vulcan project doctor` warns when the folder is missing; `sync` creates it, and `vulcan project clean` lists files older than a day.

### Long checkout paths

Linux caps unix socket paths at 107 characters. Chromium adds 45 characters (`org.chromium.Chromium.XXXXXX/SingletonSocket` plus the slash), so with the default `.agents/tmp`, any project path longer than 50 characters makes browsers exit with `Socket path too long`.

`vulcan project doctor` warns when `.agents/tmp` exceeds that limit (and fails if a configured `common.local.tmp` still does). Set `common.local.tmp` to a short folder (for example `tmp`) in config or `.agents/local/profile.json`, then run `vulcan project sync`.

## Detecting your agents

When running in a terminal with no stored choice, no `agent.list`, and no `--agents` flag, `sync` pre-selects detected agents. Without a terminal and with none of those, it defaults to `claude`.

| Agent | Signals |
|---|---|
| `claude` | `claude`, `~/.claude`, `.claude/` |
| `omp` | `omp`, `~/.omp`, `.omp/` |
| `codex` | `codex`, `~/.codex`, `.codex/` |
| `cursor` | `cursor`, `cursor-agent`, `~/.cursor`, `.cursor/` |
| `copilot-cli` | `copilot` |
| `copilot-vscode` | `~/.vscode/extensions/github.copilot-chat-*` |
| `antigravity` | `agy`, `~/.gemini/antigravity-cli` |
| `pi` | `pi`, `~/.pi/agent`, `.pi/` |

To add an agent to VULCAN, add an entry to `packages/cli/base/agents.json` (detection signals, shim or `AGENTS.md`, MCP file and renderer format, skills folder, measured instruction surfacing, and user notes). A test validates both the schema and this page.
