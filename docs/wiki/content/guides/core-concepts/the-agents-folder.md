---
title: The .agents folder
description: What lives in .agents, which parts git tracks, which parts are local to one machine, and what expires.
---

# The .agents folder

`.agents/` holds what the coding agents of a project read and what they leave behind. Part is committed, part is local to one clone. Scratch defaults to `.agents/tmp` (`common.local.tmp` moves it), not `local/`. Rule `V-B01-001` keeps agent-created files inside the project.

```text
.agents/
├── rules/                    tracked   the project's own rules (one file per rule)
├── knowledge/                tracked   the knowledge bundle
├── skills/                   tracked   project skills (optional; shipped links ignored)
├── hooks/                    tracked   project hook scripts (optional)
├── specs/                    tracked   lane-L cards from vulz-plan (optional)
├── atlas.manifest.json       tracked   publishing repository only
├── vulcan.manifest.json      tracked   publishing repository only; legacy copy for older atlas
├── plans/                    ignored   plans saved for you (not auto-created)
├── tmp/                      ignored   default scratch folder
└── local/                    ignored   working files on this machine
    ├── tmp/                  scratch folder of earlier releases
    ├── worktrees/            git worktrees, one per branch
    ├── clones/               clones made for research
    ├── cache/                atlas source cache
    ├── reports/              reports an agent wrote
    ├── prototypes/           throwaway prototypes and vulcan page new pages
    ├── agents/               one agent's own state (on demand)
    ├── events/               .flow-ids/ (kept) and legacy day files (on demand)
    ├── release-candidates/   builds made to test a release (on demand)
    ├── secrets/              credentials read by reference; guard denies writes (on demand)
    ├── vulz.db               event store (+ vulz.db-wal, vulz.db-shm, vulz.db-journal, on demand)
    ├── origin                server id for this copy of vulz.db (on demand)
    ├── profile.json          your preferences (vulcan profile)
    ├── vulcan.manifest.json  resolved project, written by sync
    └── auto-clean.json       last automatic clean timestamp and removals
```

`vulcan project init` ignores `.agents/plans`, `.agents/local/`, `.agents/tmp/`, `CLAUDE.md`, `CLAUDE.*.md`, `.claude/`, and `.env` patterns (unless `.gitignore` already has a `.env` rule). `plans/` and `specs/` are never auto-created; `specs/` is tracked unless you ignore it. `sync` creates `.agents/tmp` (or configured `tmp`), `worktrees/`, `clones/`, `cache/`, `reports/` and `prototypes/`, and writes `local/vulcan.manifest.json`.

## Tracked manifests

`sync` writes `.agents/atlas.manifest.json` (and the legacy data-only copy `.agents/vulcan.manifest.json` for atlas `0.5.0-6` and earlier) only in a repository that publishes: one that sets `knowledge.atlas.index.keys` or already tracks `atlas.manifest.json` (or when git cannot say). Elsewhere it writes neither and deletes untracked leftovers. Never edit generated manifests; `doctor` fails stale ones.

`local/vulcan.manifest.json` holds the full resolved project (including rule hashes and settings for hooks, board and `doctor`). It is never committed.

## What is in local/ and when it goes

`vulcan project clean` is a dry run until you add `--yes`. Without a scope flag it targets `tmp` (the configured scratch folder and legacy `local/tmp/`).

| Entry | Goes when | `clean` flag |
| --- | --- | --- |
| `tmp/` | Task ends; `doctor` warns after 1 day | `--tmp` (default) |
| `worktrees/` | Merged/gone branch (see limits below) | `--worktrees` |
| `clones/` | Research reported; `doctor` warns after 14 days | `--clones` |
| `cache/` | You ask; rebuilds on demand | `--cache` |
| `reports/` | You delete them | `--reports` |
| `prototypes/` | You delete them | `--prototypes` |
| `profile.json` | Resets your answers; machine keys stay | `--profile` |
| `events/` | Delete legacy `*.jsonl` after `sync`; keep `.flow-ids/` | None (manual) |
| `vulz.db` | Rows past `maxAge` or `maxSize` | `--events` |
| `release-candidates/` | Version name is tagged (with or without `v`) | `--release-candidates` |
| `agents/` | You delete it | None (manual) |
| `secrets/` | You delete it | None (manual) |
| `origin`, `auto-clean.json` | You delete them (`origin` keeps database identity across rebuilds) | None (manual) |
| `vulcan.manifest.json` | Keep it: without it guards deny asks and outside writes (in a project with a config) | None |

`clean` keeps items changed in the last day (clones younger than 14 days) unless you pass `--include-fresh`. `--all` covers the scratch folder, `local/tmp/`, `worktrees/`, `clones/` and `cache/` only; name the other flags explicitly.

Before running `clean --yes`, commit and push tracked work, copy anything else you need (including ignored files) somewhere safe, and inspect the dry run. `--worktrees` can remove merged worktrees and unrecorded empty folders or links in `worktrees/`; read the limits in the [clean reference](/references/commands/clean).

## The automatic clean

In Claude Code, `session-start` launches a background clean at most once a day per project, reading and updating `auto-clean.json`. It removes four kinds of item:

| What | When |
| --- | --- |
| Configured scratch folder (`.agents/tmp`) and `local/tmp/` entries | Older than 1 day, unless holding a repository, inside a scratch folder that is a repository, or tracked by git |
| `com.google.Chrome.*` and `org.chromium.Chromium.*` directly under `.agents/local/` | Older than 1 hour |
| Event rows in `vulz.db` | Past `maxAge` or `maxSize`; exempt rows (aliases, newest queue row, open flow's newest row) are kept |
| `release-candidates/` folders | Version is tagged (kept if tracked by git or holding tracked files) |

A repository means a `.git` file/folder at any depth or a bare repo (`HEAD`, `objects`, `refs`), ignoring `node_modules`. Unreadable or oversized entries are kept, and both scratch and release candidates are kept whenever git cannot give a clear answer.

The automatic clean never scans `worktrees/` or `clones/`. When a run frees space, the next session prints one line on stderr (for example `vulcan: cleaned 12.0 MB from .agents/local`).

To disable it, set `common.local.autoClean: false` and run `vulcan project sync`, or set `VULCAN_AUTO_CLEAN=off` for one shell.

## What doctor warns about

`vulcan project doctor` warns about stale items (with the `clean` command to remove them), unknown entries directly under `.agents/local/` (keep team scripts in tracked `scripts/`, not here), and `vulz.db` live data minus kept rows exceeding twice `board.events.maxSize`.

Headless Chrome can leave `com.google.Chrome.*` or `org.chromium.Chromium.*` folders directly under `.agents/local/` when killed; `vulcan project clean --tmp` removes them once they are an hour old.

## See also

- [The project layer](/guides/core-concepts/the-project-layer)
- [vulcan project clean](/references/commands/clean)
- [vulcan project doctor](/references/commands/doctor)
