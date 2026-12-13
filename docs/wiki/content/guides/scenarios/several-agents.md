---
title: "Use several coding agents"
description: "Set up one set of rules for Claude Code, Antigravity, and omp with vulcan."
---

# Use several coding agents

Goal: one set of rules for all of them.

## What you need

A VULCAN project. The choice is per machine, in `.agents/local/profile.json`, never committed.

> [!NOTE]
> The output shown comes from the source code and the reference pages, not from a fresh run.

## Commands

### 1. Write the files for your agents

```bash
bun node_modules/.bin/vulcan project sync --agents claude,antigravity,omp
```

This writes each agent's files. All of them read `AGENTS.md` (Claude Code through `CLAUDE.md`). You see one line per file, such as `created   .agents/skills/vulz-build`, then any `note` lines for things only you can do.

### 2. See what is chosen

```bash
bun node_modules/.bin/vulcan agent
```

You should see "chosen on this machine: ...", "detected: ..." and a table.

### 3. Add or remove an agent

```bash
bun node_modules/.bin/vulcan agent add pi
```

```bash
bun node_modules/.bin/vulcan agent remove pi
```

`add` prints the same kind of lines, for example `created   .pi/mcp.json`. `remove` prints `removed   .pi/mcp.json`, and takes back only what `sync` created.

Then restart each agent session.

### What each agent gets

- `claude`: `CLAUDE.md`, hooks in `.claude/settings.json`, `.mcp.json`, `.claude/skills`
- `omp`: `.mcp.json`, `.agents/skills`, guards in `.omp/hooks/pre/vulcan-guards.ts`
- `antigravity`: `.agents/mcp_config.json`, `.agents/skills`, guards in `.agents/hooks.json`

### Differences to know

- Session-start digest and owner reply check are Claude Code only.
- Antigravity does not show the atlas server's own text (the Atlas block in `AGENTS.md` covers it).
- Antigravity: a deny holds, but `agy --dangerously-skip-permissions` approves an ask.

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `vulcan agent: unknown agent 'nope' - one of: claude, omp, ...` | Use an id from the list it prints |
| Atlas missing after moving the folder | Run sync again (some entries hold the absolute path) |
| agy or omp does not guard | See [omp](/references/hooks/#the-guards-on-omp-and-pi) and [Antigravity](/references/hooks/#the-guards-on-antigravity) |

## See also

- [Agents reference](/references/agents)
- [Agents commands reference](/references/commands/agents)
