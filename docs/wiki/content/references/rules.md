---
title: Rules
description: Rule naming, enforcement vocabulary, packs, slots, project rules, and how agents receive them.
---

# Rules

VULCAN ships shared rules for coding agents, one file per rule under `node_modules/@venizia/vulcan/base/rules/` (including pack rules). If a page and a rule file differ, the rule file wins.

```text
$ bun node_modules/.bin/vulcan rules search "git push" --get 3
$ bun node_modules/.bin/vulcan rules get V-W01-001
```

| Page | Holds |
|---|---|
| [Base rules](/references/rules/base-rules) | Write (W), security (S), process (P), build (B), and code (C) rules for every project |
| [Rule packs](/references/rules/packs) | Stack-specific rules and defaults, such as `venizia` |
| [Rule slots](/references/rules/slots) | Rules that require a project config choice |

Base rules use the `V-` namespace (`V-W02-001`). Project rules in `.agents/rules/` use bare IDs (`W-01`, `C-19` or `C10-001`) to avoid collisions.

## Identifiers and aliases

Base IDs follow `V-<group><2-digit topic>-<3-digit order>` (for example `V-W01-001`). Legacy aliases (`V-W-02`) remain listed in each rule's `aliases` field so `vulcan rules get`, exact `vulcan rules search`, and `doctor` citations still resolve them.

Config keys (`rules`, `agent.digest.oftenDropped`, `guard.writes.commands[].rule`) accept aliases until `0.6.0`. `vulcan project doctor` warns with the replacement ID; run `vulcan config codemod rule-ids --write` to rewrite the base rules' aliases in `.configs/` and project rules. It does not rewrite the aliases of a project's own rules.

## Enforcement vocabulary

| Mechanism | Behavior | Typical enforcement |
|---|---|---|
| `HARD` | Intercepts and blocks or asks confirmation | Shipped hooks such as `guard-writes` |
| `SOFT` | No automatic gate; agent follows it | `AGENTS.md` rules block, skill step |
| `LINT` | Linter enforces part; rest is `SOFT` | Linter rules (braces, naming) |
| `slot` | Requires a project config choice | `.configs/vulcan.config.mts` |

## Your own rules

Add project rules under `.agents/rules/` using bare IDs (never `V-`). Extensions may reference base rules (for example `Extends V-W02-001`). Every `V-` ID cited in `.agents/rules/` must match an active base rule (or a pack rule when that pack is enabled); otherwise `vulcan project doctor` fails the `rule-ids` check.

## How agents see the rules

### The rules block of AGENTS.md

`vulcan project sync` writes the `vulcan:rules` block into `AGENTS.md` (at most 6 KB / 6,144 bytes): slot choices, `V-W01-001`, `V-W01-002`, `V-W00-001`, `V-B01-001`, and as many `agent.digest.oftenDropped` entries as fit. Each line copies the rule's first sentence directly from its file so it cannot drift. Real runs verified delivery in Claude Code (via `CLAUDE.md`) and `omp`; other agents read `AGENTS.md` too (not run).

### Manifest per-rule hashes

`.agents/local/vulcan.manifest.json` (uncommitted) stores an 8-character SHA-256 hash per base and pack rule. On [`vulcan project sync`](/references/commands/sync), VULCAN diffs installed rules against the last sync (or an earlier release manifest) and reports additions, changes, and removals. The committed `.agents/atlas.manifest.json` holds no rule hashes.

## See also

- [Configuration](/references/configuration/)
- [Hooks](/references/hooks/)
