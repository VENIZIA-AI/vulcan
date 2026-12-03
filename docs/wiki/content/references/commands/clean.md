---
title: vulcan project clean
description: List and remove the project tmp folder and what an agent left under .agents/local/ - and with --events an event log folder that can be elsewhere - as a dry run first.
---

# vulcan project clean

Temporary files live in the project tmp folder, in `.agents/tmp` or in the folder `common.local.tmp` names; the other things an agent creates while it works live under the project's gitignored `.agents/local/` (rule `V-B-08`). `vulcan project clean` lists what is in those places and removes it when its time has come. It is a dry run unless you add `--yes`, and it works on those two places of the project it runs in, and with `--events` on the event log folder, which may be outside `.agents/local`.

Run it at the project root: it works on the `.agents/local/` of the current folder and does not search upward (`board` and `event` do).

| Flag | Scope | What it takes |
|---|---|---|
| `--tmp` (the default) | `tmp/` | stale items (older than a day) that are not kept for a repository |
| `--worktrees` | `worktrees/` | merged worktrees that pass the checks below, and empty folders or links git does not list |
| `--clones` | `clones/` | stale folders older than two weeks that are not repositories |
| `--cache` | `cache/` | what atlas fetched; it rebuilds |
| `--include-fresh` | `tmp/`, `clones/` | also the items not stale yet |
| `--all` | the four above | never `reports/`, `prototypes/`, `events/`, `release-candidates/` or the profile |
| `--events` | the event log | only when named: the day files past the limits |
| `--reports`, `--prototypes`, `--profile` | `reports/`, `prototypes/`, `profile.json` (your answers only, as `vulcan profile reset`: this machine's keys stay) | only when named; they are kept until you delete them |
| `--release-candidates` | `release-candidates/` | only when named: a folder whose version is tagged |
| `--yes` | | removes what the dry run listed |

### What each flag takes

- `--tmp`: here, `tmp/` means the project tmp folder and the old `.agents/local/tmp`. Items that are stale (older than a day): scratch, temporary files, logs, subagent output. An item that holds a repository (a `.git` folder or file outside `node_modules`, or a bare repository), or is too large or unreadable for that check, is kept; so is everything in a tmp folder that is itself a repository. An item that is not stale yet may belong to a session that is running now: it is kept and the output says so, until you add `--include-fresh`. `tmp/claude-<uid>` (Claude Code's background task output) is never removed. Also the `com.google.Chrome.*` and `org.chromium.Chromium.*` folders (a leading dot too) a browser left directly under `.agents/local/`, once they are an hour old (a younger one may belong to a running browser and is kept).
- `--worktrees`: a worktree whose branch is merged into the branch checked out at the project root, into `origin/develop` or into the default branch of origin. Its branch must have a commit of its own (a new branch is kept as "no commits of its own yet"). Its files and its index must match the commit git recorded, with no untracked file and no ignored file at all: `git worktree remove` deletes ignored files too, so a worktree holding one under `node_modules/`, `dist/`, `.turbo/`, `coverage/`, `.cache/` or any other name is kept, and the output names up to five files with the count and says to remove it by hand once checked. A folder git does not list is taken only when it is empty or a link. Kept, with the reason printed: an unmerged worktree, one on a detached HEAD, one whose branch is gone, a locked one, one with changes, and one whose index holds a submodule or a file marked assume-unchanged or skip-worktree.
- `--clones`: folders under `clones/` older than two weeks, or younger ones with `--include-fresh`. Only folders that are not repositories are removed: a git clone, or a folder holding one, is kept whatever its age with the note "check it, then remove it by hand".
- `--include-fresh`: also takes the items of `tmp/` and `clones/` that are not stale yet; use it when no session is working in the project. It never takes `tmp/claude-<uid>`.
- `--events`: only the day files the limits of `events` (`maxAgeDays`, `maxFiles`, `maxSize`) say to remove, in the folder the project's `board.events.dir` names (else `events/`). Today's file, later ones and the files within the limits are kept, and the output says so. A log outside the project's `.agents/local` may be shared: its day files are listed by their whole path but never removed, whatever the limits, and the output says to remove old ones by hand. Only a `yyyy-mm-dd.jsonl` file directly in a log inside `.agents/local` is ever removed.
||||||| parent of 7e250b5a ([#1322] refactor(cli): fold grouped-config tests and drop NITs)
- `--events`: only the day files the limits of `events` (`maxAgeDays`, `maxFiles`, `maxSize`) say to remove, in the folder the project's `board.events.dir` names (else `events/`). Today's file, later ones and the files within the limits are kept, and the output says so. A log outside the project is listed by its whole path, and only a `yyyy-mm-dd.jsonl` file directly in that folder is ever removed. In a folder that several projects share, the limits of the project that runs the command apply to every day file in it.
- `--release-candidates`: only a folder named as a version (`1.2.3`, `v1.2.3`, `1.2.3-rc.1`) whose tag exists, with or without the `v` (the folder `1.0.0` goes when the tag `v1.0.0` exists, and the other way round). A candidate not released yet, or a name that is not a version, is kept, and the reason is printed. The command does not look for a repository inside the folder.

A worktree is removed with `git worktree remove`, without `--force`. A symlink under `.agents/local/` is unlinked and never followed; a path must be inside `.agents/local/` or the project tmp folder, and one that is not is refused; a log outside the project is never pruned, by hand or automatically. If `.agents` or `.agents/local` is a symlink, or `.agents/local` resolves outside the project, nothing is scanned or removed. A scope folder that is a file or a link is skipped. An item's age is its newest change anywhere inside it, not its folder's own time.
||||||| parent of 7e250b5a ([#1322] refactor(cli): fold grouped-config tests and drop NITs)
A worktree is removed with `git worktree remove`, without `--force`. A symlink under `.agents/local/` is unlinked and never followed; a path must be inside `.agents/local/` or the project tmp folder, and one that is not is refused; the one exception is a day file of an event log kept outside the project. If `.agents` or `.agents/local` is a symlink, or `.agents/local` resolves outside the project, nothing is scanned or removed. A scope folder that is a file or a link is skipped. An item's age is its newest change anywhere inside it, not its folder's own time.

Items are checked when the list is made, not again before each one is removed. Something that appears or changes inside a listed item after the list is made can be removed with it. Nothing should be working in those folders while `--yes` runs. Only `--worktrees` checks a worktree's files and index against git. When you run `vulcan project clean` by hand, the other scopes do not check whether git tracks a file.

The dry run lists each item with its size and age, then what it would remove:

```text
$ bun node_modules/.bin/vulcan project clean
vulcan project clean: dry run, nothing is removed (add --yes)
  tmp/job-2  2.9 MB  3d  stale
  kept tmp/job-1  fresh (0m): may be in use; --include-fresh removes it
would remove 1 item(s), 2.9 MB
```

With `--yes` it removes the stale ones and keeps the rest:

```text
$ bun node_modules/.bin/vulcan project clean --yes
vulcan project clean: removing
  tmp/job-2  2.9 MB  3d  stale
  kept tmp/job-1  fresh (0m): may be in use; --include-fresh removes it
removed 1 item(s), 2.9 MB
```

`vulcan project doctor` warns about an item that has outlived its use (a `tmp/` item older than a day, a folder under `clones/` older than two weeks that is not a repository, a merged worktree), when `clean` would remove it, with the command that clears it.

## The automatic clean

You rarely need this command for what the automatic clean takes: old `tmp/` items that are not kept for a repository or for git, old browser folders, event day files past the limits and tagged release candidates. The session-start hook starts it at most once a day ([the automatic clean](/guides/core-concepts/the-agents-folder#the-automatic-clean)). It never removes a worktree or a clone; those need `--worktrees` or `--clones` with `--yes`. `common.local.autoClean: false` in the config, or `VULCAN_AUTO_CLEAN=off` in the environment, turns it off. It removes without asking, and it also makes its list first; something that appears or changes inside a listed item after that can be removed with it.

The run also checks whether git tracks a file. It keeps an item of the tmp folder, or a release candidate, that is or holds a file git tracks: committed, changed or staged. It also keeps those items when git cannot answer, answers for another folder, or lists nothing. It does the same when git names a folder where no `.git` entry was found. So a repository that tracks no file at all is not cleaned automatically: remove old scratch files yourself. Outside any repository the run works as before. Event log files are not checked against git.

The repository check also keeps an item that holds a repository outside `node_modules` or is too large or unreadable to check, and everything in a tmp folder that is itself a repository. `common.local.tmp` should name a folder that holds only scratch.

Not covered:

- a repository whose git folder is set elsewhere, with no `.git` entry;
- files an outer repository tracks below a repository nested in it;
- a file taken out of git's index and left on disk;
- a bind mount inside an item;
- unusual setups: a damaged `.git` folder, a `core.worktree` that points back at a folder of the project, or a second repository between the item and the nearest `.git` folder whose `core.worktree` points at that folder;
- git environment variables that move a repository's data, such as `GIT_COMMON_DIR` and `GIT_OBJECT_DIRECTORY`;
- a few rare letter-case forms of a name.

## See also

- [The .agents folder](/guides/core-concepts/the-agents-folder): the tree, what is tracked and what expires
- [vulcan project doctor](/references/commands/doctor): the warnings that name what `clean` takes
- [vulcan event](/references/commands/event): the log in `events/`

## Exit codes

| Code | When |
|---|---|
| `0` | the dry run, a successful removal, or nothing to remove |
| `1` | an item could not be removed (named on stderr), or an unknown flag |
