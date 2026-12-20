---
title: Rules and slots
description: Understand base rules, how slots work, and how project rules extend the base set.
---

# Rules and slots

Base rules are the same in every VULCAN project. There are 36, in five groups. An optional `venizia` pack, turned on in `agent.packs`, adds 6 more, for a total of 42.

| Group | Covers            | Rules |
| ----- | ----------------- | ----- |
| `W`   | Write boundaries  | 4     |
| `S`   | Security          | 7     |
| `P`   | Process           | 10    |
| `B`   | Build and quality | 5     |
| `C`   | Code and writing  | 10    |

The [rules reference](/references/rules) lists them. A slot is a base rule that leaves its choice to project configuration.

A slot needs a choice before your project is valid. To choose an option, set `agent.rules`. `vulcan project init` writes it in `.configs/vulcan/agent.mts` with `on-user-word`. In a single-file `.configs/vulcan.config.mts` it looks like this:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    rules: {
      'V-W02-001': 'on-user-word',
    },
  },
} satisfies VulcanConfigType;
```

Rule `V-W02-001` defines git write boundaries and provides two options:

| Option         | Meaning                                                                                 |
| -------------- | --------------------------------------------------------------------------------------- |
| `on-user-word` | Git writes happen only on the user's word, in this conversation.                        |
| `read-only`    | Git is read-only for the agent: it edits the working tree, then stops; a human commits. |

With `read-only`, the agent is told not to write to git. When Claude Code is a chosen agent, `sync` also adds deny patterns to `permissions.deny` in `.claude/settings.json`.

Permission rules and this option add layers, but none of them is complete. For anything that must never happen, use a control the agent cannot change, such as branch protection on the remote.

If you omit the slot choice, `vulcan project doctor` reports a violation and exits with code 1:

```text
$ bun node_modules/.bin/vulcan project doctor
  [rule-slots] .configs/vulcan.config.mts: V-W02-001 needs a choice: rules: { 'V-W02-001': on-user-word | read-only }
vulcan project doctor: 1 violation(s)
```

The `[rule-slots]` check also fails for an unknown option or a key that is not a slot.

## Adding your own rules

You define project rules in `.agents/rules/`, one file per rule (`<group>/<topic>/<ID>.md`). Project rules use bare IDs such as `W-01` or `C-19`, never the `V-` prefix.

Add a project rule as a row in the markdown table:

| ID   | Rule                                              | Enforced by |
| ---- | ------------------------------------------------- | ----------- |
| C-19 | ISO dates (2026-10-17) in every durable artifact. | SOFT        |

A project rule may point at a base rule or a rule of a pack you turned on (`Extends V-W02-001`). If it points at a `V-` ID that is neither, `vulcan project doctor` reports a violation and exits with code 1:

```text
$ bun node_modules/.bin/vulcan project doctor
  [rule-ids] .agents/rules: V-Z-99 is not a base rule - give the extension a bare ID
vulcan project doctor: 1 violation(s)
```

## How an agent sees them

`vulcan project sync` writes a block into the committed `AGENTS.md`, between `<!-- vulcan:rules:start ... -->` and `<!-- vulcan:rules:end -->`. The block holds:

- where the full rules are, and the instruction to run `sync` first
- your slot choices and the packs you follow
- the write boundaries (`V-W01-001`, `V-W01-002`, `V-W00-001`) and where scratch files go
- the rules agents most often drop (`agent.digest.oftenDropped`)

A rule line is the first sentence of the rule, plus the second when the first is under 40 characters. To stay within 6 KB, `sync` leaves out `oftenDropped` rules from the end of the list. It is built from the rule files and the config, holds no path of one machine, and is the same for every developer.

Every agent that reads `AGENTS.md` gets it, and so does Claude Code through the `CLAUDE.md` that `sync` writes. `vulcan project doctor` notes a block that is missing or no longer matches the rules or the config, and `vulcan project sync` rewrites it.

At session start, the SessionStart hook of Claude Code prints a short digest of what only that session knows. It holds no rule text.

The digest holds a header and a pointer to the rules. When the config has a problem, it adds a "Config problem" section. When the config loads but the local manifest is missing, it adds a "Setup missing" section. It always prints one line that points scratch files to the project tmp folder (`$TMPDIR`).

Up to two owner cards follow. "How to answer the owner" gives the shape of a reply; it is left out when enforcement resolves to `off`: the stricter of `agent.owner.report.enforce` and your profile's level. "Working with this person" is built from your profile, `.agents/local/profile.json`.

A session started with `VULCAN_OWNER_REPLY=off` on its command gets neither card; see [When the reader is an agent](/guides/core-concepts/owner-and-replies#when-the-reader-is-an-agent).

The sample below is shortened; the real digest also prints the config and setup sections when they apply.

```text
$ bun node_modules/@venizia/vulcan/base/hooks/session-start.ts
# VULCAN session

The rules are in AGENTS.md ("Rules that must not be skipped"); the full text is `node_modules/@venizia/vulcan/base/rules/` (one file per rule) and `.agents/rules/`.

Use the project tmp folder (`$TMPDIR`) for scratch files, not the tool's offered scratchpad in /tmp; guard-outside refuses that.

## How to answer the owner
...
```

You can add rule IDs with the `agent.digest.oftenDropped` configuration key. They join the end of the shipped list, so they are the first left out when the block is full. Because `vulcan project sync` writes the block, run it again after you change the key.

## See also

- [Hooks and guards](/guides/core-concepts/hooks-and-guards)
- [Rules reference](/references/rules)
- [Configuration: agent.rules](/references/configuration/agent#agent-rules)
