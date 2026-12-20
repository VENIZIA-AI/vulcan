---
title: The .agents folder
description: What lives in .agents, which parts git tracks, which parts are local to one machine, and what expires.
---

# The .agents folder

`.agents/` holds what the coding agents of a project read and what they leave behind. Part of it is committed, part of it is yours alone. Scratch goes to `.agents/tmp` by default (`common.local.tmp` moves it), not to `local/`. Rule `V-B01-001` tells agents to keep everything they make inside the project.

```text
.agents/
├── rules.md                  tracked   the project's own rules
├── knowledge/                tracked   the facts: the knowledge bundle
├── skills/                   tracked   the project's own skills (optional)
├── hooks/                    tracked   scripts of the project's own hooks (optional)
├── atlas.manifest.json       tracked   publishing repository only; read by atlas and the wiki build
├── vulcan.manifest.json      tracked   publishing repository only; a temporary copy for older atlas
├── plans/                    ignored   plans an agent saved for you
├── specs/                    tracked   lane-L cards from vulz-plan (optional)
├── tmp/                      ignored   default scratch folder
└── local/                    ignored   what an agent creates while it works
    ├── tmp/                            scratch folder of earlier releases
    ├── worktrees/                      git worktrees, one per branch
    ├── clones/                         clones made for research
    ├── cache/                          the atlas source cache
    ├── reports/                        reports an agent wrote
    ├── prototypes/                     throwaway prototypes and vulcan page new pages
    ├── agents/                         one agent's own state: notes, staged copies, scratch that outlives a session (on demand)
    ├── events/                         the flow-number claims `.flow-ids/` (kept), and the day files of an earlier version (read once by `sync`, never written)
    ├── release-candidates/             builds made to test a release (on demand)
    ├── secrets/                        credentials a transport reads by reference; the guards deny an agent write to it (on demand)
    ├── vulz.db                         the event store; vulz.db-wal, vulz.db-shm and vulz.db-journal are its side files (on demand)
    ├── origin                          the id a server knows this copy of vulz.db by (on demand)
    ├── profile.json                    how you like to work (vulcan profile)
    ├── vulcan.manifest.json            the resolved project, written by sync
    └── auto-clean.json                 when the automatic clean last ran, and what it removed
```

`plans/` is ignored by init, but nothing creates it: not init, not any command. `specs/` is the default folder where vulz-plan writes lane-L cards. It is not created and not ignored, so cards are tracked unless the project adds it to `.gitignore`.

`vulcan project init` puts `.agents/plans`, `.agents/local/`, `.agents/tmp/`, `CLAUDE.md`, `CLAUDE.*.md`, `.claude/`, and the secret patterns (`**/.env`, `**/.env.*`, with `!**/.env.example` kept) in `.gitignore`. When `.gitignore` already has a `.env` rule, init skips the secret patterns.

`sync` makes the scratch folder and `worktrees/`, `clones/`, `cache/`, `reports/` and `prototypes/` under `local/`, and writes the local manifest. It never creates `local/tmp/`, `agents/`, `events/`, `release-candidates/` or `secrets/`.

## What is tracked

| Path | Who writes it | What it is |
|---|---|---|
| `rules.md` | You | The project's rules, next to the base rules every VULCAN project inherits |
| `knowledge/` | You and the okf tools | The facts about the project, in a bundle agents and atlas read |
| `skills/`, `hooks/` | You | Skills and hook scripts that belong to the project; `sync` links the skills into `.claude/skills/` |
| `atlas.manifest.json` | `vulcan project sync` | What atlas reads (details below) |
| `vulcan.manifest.json` | `vulcan project sync` | A temporary copy of `atlas.manifest.json` for older atlas releases |

`sync` writes the two manifests only in a repository that publishes: one that sets `knowledge.atlas.index.keys`, or whose `atlas.manifest.json` git already tracks (or git cannot say). Elsewhere it writes neither of them (it still writes `local/vulcan.manifest.json`), and it removes an untracked copy left from an earlier sync.

