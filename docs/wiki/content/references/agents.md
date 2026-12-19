---
title: Coding agents
description: The coding agents VULCAN sets up, what each one reads, what vulcan project sync writes for it, and what it gets or loses compared with Claude Code.
---

# Coding agents

This page lists the coding agents VULCAN sets up, what each one reads, and what it gets or loses compared with Claude Code. Read it when you pick your agents, or when an agent is missing something you expected.

VULCAN sets up seven coding agents (eight entries, because Copilot is two products). To write the files for the agents you chose, run [`vulcan project sync`](/references/commands/sync#choosing-your-agents).

## Your agent choice

You choose the agents you use on your own machine ([`vulcan project sync`](/references/commands/sync#choosing-your-agents), [`vulcan agent`](/references/commands/agents)). The choice is stored in `.agents/local/profile.json` and is never committed.

The same file may also hold, in the config's own shape:

- `board.page.agents`: the board's roster
- `common.local.tmp`: a short temporary folder

On your machine, each of these, when valid, replaces the committed value of the same key, and `vulcan project sync` keeps them in the file.

`AGENTS.md` is the one file every project commits. All of these agents read it, except Claude Code, which reads it through a `CLAUDE.md` shim.

The table below is the content of `base/agents.json`, the table `sync` is driven by.

| Agent | Name | Instructions | Atlas MCP entry | Skills | Guards | The atlas server's own text |
|---|---|---|---|---|---|---|
| `claude` | Claude Code | `AGENTS.md` through the shim `CLAUDE.md` (`@AGENTS.md`) | `.mcp.json` (shared) | `.claude/skills` | hooks in `.claude/settings.json` | shown to the model |
| `omp` | omp (oh-my-pi) | `AGENTS.md` | `.mcp.json` (shared) | `.agents/skills` | `.omp/hooks/pre/vulcan-guards.ts` | shown to the model |
| `codex` | Codex | `AGENTS.md` | `.codex/config.toml` | `.agents/skills` | `.codex/hooks.json` | shown to the model (documented) |
| `cursor` | Cursor | `AGENTS.md` | `.cursor/mcp.json` | `.agents/skills` | reads Claude's `.claude/settings.json` hooks (not verified) | not documented |
| `copilot-cli` | Copilot CLI | `AGENTS.md` | `.mcp.json` (shared) | `.agents/skills` | reads Claude's `.claude/settings.json` hooks (not verified) | not documented |
| `copilot-vscode` | Copilot in VS Code | `AGENTS.md` | `.vscode/mcp.json` | `.agents/skills` | reads Claude's `.claude/settings.json` hooks (not verified) | not documented |
| `antigravity` | Antigravity CLI | `AGENTS.md` | `.agents/mcp_config.json` | `.agents/skills` | `.agents/hooks.json` | not shown: it keeps the text in files and lists only the tool names |
| `pi` | Pi | `AGENTS.md` | `.pi/mcp.json` | `.agents/skills` | `.pi/extensions/vulcan-guards.ts` | one line only, as a server summary |

## What you get

### The rules and the Atlas block

- Every agent reads `AGENTS.md`. It routes to the rules and the knowledge bundle, and it carries the [Atlas block](/references/commands/sync#the-atlas-block-in-agents-md) (the corpora, rule `V-P00-002`, the four triggers: `symbol`, `search` then `get`, `version` or `changes`, `presets`).
- The block exists because not every agent shows the model what the atlas server says about itself, as the last column shows.

### Atlas

- `sync` registers the atlas server where the agent looks for MCP servers.
- Claude, omp and Copilot CLI read the root `.mcp.json`, one file for the three. When you chose one of them, `sync` writes it on your machine, with the same relative entry for everyone (`--root .`), and keeps it out of git in your clone.
- The others get an entry in their own file, merged with what you have there. That entry carries the absolute path of the project, so run `sync` again if you move it.
- A project that still tracks `.mcp.json` keeps it: `sync` does not touch a tracked file.

### The shipped skills

- Skills live in folders. `sync` links the shipped skills into the skills folder of each agent you chose. For every agent except Claude that folder is `.agents/skills`, which is also where you write your own skills (`.agents/skills/<name>/SKILL.md`).
- For Claude it is `.claude/skills`, into which `sync` links both the shipped skills and yours.

## What the other agents lose

### Claude Code only

- The session-start digest (a config problem, where scratch goes, the owner card) exists for Claude Code only.
- The owner-reply check exists for Claude Code only.
- The `agent.claude.settings` of the config exists for Claude Code only.

### The rules

The rules themselves are the generated block of `AGENTS.md`. Every agent that reads `AGENTS.md` gets them. A real run, recorded in the changelog of 2026-11-08, showed the block reaching Claude Code and omp.

### The guards on four more agents

The guards reach four more agents, through a file `sync` writes for them. All four run the same guard scripts Claude Code runs:

- omp loads `.omp/hooks/pre/vulcan-guards.ts`
- pi loads `.pi/extensions/vulcan-guards.ts`
- Antigravity reads a hook in `.agents/hooks.json`
- Codex reads one in `.codex/hooks.json`

See [omp and pi](/references/hooks/#the-guards-on-omp-and-pi), [Antigravity](/references/hooks/#the-guards-on-antigravity) and [Codex, Cursor and Copilot](/references/hooks/#the-guards-on-codex-cursor-and-copilot). The Codex hook was built from the documentation and not run.

### Cursor and the Copilots

Cursor and both Copilots read the Claude hooks of `.claude/settings.json` themselves, so `sync` writes nothing for them. For those the rules in `AGENTS.md` are still written, and the guards run only as far as the section on Cursor and Copilot says.

For the other agents the rules in `AGENTS.md` are still written, but nothing enforces `V-W01-001`, `V-W01-002`, `V-W00-001` or the package guard yet.

## Things only you can do

- Codex: Codex loads .codex/config.toml only for trusted projects: trust this project in Codex.
- Codex: Codex runs the guard hook of .codex/hooks.json only after you review and trust it in /hooks.
- Pi: Pi loads .pi/mcp.json and .agents/skills only after you trust this project: start pi here and answer the trust prompt.

`sync` prints these as `note` lines.

## Temporary files

### The rule

Rule `V-B01-001` keeps everything an agent makes inside the project, in `.agents/tmp/`, or in the folder `common.local.tmp` names (read `tmp/` below as that folder). A command that makes a temporary file (`mktemp`, a script, bun, node) uses the folder in `TMPDIR`, so that variable is what moves the files.

### Where `TMPDIR` can come from

These routes were run in Claude Code 2.1.311 (a session driven by a stand-in for the model, in a scratch project), not read from its documentation:

| How `TMPDIR` is set | Bash commands | Claude Code's own task-output files | MCP servers |
|---|---|---|---|
| Nothing | the system temp folder | `/tmp/claude-<uid>/` | the system temp folder |
| `env` in the project's `.claude/settings.json` or `settings.local.json` | **not applied** (Claude Code applies the block, but not these two variables) | not applied | not applied |
| The session-start hook of `vulcan project sync` | yes | **no** | **no** |
| The variables in the launch environment, or in your user settings file | yes | yes | yes |

### What `sync` sets up for Claude Code

The session-start hook appends `export TMPDIR=<project>/.agents/tmp` (or the `common.local.tmp` folder) to the file Claude Code sources before each Bash command. Nothing to start differently. From the first command of a session, `mktemp -d` and every script it runs use the project folder, and `guard-outside` no longer asks about a bare `mktemp`. The way Claude Code uses that file was measured in Claude Code 2.1.311.

### What the hook does not reach

The hook does not reach:

- Claude Code's own task-output files
- its MCP servers (Playwright included)
- the scratchpad folder it offers a session

These stay under `/tmp/claude-<uid>/`, measured in Claude Code 2.1.311. The session digest tells the agent to keep scratch in `$TMPDIR`, not in that scratchpad, and `guard-outside` refuses a write there. A path an agent writes by hand (`/tmp/x`) still asks, on purpose.

To move Claude Code's own files into the project too (measured in Claude Code 2.1.311), export the variable in your own shell before you start it:

```sh
export CLAUDE_CODE_TMPDIR="$PWD/.agents/tmp"
```

(VULCAN no longer writes a launch file for this.)

### Other agents

Any agent other than Claude Code has no hook of this kind. The rules and the session digest tell it to use `.agents/tmp`. It needs `TMPDIR` in its own launch environment:

```sh
export TMPDIR=$PWD/.agents/tmp
```

VULCAN has not checked whether those agents can set it from their configuration.

### The folder itself

`vulcan project doctor` warns when the folder is missing, and `vulcan project sync` fixes it. The folder is a task scratch folder: remove what you made when the task ends. `vulcan project clean` lists what is older than a day.

### A long checkout path

The session-start hook points `TMPDIR` of every command at `<project>/.agents/tmp`. A browser puts a unix socket in that folder (`org.chromium.Chromium.XXXXXX/SingletonSocket` for Chromium, the longest name; 45 characters more), and a socket path is at most 107 characters. With the default `.agents/tmp`, a project path longer than 50 characters makes the browser, started by Playwright for example, exit with `Socket path too long`.

`vulcan project doctor` warns only when `common.local.tmp` is not set and the default `.agents/tmp` folder is too deep. To fix it, set `common.local.tmp` in the config, or in your own `.agents/local/profile.json` when the team should not share it, to a short folder of the project (for example `tmp`) and run `vulcan project sync`. The hooks, `vulcan project clean` and `vulcan package add` use it. `vulcan project doctor` fails when even that folder is too deep.

## Detecting your agents

`sync` asks which agents you use only in a terminal, when this machine has no stored choice, the config names none (`agent.list`) and no `--agents` flag is given. Then it looks for each agent on the machine: a binary on `PATH`, a folder in your home, a folder in the project. In that question the detected agents are pre-selected, and you confirm. Without a terminal and with none of those, the default is `claude`.

| Agent | Signals |
|---|---|
| `claude` | `claude`, `~/.claude`, `.claude/` |
| `omp` | `omp`, `~/.omp`, `.omp/` |
| `codex` | `codex`, `~/.codex`, `.codex/` |
| `cursor` | `cursor`, `cursor-agent`, `~/.cursor`, `.cursor/` |
| `copilot-cli` | `copilot` |
| `copilot-vscode` | the extension folder `~/.vscode/extensions/github.copilot-chat-*` |
| `antigravity` | `agy`, `~/.gemini/antigravity-cli` |
| `pi` | `pi`, `~/.pi/agent`, `.pi/` |

## Adding an agent to VULCAN

An agent is one entry of `packages/cli/base/agents.json`. The entry records:

- its detection signals
- whether it reads `AGENTS.md` or needs a shim
- where its MCP entry goes, and in which format (`mcpServers`, `servers` or `codex-toml`)
- its skills folder
- what was measured about its MCP instructions
- any note for the user

A test checks the schema and this page.
