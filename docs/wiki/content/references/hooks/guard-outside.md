---
title: guard-outside
description: What the guard-outside hook asks about and denies when a call writes outside the project, which files it protects, and how to write a call it reads.
---

# guard-outside

`guard-outside` is one of the three guards of the `guard` hook ([Hooks](/references/hooks/)). Everything an agent creates lives under the project's `.agents/local/` (`V-B01-001`), and scratch goes in `.agents/tmp/<task>/`, never in `/tmp` or the home folder. The hook asks when a tool call would create something outside the project root, and it denies a write to a file that could switch a guard off. It reads the call with the parser of [guard-git](/references/hooks/guard-git).

A write to a protected file is a deny. The reason begins like this:

```text
This would change a file the guards read their policy from (V-B01-001):
...
Nothing was run. These files are changed by the owner, by hand or through bun node_modules/.bin/vulcan project sync; an agent that could edit them could switch a guard off.
```

## What it answers

| Call | Answer |
|---|---|
| A redirect, `mkdir`, `touch`, `cp`, `mv`, `tee`, `curl -o`, `git clone` or `mktemp` outside the project | ask |
| The `Write`, `Edit`, `MultiEdit` and `NotebookEdit` tools on a path outside the project | ask |
| `sed -i`, `perl -pi`, `truncate`, `tar -C`, `unzip -d` or `git init <dir>` outside the project | ask |
| `ln`, `install`, `rsync`, `dd of=`, `wget` and `git worktree add` outside the project | ask |
| A write into the scratchpad folder the agent tool offers (under the system temp directory) | deny |
| A write to a [protected file](#the-files-the-guards-protect) | deny |
| A redirect to a word it cannot work out (`> $f`, `> *.log`, `> $(mktemp)`) | deny |
| A hard link whose source is outside the project, or cannot be worked out | deny |
| A folder in front of an unknown part that is known and outside (`> /etc/$X`) | ask |
| A `vulcan` command that writes the config, or an owner-only command (see below) | deny |

`TMPDIR=/tmp` and `mktemp -p /tmp` ask too, and deny with `guard.outside: 'deny'`. A part of a call the guard cannot read is denied in both modes and never asked, because the agent can write the call again; the reason says how. An ask becomes a denial in the cases of [Settings that hold for every guard](/references/hooks/#settings-that-hold-for-every-guard). The full list of writers it reads is in the knowledge bundle of the repository.

## How to write a call it reads

- **Use a literal path in every redirect.** `> $f` and `> *.log` are denied, since the file may be outside the project.
- **Assign the folder on the same line.** `S=.agents/tmp/x; cmd > $S/a` is worked out, and so are `export X=dir` and a `for` loop over plain literals. A variable set twice, appended to, read into or set through `eval` is not.
- **Write a path absolute, or `cd` to a literal folder first.** A relative path after a `cd` the guard cannot work out is denied.
- **Put a script in a file under `.agents/tmp/<task>/`** and run it by its literal path. The guard does not open a script written in an earlier call, so keep its own redirects to literal paths inside the project.
- **Copy a file in, or make a symbolic link, instead of a hard link** to a file outside the project.
- **Set `TMPDIR` to `.agents/tmp/`** for a gate script that needs a temp directory.

## Stores it allows

These stores are managed by the tools themselves, so writes to them pass:

- The bun, npm, pnpm and yarn cache folders.
- `$XDG_RUNTIME_DIR` (lock files).
- The agent tool's `projects/*/memory/` and `plans/` folders.
- `/dev/null`, `/dev/stdout`, `/dev/stderr` and `/dev/tty`.

A folder that holds programs on `PATH` (`~/.bun/bin`) and a file git or a shell runs (`~/.gitconfig`) are not allowed. Add other stores with `guard.toolOwnedPaths`; `guard.outside` and the launch variables are in [Settings that hold for every guard](/references/hooks/#settings-that-hold-for-every-guard).

| Setting | Meaning | Default |
|---|---|---|
| `guard.toolOwnedPaths` | Folders outside the project that a tool manages and the hook allows | `[]` |
| `common.local.tmp` | The folder scratch goes in instead of `.agents/tmp/` | `.agents/tmp` |

## The files the guards protect

`guard-outside` denies a write to these files (`V-B01-001`), whatever `guard.outside`, `guard.asks` or `guard.toolOwnedPaths` say, because an agent that can write one can switch a guard off. Only `VULCAN_GUARDS=off` in the launch environment switches the hook off.

| Path | Why |
|---|---|
| `.agents/local/vulcan.manifest.json` | The policy the hooks read |
| `.agents/atlas.manifest.json`, `.agents/vulcan.manifest.json`, `.agents/vulcan.local.json` | The other manifests and local settings |
| `.agents/local/profile.json`, `.agents/local/origin`, `.agents/local/secrets` | The stored profile, the origin and the secrets |
| `.agents/local/vulz.db` and its `-wal`, `-journal` and `-shm` files | The board's database |
| `.agents/guard/` (`package.json`, `bun.lock`, `node_modules`) | The pinned guard install |
| `.configs/vulcan.config.*`, `.configs/vulcan/` and the modules the config imports | The config the manifest comes from |
| `.claude/settings.json` and `.claude/settings.local.json` | Where Claude Code finds the hooks |
| `.codex/hooks.json` and `.agents/hooks.json` | The files `sync` writes for Codex and Antigravity |
| `.omp/extensions/`, `.omp/hooks/pre/`, `.omp/hooks/post/`, `.pi/extensions/` | omp and pi load any file there as code |
| `node_modules/@venizia/vulcan` and Bun's copy of it | The hooks themselves |
| `node_modules/.bin/vulcan` | The bin the owner runs |

A module of the config outside `.configs/vulcan/` is protected once `vulcan project sync` has recorded it in the manifest; `sync` and `vulcan project doctor` warn about one outside `.configs/`. A read of a protected file (`cat`, `grep`) is not touched, and neither are `bun install` and `vulcan project sync`. The answer says the owner changes these files, by hand or through `vulcan project sync`.

The guard reads these ways to write one: the file tools, a redirect, `tee`, `cp`, `mv`, `install`, `ln`, `dd of=`, `rm`, `rmdir`, `unlink`, `shred`, `truncate`, `sed -i`, `perl -i`, `git rm`, `git mv`, `git restore` and `git checkout`, through a link, an absolute path or a `..`. It reads four more: a name put into its folder (`cp y/settings.json .claude/`), a pattern (`rm .claude/settings.*`), a delete of many (`find .claude -delete`) and `git clean -x`. A `tar` or `unzip` extraction into a folder that holds a protected file is denied. Removing a folder that holds one (`rm -rf .claude`) is denied, but `rm -rf node_modules` is not: it leaves the guards missing, and every call is blocked until `bun install`. A protected path is compared without regard to case.

## Owner-only commands

A `vulcan` command that changes what the guards or the board trust is denied, because the owner runs it:

- `vulcan config format` without `--check`, `vulcan config codemod ... --write` and `vulcan migrate apply`, which write the config.
- `vulcan check layout --write-baseline`, which accepts every finding there is.
- `vulcan board ingest token add`, `list` and `revoke`, and everything under `vulcan board ingest key`.
- `vulcan event ship --forget`, `--backfill` and `--resume`, which rewrite the board's database.

They are read through `bun`, `bunx`, `node` and `npx`, as `vulcan` or `vulcan-board`, or through their entry files. A variable, a glob or a placeholder where the scope or the action would stand is refused too. `config format --check`, the codemod without `--write`, `check layout --prune-baseline`, `board show` and `board serve` pass.

## What it does not read

- A write to a name built at run time, by a command and not a redirect, passes: `touch $X`, `mkdir $X`, `cp a $X` and `TMPDIR=$X/y`.
- The links an archive holds: `tar` and `unzip` are read as a write into their folder, but a link inside the archive and a later write through it are not followed (a `tar -C` link on the same line is).
- A tracked link that `git checkout` places, and a later write through it.
- What a script writes with `fs`, `os.link` or `os.symlink`.
- What the agent tool writes by itself (its task output, its memory) without a tool call.
- The scratchpad folder of the agent tool is checked for its Linux path only; another system's folder was not verified.
- Claude Code puts its built-in worktrees under `.claude/worktrees/` in the repository, which `init` gitignores.
- The full reading rules of redirects, `~`, `$PWD`, symlinks and hard links are in the knowledge bundle of the repository.
