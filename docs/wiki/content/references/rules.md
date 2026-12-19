---
title: Rules
description: How VULCAN rules are named and enforced, where the rules of each group are listed, the slots and packs, your own rules, and how agents see them.
---

# Rules

VULCAN provides a shared base of rules for coding agents across all repositories. Every rule carries a unique identifier and an enforcement level. If a page and a rule file ever differ, the rule file decides: one file per rule under `node_modules/@venizia/vulcan/base/rules/`, the pack rules among them.

```text
$ bun node_modules/.bin/vulcan rules search "git push"
```

| Namespace | Group | Category | Listed on |
|---|---|---|---|
| `V-` | `W` | Write boundaries: git history, databases, deployments | [Write boundaries and security](/references/rules/write-and-security) |
| `V-` | `S` | Security: secrets, authentication, payloads, telemetry | [Write boundaries and security](/references/rules/write-and-security) |
| `V-` | `P` | Process: planning, approval gates, scope | [Process, build and code](/references/rules/process-build-code) |
| `V-` | `B` | Build and quality: tests, verification, test health | [Process, build and code](/references/rules/process-build-code) |
| `V-` | `C` | Code and writing: style, naming, options, documentation | [Process, build and code](/references/rules/process-build-code) |
| Bare (no `V-`) | `W`, `S`, `P`, `B`, `C` | Project extensions in `.agents/rules/` | [Your own rules](#your-own-rules) |

Base rules use the `V-` namespace (`V-W02-001`, `V-C05-001`). Project rules in `.agents/rules/` use bare identifiers (`W-01`, `C-19`) so the two never collide. The [slot](/references/rules/slots) `V-W02-001` and the [packs](/references/rules/packs) have pages of their own.

## Identifiers

An identifier the base drops is never given to another rule. The five rules that moved to the `venizia` pack keep theirs; each is a file in the folder of its group, tagged with the pack.

### Aliases

A base ID is `V-<group><2-digit topic>-<3-digit order>`, for example `V-W01-001`; the group letter and the topic number say where the rule sits in the tables of this page. The IDs the rules had before 0.5.1 (`V-W-02`) are listed in each rule file as `aliases: [V-W-02]` in its frontmatter. The lookup keeps them for good: `vulcan rules get V-W-02`, `vulcan rules search` when the whole query is the alias (a query with more words finds a rule by its text, not by its aliases) and the citation check of `vulcan project doctor` read an alias as the rule it names. The config reads them until 0.6.0: the keys `rules` and `agent.digest.oftenDropped`, and `guard.writes.commands[].rule`. `vulcan project doctor` warns with the ID to write for each alias in the config, and `vulcan config codemod rule-ids --write` rewrites the aliases in `.configs/` and in the project's own rules. Until 0.6.0 the manifest `vulcan project sync` writes names the two write rules by their earlier IDs, so hooks pinned to an earlier release keep checking.

## Enforcement vocabulary

Every rule declares an enforcement mechanism in its `Enforced by` line:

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

When `.agents/rules/` references an unknown base rule identifier, `vulcan project doctor` reports a violation:

```text
$ bun node_modules/.bin/vulcan project doctor
  [rule-ids] .agents/rules: V-Z-99 is not a base rule - give the extension a bare ID
vulcan project doctor: 1 violation(s)
```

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
