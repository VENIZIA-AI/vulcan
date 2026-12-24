---
title: The project layer
description: Understand which files VULCAN owns, which files you own, and how sync connects them.
---

# The project layer

You author configuration, rules and knowledge. VULCAN ships `node_modules/@venizia/vulcan/base/`. `vulcan project sync` generates agent adapters and manifests.

| Path | Who writes it | Committed | Read by |
| --- | --- | --- | --- |
| `.configs/vulcan.config.mts`, `.configs/vulcan/` | You (scaffolded by `init`) | Yes | `sync`, `doctor` |
| `node_modules/@venizia/vulcan/base/` | Package manager | No | `sync`, `doctor`, make, agents |
| `AGENTS.md` | You; `sync` writes three blocks and optional contents | Yes | Every coding agent |
| `.agents/rules/` | You (scaffolded by `init`) | Yes | Agents, `doctor` |
| `.agents/knowledge/` | You and okf tools | Yes | Claude Code, okf, atlas |
| `.agents/skills/` | You; `sync` links shipped skills for non-Claude agents | Yours: yes; shipped links: no | `sync`, `doctor` |
| `CLAUDE.md`, `.claude/settings.json`, `.claude/vulcan-managed.json`, `.claude/skills/*` | `sync` | No (gitignored) | Claude Code |
| `.agents/local/profile.json` | `sync`, `agent`, `profile`, `clean --profile` | No (gitignored) | `sync`, `doctor`, `profile`, hooks |
| `.agents/local/` | Agents and `sync` | No (gitignored) | Agents, `clean` |
| `.agents/atlas.manifest.json` | `sync` | Publishing repos only | atlas, wiki build |
| `.agents/local/vulcan.manifest.json` | `sync` | No (per clone) | hooks, board, `doctor`, atlas fallback |

`vulcan project init` adds `CLAUDE.md`, `CLAUDE.*.md`, `.claude/`, `.agents/plans`, `.agents/local/`, `.agents/tmp/`, and `.env` patterns (unless already present) to `.gitignore`.

For per-developer files that `sync` writes for your chosen agents (including shipped-skill symlinks in `.agents/skills/`), `sync` updates `.git/info/exclude` instead of `.gitignore` so each developer's agent choice does not dirty git.

The descriptor `.agents/atlas.manifest.json` (plus the legacy copy `.agents/vulcan.manifest.json`) is written only in a publishing repository (`knowledge.atlas.index.keys` is set, or git does not report the descriptor as untracked). Elsewhere `sync` writes neither and removes untracked leftovers. See [The .agents folder](/guides/core-concepts/the-agents-folder) for what lives under `.agents/local/`.

## AGENTS.md is routing only

Apart from the three blocks `sync` manages (rules, Atlas, skills), `AGENTS.md` holds no rules and no facts. It routes agents to where they live:

```md
| Read before you touch anything             | What lives there                                   |
| ------------------------------------------ | -------------------------------------------------- |
| `node_modules/@venizia/vulcan/base/rules/` | **THE base rules** (VULCAN), cited by ID           |
| `.agents/rules/`                           | this project's own rules - extensions with new IDs |
| `.agents/knowledge/index.md`               | **THE facts** about this project                   |
```

For Claude Code, `sync` writes `CLAUDE.md` containing only `@AGENTS.md`, and leaves a hand-written `CLAUDE.md` untouched.

## Shipped versus yours

Never edit `node_modules/@venizia/vulcan/base/`. It holds the shipped rules, `slots.json`, rule packs, skills and references, hooks and extensions, `init` templates, wiki checks and `make/` targets, shared Claude settings, `agents.json` and `commit-agents.json`.

Extensions must not collide with shipped names:

- Base rules use `V-` prefixes; project rules in `.agents/rules/` use bare IDs.
- Project skills in `.agents/skills/` cannot reuse shipped skill names.
- Custom Makefile targets cannot collide with shared targets in `vulcan.mk`.

`vulcan project doctor` fails invalid `V-` references, skill clashes and Makefile target clashes.

## The manifest

atlas reads `.agents/atlas.manifest.json` first, falls back to legacy `.agents/vulcan.manifest.json`, then to `.agents/local/vulcan.manifest.json` in the current project. Under `vulcan atlas`, the freshly rendered manifest passed via the environment wins. atlas itself never evaluates `.configs/vulcan.config.*`.

The descriptor (`schemaVersion: 1`) carries `$generated`, `name`, `packages`, `layout`, `presets`, `knowledge`, `release`, `sources`, `atlas` and `theme`. The local manifest adds `rules` (path plus 8-character rule hashes) and optional sections (`guard`, `commit`, `board`, `provider`, `local`, `events`, `project`).

Key details:

- **`name`:** defaults to `package.json`'s name (or the directory name), with scope and `-workspace` suffix stripped, lowercased.
- **`packages`:** `type: "lib"` marks a library other apps import (created by `vulcan package add --lib`).
- **`migrationFrom`:** a date (`2026-11-13`) starting the migration-block gate for dated breaking entries, or a version (`0.4.5`) switching to version folders `changelogs/<X.Y.Z>/`.
- **`codemodCommand`:** a bare binary name plus fixed words (default `['devz', 'codemod']`). Each word must start with a letter or digit and contain only letters, digits, `.`, `_` and `-`; invalid words error instead of being dropped.
- **`datedUntil`:** last `YYYY-MM-DD` date allowed on a dated changelog file (`vulcan check changelog` fails later ones).
- **`siteUrl`:** wiki origin (`https`, or `http` on `localhost`; no credentials, query, fragment, spaces or control characters; trailing slash stripped). Adds `Guide: <siteUrl>/changelogs/<version>/upgrade#<id>` links to version-folder migration plans.

Run `vulcan project sync` after config changes or base-rule updates. A missing or stale manifest fails `vulcan project doctor` with exit code `1`.

## See also

- [The sync command](/references/commands/sync)
- [Configuration reference](/references/configuration/)
