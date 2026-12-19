---
title: Rules
description: How VULCAN rules are named and enforced, where the rules of each group are listed, the slots and packs, your own rules, and how agents see them.
---

# Rules

VULCAN provides a shared base of rules for coding agents across all repositories. Every rule carries a unique identifier and an enforcement level. If a page and a rule file ever differ, the rule file decides: one file per rule under `node_modules/@venizia/vulcan/base/rules/`, the pack rules among them.

The rule file holds the text. Find a rule by a few words, then read it in full:

```text
$ bun node_modules/.bin/vulcan rules search "git push" --get 3
$ bun node_modules/.bin/vulcan rules get V-W01-001
```

The pages of this section list the rules in tables, one row each, so you can see what exists and what enforces it:

| Page | Holds |
|---|---|
| [Base rules](/references/rules/base-rules) | The write boundaries (W), security (S), process (P), build (B) and code (C) rules of every project |
| [Rule packs](/references/rules/packs) | The rules and config of a stack, such as the `venizia` pack |
| [Rule slots](/references/rules/slots) | The rule that needs a choice in your config |

Base rules use the `V-` namespace (`V-W02-001`, `V-C05-001`). Project rules in `.agents/rules/` use bare identifiers (`W-01`, `C-19`) so the two never collide.

## Identifiers and aliases

A base ID is `V-<group><2-digit topic>-<3-digit order>`, for example `V-W01-001`; the group letter and the topic number say where the rule sits in the [tables of base rules](/references/rules/base-rules). The older IDs of a rule (`V-W-02`) are listed in its file as `aliases`, and the lookup keeps them: `vulcan rules get V-W-02` finds the rule, and so does `vulcan rules search` when the whole query is the alias. The citation check of `vulcan project doctor` reads an alias as the rule it names.

The config reads aliases until 0.6.0, in the keys `rules` and `agent.digest.oftenDropped` and in `guard.writes.commands[].rule`. `vulcan project doctor` warns with the ID to write for each alias in the config, and `vulcan config codemod rule-ids --write` rewrites the aliases in `.configs/` and in the project's own rules.

## Enforcement vocabulary

Every rule declares how it is enforced. In short: `HARD` stops you, `LINT` fails the lint, `SOFT` is yours to follow, and `slot` is the project's choice.

| Mechanism | Behavior                                                           | Typical enforcement                               |
| --------- | ------------------------------------------------------------------ | ------------------------------------------------- |
| `HARD`    | Intercepts commands and blocks execution or requires confirmation  | Shipped hooks such as `guard-writes`              |
| `SOFT`    | No automatic gate; the agent follows the rule                      | The rules block of `AGENTS.md`, a skill step      |
| `LINT`    | A lint rule enforces part of the rule; the rest is SOFT            | Linter rules such as braces or naming conventions |
| `slot`    | Requires the project configuration to choose an enforcement option | Setting in `.configs/vulcan.config.mts`           |

## Your own rules

Projects define project-specific rules in `.agents/rules/`.
`vulcan project init` generates `.agents/rules/README.md`, which says how to add a rule file:

```markdown
# Rules - demo-app (extensions)

The base rules ship with VULCAN (`node_modules/@venizia/vulcan/base/rules/`). Add this project's
own rules below with bare IDs (`W-01`, `C-19`, ...). Base IDs carry the `V-` namespace (`V-W02-001`),
so the two never collide; never give a project rule a `V-` ID.
```

Project rules can reference base rules to declare extensions, such as `Extends V-W02-001`.
Every `V-` reference in `.agents/rules/` must point to an active base rule.

When `.agents/rules/` references a base rule identifier that does not exist, `vulcan project doctor` reports a violation in its `rule-ids` check and tells you to give the extension a bare ID.

## How agents see the rules

Agents receive the rules through the rules block of `AGENTS.md`. The session digest holds no rule text ([Hooks](/references/hooks/) has what it prints), and the manifest hashes let a sync report changed rules.

### The rules block of AGENTS.md

`vulcan project sync` writes the block `vulcan:rules` into the committed `AGENTS.md`. It holds, one line each, the whole first sentence of the rule, and at most 6 KB: the slot choices, the write boundaries `V-W01-001`, `V-W01-002` and `V-W00-001`, where scratch files go (`V-B01-001`), and the rules of `agent.digest.oftenDropped` that fit, in order. A line is the first sentence of the rule, taken from the rule file, so it cannot drift from it; the full text stays in `node_modules/@venizia/vulcan/base/rules/` and `.agents/rules/`. `vulcan project doctor` notes a block that is out of date. To change which rules the block names, set `agent.digest.oftenDropped` and run `vulcan project sync` ([Hooks](/references/hooks/#session-digest)).

Claude Code reads `AGENTS.md` through `CLAUDE.md` (`@AGENTS.md`) and omp reads it itself; both quoted the block in a real run, recorded in the changelog of 2026-11-08. For pi, Codex, Antigravity, Cursor and Copilot the block is where the rules would arrive, as they read `AGENTS.md`; that was not run for them.

### Manifest per-rule hashes

The local manifest `.agents/local/vulcan.manifest.json` is not committed; it holds an eight-character SHA-256 hash for each base rule and each rule of the project's packs.
When you run [vulcan project sync](/references/commands/sync), VULCAN compares the installed rules with the hashes of the last sync and reports each rule added, changed or removed.
In a clone with no local manifest, it reads the manifest of an earlier release if one is there; before a first sync it reports nothing.
The committed descriptor `.agents/atlas.manifest.json`, which only a repository that publishes writes, holds no rule hashes.

## See also

- [Configuration](/references/configuration/)
- [Hooks](/references/hooks/)
