---
title: Rules and slots
description: Understand base rules, how slots work, and how project rules extend the base set.
---

# Rules and slots

Base rules are the same in every VULCAN project. There are 48 in five groups. The optional `venizia` pack, enabled in `agent.packs`, adds 31 more, for a total of 79.

| Group | Covers | Base rules |
| --- | --- | --- |
| `W` | Write boundaries | 8 |
| `S` | Security | 7 |
| `P` | Process | 11 |
| `B` | Build and quality | 7 |
| `C` | Code and writing | 15 |

The [rules reference](/references/rules) lists every rule. A slot is a base rule that leaves its choice to project configuration under `agent.rules`.

`V-W02-001` defines git write boundaries and requires a choice (`vulcan project init` sets `on-user-word` in `.configs/vulcan/agent.mts`):

| Option | Meaning |
| --- | --- |
| `on-user-word` | Git writes happen only on the user's word, in this conversation. |
| `read-only` | Git is read-only for the agent: it edits the working tree, then stops; a human commits. |

With `read-only`, `sync` also adds git-write deny patterns to `permissions.deny` in `.claude/settings.json` for Claude Code. Permission rules add layers, but none is complete: for hard guarantees, use controls the agent cannot change, such as remote branch protection.

Omitting the choice, passing an unknown option or naming a key that is not a slot fails `vulcan project doctor` (`[rule-slots]`) with exit code `1`.

## Adding your own rules

Define project rules in `.agents/rules/<group>/<topic>/<ID>.md`, one file per rule with YAML frontmatter (`id`, `title`, `description`, `group`, `topic`, optional `enforcement`, `aliases`, `packs`) plus a `#` heading and body sentence. Use bare IDs such as `W-01`, `C-19` or `C10-001` (the topic numbers are yours), never the `V-` prefix (for example, `.agents/rules/code/dates/C-19.md`). A rule that gets a new ID lists the old one in `aliases`, and the config follows it:

```markdown
---
id: C-19
title: ISO dates in durable artifacts
description: Use YYYY-MM-DD dates in durable artifacts.
group: code
topic: dates
enforcement: SOFT
---

# C-19

ISO dates (2026-10-17) in every durable artifact.
```

A project rule may extend a base rule or a rule in an enabled pack (`Extends V-W02-001`). Referencing a `V-` ID that is neither fails `vulcan project doctor` (`[rule-ids]`) with exit code `1`.

## How an agent sees them

`vulcan project sync` writes a block into the committed `AGENTS.md` between `<!-- vulcan:rules:start ... -->` and `<!-- vulcan:rules:end -->`. It holds:

- where the full rules live, and the instruction to run `sync` first
- your slot choices and enabled packs
- the write boundaries (`V-W01-001`, `V-W01-002`, `V-W00-001`) and where scratch files go
- the rules agents most often drop (`agent.digest.oftenDropped`)

Each rule line uses the first sentence (plus the second when the first is under 40 characters). To stay within 6 KB, `sync` drops `oftenDropped` entries from the end of the list; custom IDs you add to `agent.digest.oftenDropped` join the end and are dropped first. The block holds no machine-specific paths and is identical for every developer. Every agent that reads `AGENTS.md` sees it (Claude Code through the generated `CLAUDE.md`).

At session start, Claude Code's `session-start` hook prints only what that session knows (no rule text): a rules pointer, any config or missing-manifest problem, the `$TMPDIR` scratch-folder reminder, and up to two owner cards (reply shape and your profile). A session started with `VULCAN_OWNER_REPLY=off` gets neither card; see [When the reader is an agent](/guides/core-concepts/owner-and-replies#when-the-reader-is-an-agent).

Run `vulcan project sync` after changing `agent.rules` or `agent.digest.oftenDropped`. `vulcan project doctor` flags a missing or stale block.

## See also

- [Hooks and guards](/guides/core-concepts/hooks-and-guards)
- [Rules reference](/references/rules)
- [Configuration: agent.rules](/references/configuration/agent#agent-rules)
