---
title: vulcan project clean
description: List and remove stale agent files in the project tmp folder, .agents/local/, and event log rows. Dry run by default.
---

# vulcan project clean

Run `vulcan project clean` at the project root. It does not search upward (unlike `board` and `event`). Without `--yes`, it is a dry run that lists size, age (newest change inside the item), and reason without deleting anything.

```bash
bun node_modules/.bin/vulcan project clean
bun node_modules/.bin/vulcan project clean --yes
```

| Flag | Default | Scope | What it removes |
| --- | --- | --- | --- |
| `--tmp` | on (default) | `tmp/` | Items older than 1 day not kept for a repo, plus `com.google.Chrome.*` / `org.chromium.Chromium.*` folders directly under `.agents/local/` older than 1 hour. |
| `--worktrees` | `false` | `worktrees/` | Clean, merged worktrees with own commits and zero ignored/untracked files; empty folders or links git does not list. |
| `--clones` | `false` | `clones/` | Non-repository folders older than 2 weeks. |
| `--cache` | `false` | `cache/` | What atlas fetched (rebuilds). |
| `--include-fresh` | `false` | `tmp/`, `clones/` | Also non-stale items. Never removes `tmp/claude-<uid>`. |
| `--all` | `false` | First four above | Never `reports/`, `prototypes/`, `events/`, `release-candidates/`, or `profile.json`. |
| `--events` | `false` | `vulz.db` | Rows past `events` limits (`maxAge`, `maxSize`). Old day files are listed as kept and never deleted. |
| `--reports`, `--prototypes`, `--profile` | `false` | Same-named | Only when named (`--profile` resets answers like `vulcan profile reset`; machine keys stay). |
| `--release-candidates` | `false` | `release-candidates/` | Only when named: version-named folders (`1.2.3`, `v1.2.3`, `1.2.3-rc.1`) whose git tag exists (with or without `v`). Does not check for nested repos. |
| `--yes` | `false` | - | Delete what the dry run listed. |

## Scope details

- **`--tmp`:** scans the project tmp folder (`.agents/tmp` or `common.local.tmp`) and legacy `.agents/local/tmp`. Keeps items holding a repo (`.git` outside `node_modules`, or bare repo), items too large/unreadable to check, everything if tmp itself is a repo, and `tmp/claude-<uid>` (Claude Code background task output).
- **`--worktrees`:** branch must be merged into checked-out branch, `origin/develop`, or origin's default branch, and have at least one commit of its own. Runs `git worktree remove` without `--force`. Because git deletes ignored files too, any worktree with ignored files (`node_modules/`, `dist/`, etc.) is kept and up to 5 entries are named. Also kept: unmerged, detached HEAD, gone branch, locked, dirty, submodule, assume-unchanged, or skip-worktree.
- **`--clones`:** git clones or folders containing one are always kept regardless of age.
- **`--events`:** keeps aliases, the newest queue row, each flow's state-bearing row (so late lines cannot reopen closed flows), and an open flow's newest row. Rows past active transport cursors are kept unless live size enters capped mode (over twice `maxSize`), which deletes them, records `ship_loss`, and warns that `--backfill` cannot recover them. Logs outside `.agents/local` are never pruned (day files listed by full path to delete by hand).

## Safety limits

- Symlinks under `.agents/local/` are unlinked, never followed. Paths outside `.agents/local/` or the project tmp folder are refused. If `.agents` or `.agents/local` is a symlink or resolves outside the project, nothing runs.
- Each item is moved aside and re-checked for mtime and size right before removal; changes restore it with `changed since it was listed`. Worktrees are re-classified before `git worktree remove`, though an ignored file written between that check and git's delete is still removed.
- A process with an open file descriptor or working directory inside a moved item can still write to it before deletion. Do not run `--yes` while processes use those folders.
- Manual scopes other than `tmp` do not check whether git tracks a file.

## The automatic clean

The session-start hook runs automatic clean at most once a day for stale `tmp/` items, old browser folders, event rows past limits, and tagged release candidates. It never removes worktrees or clones. Disable with `common.local.autoClean: false` or `VULCAN_AUTO_CLEAN=off`.

It re-checks each `tmp/` item and release candidate before removal (event day files are not re-checked) and keeps items that hold any git-tracked file (or when git cannot answer, answers for another folder, lists nothing, or names a folder with no `.git` entry). Event log files are not checked against git.

Not covered by the git/repo check:

- Repos whose git dir is set elsewhere with no `.git` entry, or git env vars (`GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`).
- Files an outer repo tracks below a nested repo.
- Files removed from git's index but left on disk, or bind mounts inside an item.
- Damaged `.git`, `core.worktree` pointing back at a project folder, or rare case variants.

`common.local.tmp` should point to a folder holding only scratch files.

## Exit codes

| Code | When |
| --- | --- |
| `0` | Dry run, successful removal, or nothing to remove |
| `1` | An item could not be removed (named on stderr), or unknown flag |

## See also

- [The .agents folder](/guides/core-concepts/the-agents-folder)
- [vulcan project doctor](/references/commands/doctor)
- [vulcan event](/references/commands/event/)
