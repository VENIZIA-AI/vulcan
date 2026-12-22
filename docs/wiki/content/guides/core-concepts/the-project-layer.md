---
title: The project layer
description: Understand which files VULCAN owns, which files you own, and how sync connects them.
---

# The project layer

You write configuration and rules. VULCAN generates agent adapters and the manifest. You commit the files you author, and in a repository that publishes, the generated descriptor too. The local manifest is not committed.

| Path                                             | Who writes it                                                                                            | Committed                           | Read by                                                                            |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------- |
| `.configs/vulcan.config.mts`, `.configs/vulcan/` | You (scaffolded by `vulcan project init`)                                                                | Yes                                 | `vulcan project sync`, `vulcan project doctor`                                     |
| `node_modules/@venizia/vulcan/base/`             | Package manager (`@venizia/vulcan`)                                                                      | No                                  | `vulcan project sync`, `vulcan project doctor`, make, your coding agents           |
| `AGENTS.md`                                      | You (`init` scaffolds it); `vulcan project sync` writes its three blocks and may refresh a contents list | Yes                                 | Every coding agent (Claude Code through `CLAUDE.md`)                               |
| `.agents/rules/`                                 | You (scaffolded by `vulcan project init`)                                                                | Yes                                 | Your coding agents, `vulcan project doctor`                                        |
| `.agents/knowledge/`                             | You and okf tools (`init` scaffolds `index.md`)                                                          | Yes                                 | Claude Code, okf, atlas                                                            |
| `.agents/skills/`                                | You; `vulcan project sync` (adds shipped-skill symlinks for non-Claude agents)                           | Yours: yes. Shipped links: no       | `vulcan project sync` (links into `.claude/skills/`), `vulcan project doctor`      |
| `CLAUDE.md`                                      | `vulcan project sync`                                                                                    | No (gitignored)                     | Claude Code                                                                        |
| `.claude/settings.json`                          | `vulcan project sync`                                                                                    | No (gitignored)                     | Claude Code                                                                        |
| `.claude/vulcan-managed.json`                    | `vulcan project sync`                                                                                    | No (gitignored)                     | `vulcan project sync`                                                              |
| `.claude/skills/*`                               | `vulcan project sync`                                                                                    | No (gitignored)                     | Claude Code                                                                        |
| `.agents/local/profile.json`                     | `vulcan project sync`, `vulcan agent`, `vulcan profile`, `vulcan project clean --profile`                | No (gitignored)                     | `vulcan project sync`, `vulcan project doctor`, `vulcan profile`, the hooks        |
| `.agents/local/`                                 | Agents and `vulcan project sync` (creates the folders)                                                   | No (gitignored)                     | Agents, `vulcan project clean`                                                     |
| `.agents/atlas.manifest.json`                    | `vulcan project sync`                                                                                    | Only in a repository that publishes | atlas, the wiki build                                                              |
| `.agents/local/vulcan.manifest.json`             | `vulcan project sync`                                                                                    | No (each clone writes its own)      | the hooks, the board, `vulcan project doctor`, atlas (when it finds no descriptor) |

`vulcan project init` appends `CLAUDE.md`, `CLAUDE.*.md`, `.claude/`, `.agents/plans`, `.agents/local/`, `.agents/tmp/`, `**/.env`, `**/.env.*` and `!**/.env.example` to `.gitignore`. Only lines that are missing get added. The secret patterns are skipped when the file already has `.env` rules.

The descriptor `.agents/atlas.manifest.json` (and its copy for older releases, `.agents/vulcan.manifest.json`) is written only in a repository that publishes. A repository publishes when `knowledge.atlas.index.keys` lists at least one key, or when git does not report the descriptor as untracked. Elsewhere the file is not written, and an untracked leftover is deleted.

For the files `sync` writes for the agents you chose, Claude Code included, it keeps a list in your clone's `.git/info/exclude`, so the committed `.gitignore` does not change with each developer's choice. The shipped-skill symlinks that `sync` writes into `.agents/skills/` for non-Claude agents are listed there too.

## What `.agents/local/` holds

Most of what an agent creates while it works goes here, inside the project and out of git: worktrees, clones, the cache, reports, prototypes, the event log and release candidates. Scratch is the exception: its default home is `.agents/tmp`. [The .agents folder](/guides/core-concepts/the-agents-folder) has the tree and says when each part goes.

`vulcan project sync` creates `worktrees/`, `clones/`, `cache/`, `reports/` and `prototypes/` under `.agents/local/`. The other folders appear when something first writes to them.

`vulcan project clean` lists what an agent left behind (a dry run) and removes it with `--yes`. Without a scope flag it covers the `tmp` scope only. `vulcan project doctor` warns about what has outlived its use and about entries it does not know.

## AGENTS.md is routing only

Apart from the three blocks `sync` writes into it, the `AGENTS.md` file is meant to hold no rules and no facts. The `vulcan:rules` block holds short summaries of the rules, the Atlas block says when to look facts up, and the skills block says which skill to load for which request.

The rest of the file points coding agents to where rules and facts live. Rules live in the base rules plus `.agents/rules/`. Facts live in the knowledge index (`.agents/knowledge/index.md`).

The `AGENTS.md` that `vulcan project init` writes has this table:

