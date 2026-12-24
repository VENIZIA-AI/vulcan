---
title: The owner and the reply shape
description: Understand who the owner is, the shape an agent answers in, and why the shape follows the reader.
---

# The owner and the reply shape

The owner is the person the agent answers. For their sessions, VULCAN can show the model a card specifying the reply shape and language (in Claude Code, inside the session digest).

A project chooses sections and their order with `agent.owner.report.shape`, any non-empty list of `headline`, `minimap`, `blocked`, `detail` and `decisions`. This illustration omits `detail` from the default shape and uses the English defaults:

```text
The health route is in and returns 200. One test is still failing.

| # | Task | Status |
|---|---|---|
| 1 | Add the health route | done |
| 2 | Cover it with a test | in progress |
| 3 | Document the route | not started |

Blocked: none

Decisions needed
1. Should the route also check the database? I recommend **no, keep it a liveness check**.
```

The headline answers first, the minimap shows progress, Blocked names blockers, and decisions end with a recommendation so a "yes" accepts it.

## Why the shape follows the reader

| Reader | Gets |
|---|---|
| The owner | The shape above, with labels and form of address in their language |
| Another agent | No shape card when it is a subagent or launched with `VULCAN_OWNER_REPLY=off` |

A wall of prose makes the owner hunt for the answer. A minimap table breaks a script. So the shape belongs to the owner's sessions only.

## Project contract and enforcement

Configure defaults in `agent.owner` (`.configs/vulcan/agent.mts` in a split config). Every default is English, and `report.enforce` defaults to `advise`:

| `report.enforce` | What the session digest does |
|---|---|
| `off` | Leaves the shape card out |
| `advise` (default) | Prints the shape card |
| `block` | Prints the shape card, the same as `advise` |

The card uses the stricter of the project's `enforce` and your profile's, so a profile set to `advise` or `block` prints the card even if the project sets `off`.

## Your own profile

Run `vulcan profile` to set your language, form of address, tone and detail in `.agents/local/profile.json` (gitignored). Use `show` to inspect it, `reply` to print the exact reply card, and `reset --yes` to clear your answers while keeping machine keys such as your chosen agents. A profile cannot turn the shape card off when the project shows it.

## What the model is told

The card "How to answer the owner" specifies a headline first with at most `headlineMaxSentences` (1 to 5, default 2) and no preamble, followed by the configured sections and order. Nothing checks the reply afterwards: no hook validates, logs or asks to rewrite it.

Only English labels ship. For other languages without custom labels in `agent.owner` or your profile, the card describes the structure only and the agent writes its own labels.

## When the reader is an agent

A session another agent starts has no owner to read the shape. Pass `VULCAN_OWNER_REPLY=off` on the command itself:

```bash
VULCAN_OWNER_REPLY=off claude -p "take item 12 and report the result"
```

That session gets no shape card and no profile card. Only the exact value `off` counts.

Never `export` the variable or put it in a settings file's `env`: either removes the cards from your own sessions. `vulcan project doctor` warns when it finds the variable in `.claude/settings.json` or `.claude/settings.local.json`, and prints an `info [local]` note when it is exported in the shell running doctor.

## See also

- [Configuration: owner](/references/configuration/agent#agent-owner)
- [vulcan profile](/references/commands/profile)
