---
title: The owner and the reply shape
description: Understand who the owner is, the shape an agent answers in, and why the shape follows the reader.
---

# The owner and the reply shape

The owner is the person the agent answers. For their sessions, VULCAN can show the model a card that tells it the shape of a reply and the language to write it in. In Claude Code, this card is part of the session digest.

A project chooses the sections and their order with `agent.owner.report.shape`, any non-empty list of these five: `headline`, `minimap`, `blocked`, `detail`, `decisions`.

The card describes the shape in one paragraph that starts "Every reply, in this order: ...". The example below is an illustration, not text from the card. Its labels are the English defaults, and it leaves out the `detail` section of the default shape.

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

The headline answers first, the minimap (the status table) shows progress, and Blocked names what stops it. Decisions end in a recommendation, so a "yes" accepts it.

## Why the shape follows the reader

| Reader | Gets |
|---|---|
| The owner | The shape above, with labels and form of address in their language |
| Another agent | No shape card, when it is a subagent or its session starts with the switch below |

A wall of prose makes the owner hunt for the answer. A minimap table breaks a script. So the shape belongs to the owner's sessions only.

## Set the project's contract

The `owner` block of the config holds the project's contract. Every default is English, and `enforce` defaults to `advise`.

In the split config that `init` writes, put `owner` inside the `agent` object of `.configs/vulcan/agent.mts`. In a single config file it looks like this:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    owner: {
      language: 'pt-BR',
      report: { enforce: 'off', headlineMaxSentences: 1 },
    },
  },
} satisfies VulcanConfigType;
```

| `report.enforce` | What the session digest does |
|---|---|
| `off` | Leaves the shape card out |
| `advise` (default) | Prints the shape card |
| `block` | Prints the shape card, the same as `advise` |

The card uses the stricter of the project's `enforce` and your profile's. So a hand-set profile with `enforce` set to `advise` or `block` prints the card, although the project says `off`.

## Set your own profile

Run `vulcan profile` to set your language, form of address, tone and detail. The answers go in `.agents/local/profile.json`, inside the project and gitignored.

Use `vulcan profile show` to read the file, `vulcan profile reply` to print the reply shape an agent follows (the same text the session digest gives Claude Code), and `vulcan profile reset --yes` to remove your answers (the keys this machine keeps in the same file, such as your choice of agents, stay). A profile cannot switch the shape card off when the project shows it.

See [vulcan profile](/references/commands/profile).

## What the model is told

Unless it is left out, the session digest prints the card "How to answer the owner" at the start. For the headline, the card says "the answer first, at most N sentence(s), no preamble". Here N is between 1 and 5, and defaults to 2.

With a label set, for the sections in your shape, the card also gives the minimap with the configured header and statuses, the Blocked line, numbered decisions each ending in the recommendation, and the order of the sections.

Nothing checks the reply afterwards: no hook checks its shape, logs its text or sends it back for rewriting.

## A language other than English

English labels ship, and no other language does. If your language has no label set, from the `owner` block or your profile, the agent writes the labels itself.

The card then names the structure only: a headline, a table, a blocker line, a numbered decisions list. Type your own words in `vulcan profile` to have the card use them exactly.

## When the reader is an agent

A session another agent starts has no owner to read the shape. Start it with `VULCAN_OWNER_REPLY=off` on the command itself:

```bash
VULCAN_OWNER_REPLY=off claude -p "take item 12 and report the result"
```

That session gets no shape card and no profile card. Only the exact value `off` counts.

Never `export` the variable or put it in the `env` of a settings file: either takes the cards away from your own sessions. `vulcan project doctor` warns about the variable in the `env` of the project's `.claude/settings.json` or `.claude/settings.local.json`.

An exported variable gets a note instead, printed as `info [local]`, and only when it is set in the shell that runs doctor.

## See also

- [Configuration: owner](/references/configuration/agent#agent-owner)
- [vulcan profile](/references/commands/profile)