The manifests in detail:

- `atlas.manifest.json` is what atlas reads: name, packages, layout, presets, knowledge, release, sources, `$generated`, `schemaVersion`, `atlas`, `theme`. Never edit it; `doctor` fails a stale one.
- `vulcan.manifest.json` is a data-only copy of it, for atlas of 0.5.0-6 and before. The plan is to remove it at the stable release.
- `local/vulcan.manifest.json` is the resolved project in full: rule hashes and the settings the hooks, the board and `doctor` read. It is not tracked; each clone writes its own.

## What is in local/ and when it goes

Every folder of `local/` has a lifetime. `vulcan project clean` has a flag for each of them but `agents/`. It is a dry run until you add `--yes`.

| Folder | Created | Goes when | Taken by |
|---|---|---|---|
| `tmp/` | by a release before this one; scratch now goes to the configured scratch folder (`.agents/tmp` by default) | The task ends. `doctor` warns after a day | `vulcan project clean --tmp` (the default) |
| `worktrees/` | by `sync` | See the limits below. `doctor` warns | `vulcan project clean --worktrees` (limits in the [clean reference](/references/commands/clean)) |
| `clones/` | by `sync` | The research is reported. `doctor` warns after 14 days | `vulcan project clean --clones` |
| `cache/` | by `sync` | You ask; it rebuilds | `vulcan project clean --cache` |
| `reports/` | by `sync` | You delete it | `vulcan project clean --reports` |
| `prototypes/` | by `sync` | You delete it | `vulcan project clean --prototypes` |
| `profile.json` | by `vulcan profile` | `vulcan project clean --profile` resets your answers (address, language, tone, habits); the file stays | `vulcan project clean --profile` |
| `vulcan.manifest.json` | by `sync` | Keep it: until the next `sync` the guards deny asks and outside writes, and that `sync` lists no changed rules | No `clean` flag names it |
| `auto-clean.json` | by the automatic clean, once a day | You delete it; the clean runs again at the next session start | No `clean` flag names it |
| `agents/` | on first write | You delete it | No `clean` flag names it |
| `events/` | on the first flow | You delete the day files (`*.jsonl`) after `vulcan project sync`; the clean never touches the folder, and `.flow-ids/` stays | none: delete the day files yourself |
| `vulz.db` | on first write | The automatic clean removes rows past its limits | `vulcan project clean --events` (rows past the limits) |
| `origin` | with the first send to a parent or a server | You delete it; the guards deny an agent write. While it is there, a database made again is the same copy to a server; without `vulz.db` and without it, a new database is a new copy | No `clean` flag names it |
| `release-candidates/` | on first write | The release ships | `vulcan project clean --release-candidates`, tagged versions only |
| `secrets/` | on first write | You delete it | No `clean` flag names it |

The scratch folder has no row here. Clean covers the configured scratch folder (`.agents/tmp` by default) and the old `local/tmp/`. Use a folder that holds only scratch. Clean keeps an entry changed in the last day unless you add `--include-fresh`; the same holds for a clone younger than 14 days.

About two of these rows:

- `agents/` holds one folder per agent, `agents/<name>/`: its notes, staged copies and per-session scratch that outlives a session. `doctor` never warns about it.
- `release-candidates/` holds one folder per version, and `doctor` warns when that version is tagged.

`--all` takes the configured scratch folder, `local/tmp/`, `worktrees/`, `clones/` and `cache/`. For `reports/`, `prototypes/`, `events/`, `release-candidates/` or the profile, name the flag.

Commit and push work git tracks, and copy anything else you need, including ignored files, somewhere safe. Check the dry run (`vulcan project clean` with the same flags but without `--yes`). Neither step makes removal risk-free.

`--worktrees` can remove merged worktrees, and empty folders or links in `worktrees/` that git does not list. The checks differ by item, so this is not a backup. Read the limits in the [clean reference](/references/commands/clean), save anything you need elsewhere, and check the dry run before you add `--yes`.

