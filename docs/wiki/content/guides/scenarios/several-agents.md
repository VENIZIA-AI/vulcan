---
title: "Use several coding agents"
description: Set up one set of rules for Claude Code, Antigravity, and omp with vulcan.
---

# Use several coding agents

The agent choice is per machine in `.agents/local/profile.json` (never committed).

## Commands

```bash
# 1. Write files for multiple agents at once
bun node_modules/.bin/vulcan project sync --agents claude,antigravity,omp

# 2. Check chosen and detected agents
bun node_modules/.bin/vulcan agent

# 3. Add or remove an agent (remove deletes only what sync created)
bun node_modules/.bin/vulcan agent add pi
bun node_modules/.bin/vulcan agent remove pi
```

Restart each agent session after changing the list. See [Coding agents](/references/agents) for the exact files each agent receives.

## Differences to know

- The session-start digest, with the owner reply card, is Claude Code only. Elsewhere run `vulcan profile reply` to print the card.
- Antigravity does not surface the atlas server's `instructions` (the Atlas block in `AGENTS.md` covers it).
- On Antigravity, denies hold, but `agy --dangerously-skip-permissions` approves an ask.

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `vulcan agent: unknown agent 'nope' - one of: claude, omp, ...` | Use an id from the printed list |
| Atlas missing after moving the folder | Run `vulcan project sync` again (some entries store absolute paths) |
| `agy` or `omp` does not guard | See [omp](/references/hooks/#the-guards-on-omp-and-pi) and [Antigravity](/references/hooks/#the-guards-on-antigravity) |

## See also

- [Agents reference](/references/agents)
- [Agents commands reference](/references/commands/agents)