```md
| Read before you touch anything             | What lives there                                   |
| ------------------------------------------ | -------------------------------------------------- |
| `node_modules/@venizia/vulcan/base/rules/` | **THE base rules** (VULCAN), cited by ID           |
| `.agents/rules/`                           | this project's own rules - extensions with new IDs |
| `.agents/knowledge/index.md`               | **THE facts** about this project                   |
```

When an agent starts in Claude Code, it reads `CLAUDE.md`. `sync` leaves a hand-written `CLAUDE.md` as it is; the file it writes contains only `@AGENTS.md`. This line directs the agent to read `AGENTS.md` and follow the routing table.

## Shipped versus yours

The package holds the shipped part in `node_modules/@venizia/vulcan/base/`. Never edit it there:

| Folder or file | What it holds |
|---|---|
| `rules/`, `slots.json` | The base rules, one file each, and the wordings a project picks from |
| `packs/` | The config each [rule pack](/references/rules/packs) adds |
| `skills/`, `references/` | The [skills](/references/skills), and the pages they link to |
| `hooks/`, `extensions/` | The guards, as hooks and for agents that load an extension |
| `templates/` | The files `init` starts from |
| `checks/`, `make/` | The wiki link and anchor gates, and the [make targets](/references/commands/make-targets) |
| `claude/` | The shared Claude Code settings |
| `agents.json`, `commit-agents.json` | The agents `sync` writes for, and the names a [commit check](/references/commands/commit-check) looks for |

Extensions must avoid naming collisions with shipped identifiers:

- Base rules use `V-` prefixes, while project rules in `.agents/rules/` use bare identifiers.
- Project skills in `.agents/skills/` cannot reuse shipped skill names.
- Custom Makefile targets cannot collide with shared targets in `vulcan.mk`.

For rules, `vulcan project doctor` fails a project rule that points at a `V-` ID that is neither a base rule nor a rule of a pack you turned on. It also fails skill and Makefile name clashes. See [the doctor reference](/references/commands/doctor) for diagnostic checks.

## The manifest

atlas reads `.agents/atlas.manifest.json` to discover metadata and packages. If that descriptor is missing, it falls back to the legacy `.agents/vulcan.manifest.json`, and then, in the project it runs in, to the local manifest. Under `vulcan atlas`, a freshly rendered manifest handed in through the environment wins.

atlas itself does not evaluate `.configs/vulcan.config.*`, but the `vulcan atlas` command loads it before it starts atlas.

The descriptor carries the following fields:

| Field           | Meaning                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| `schemaVersion` | Manifest schema version (currently 1)                                                                    |
| `name`          | Config `project.name`, else a name taken from `package.json` or the directory (see below)                |
| `packages`      | Workspace package entries (see below)                                                                    |
| `layout`        | The `backend`, `frontend`, `shared` and `other` folders, when the project has them                       |
| `presets`       | The presets the project's apps came from, for the atlas `presets` tool                                   |
| `knowledge`     | Paths for the knowledge bundle, wiki and changelogs, plus the changelog, codemod and site settings below |
| `release`       | Release `tagPattern`, `ignoreTags`, and `legacyTagPatterns` (only when it lists something)               |
| `sources`       | External knowledge sources from `knowledge.atlas.sources` when configured                                |

The descriptor also carries `$generated`, `theme` and, when the config sets it, `atlas`. The local manifest carries all of these plus `rules` (the project rules path and an 8-character hash of each base rule row). When the config calls for them, it also carries `guard`, `commit`, `board`, `provider`, `local`, `events` and `project`.

Details:

- Without `project.name` in the config, `name` is the `package.json` name without its scope and any `-workspace` suffix, lowercased. With no package name, the directory name is used the same way.
- `packages` entries carry `name`, `dir`, `path`, `aliases`, `retired`, and, when set, `type` and `presetType`; `type: "lib"` marks a library other apps import, made by `vulcan package add --lib`.
- `other` holds folders the layout does not manage, such as docs.
- `migrationFrom` is the cutover of the migration gate: a date (`2026-11-13`) from which dated Breaking Change entries carry a migration block, or a version (`0.4.5`) from which version folders `changelogs/<X.Y.Z>/` are the changelog and dated files are history.
- `codemodCommand` is the runner of the project's migration codemods: a bare binary name looked up in `node_modules/.bin`, then fixed words, such as `['tool', 'codemod']`; the default is `['devz', 'codemod']`. Each word may hold only letters, digits, `.`, `_` and `-`, and must start with a letter or digit. A word that is not allowed is an error; it is never dropped. A migration names a codemod and never a command.
- `datedUntil` is the last date (`YYYY-MM-DD`) a dated changelog file may carry; a later one fails `vulcan check changelog`.
- `siteUrl` is the address of the project's wiki (`https://wiki.example.com`): https, or http on localhost; no credentials, query, fragment, space or control character. It is stored without its trailing slash. With it, `vulcan migrate plan` prints `Guide: <siteUrl>/changelogs/<version>/upgrade#<id>` under each step of a version folder; without it the plan prints no link.

To update the manifest, run `vulcan project sync` after changing configuration or updating base rules. Running `vulcan project doctor` compares the manifest against the resolved configuration. If the manifest is missing or stale, `vulcan project doctor` fails with exit code 1.

## See also

- [The sync command](/references/commands/sync)
- [Configuration reference](/references/configuration/)