A folder in `release-candidates/` counts only when its name is a version (`1.2.3`, `v1.2.3`, `1.2.3-rc.1`) and a tag of that name exists, with or without the `v`: the folder `1.0.0` is removed when the tag `v1.0.0` exists, and `v1.0.0` when the tag `1.0.0` exists.

The [clean reference](/references/commands/clean) has the details.

## The automatic clean

In Claude Code you do not have to run `vulcan project clean` for the items below. At most once a day per project, the session-start hook starts a clean in a process of its own, so the session never waits.

The hook reads the stamp `auto-clean.json` and a manifest, and it also writes the stamp: it marks there what was reported and today's date. The clean process can remove four kinds of item, and records what it removed in the stamp.

| What | When |
|---|---|
| Entries in the configured scratch folder (`.agents/tmp` by default) and in `local/tmp/` | older than a day, unless it holds a repository, its scratch folder is one (see below), or git tracks it or a file in it |
| `com.google.Chrome.*` and `org.chromium.Chromium.*` folders directly under `.agents/local/` | older than an hour |
| Event rows in `vulz.db` | past `maxAge` or `maxSize`; never the exempt rows (aliases, the newest queue row, an open flow's newest row) |
| `release-candidates/` folders | whose version is tagged |

The clean also keeps a release candidate folder that is or holds a file git tracks, and it keeps both kinds when git cannot give a clear answer for a repository. See [the automatic clean](/references/commands/clean#the-automatic-clean) for the limits and the details.

A repository is a folder or file named `.git`, at any depth, or a bare repository (`HEAD`, `objects` and `refs` together). One inside `node_modules` does not count. An entry too large or unreadable for this check is kept, and so is everything in a scratch folder that is itself a repository.

It does not scan `worktrees/` or `clones/`. Before you remove from those: commit and push work git tracks, and copy anything else you need, including ignored files, somewhere safe. Check the dry run (`vulcan project clean --worktrees --clones` without `--yes`). Neither step makes removal risk-free. Read the warnings of `vulcan project doctor` too.

When a run freed some space, the next session prints one line on stderr, such as `vulcan: cleaned 12.0 MB from .agents/local`.

To turn it off, set `local: { autoClean: false }` inside `common` (in `.configs/vulcan/common.mts`) and run `vulcan project sync` (the hook reads the setting from the local manifest), or set `VULCAN_AUTO_CLEAN=off` for one shell.

The automatic clean also removes rows from `vulz.db`, by the limits of `events`.

## What doctor says

`vulcan project doctor` warns about:

- an entry that has outlived its use (old `tmp/`, a worktree of a merged branch, an old clone, a shipped release candidate), with the command that takes it;
- an entry directly under `.agents/local/` that is not one it knows. It knows the folders and files of the tree above, and a browser's scratch folders. Put scratch in the configured scratch folder, what you want to keep in `reports/`, and what one agent keeps for itself in `agents/<name>/`. A script the team relies on does not belong here: put it in the tracked tree (`scripts/`), where it gets review and history;
- the event database `vulz.db` when it holds more than twice `board.events.maxSize`.

## A browser's scratch folders

Headless Chrome puts a folder `com.google.Chrome.XXXXXX` in the temp folder it is given, and leaves it when it is killed.

Folders left directly under `.agents/local/` by an earlier run or by another tool, `com.google.Chrome.*` and `org.chromium.Chromium.*`, with or without a leading dot, are taken by `vulcan project clean --tmp` once they are an hour old.

## See also

- [The project layer](/guides/core-concepts/the-project-layer): who owns which file
- [vulcan project clean](/references/commands/clean): the flags and the safety rules
- [vulcan project doctor](/references/commands/doctor): the warnings
- [vulcan event](/references/commands/event/): the event log in `events/`
- [vulcan board show](/references/commands/board): the page it writes to `reports/board.html`
