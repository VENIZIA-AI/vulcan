---
title: guard-outside
description: What the guard-outside hook asks about and denies when a call writes outside the project, which files it protects, and how to write a call it reads.
---

# guard-outside

`guard-outside` runs inside the `guard` hook ([Hooks](/references/hooks/)) using the same shell parser as [guard-git](/references/hooks/guard-git). Under `V-B01-001`, agent output belongs under `.agents/local/` (scratch in `.agents/tmp/<task>/`), never `/tmp` or the home folder. It asks before creating files outside the project root and denies writes to files that hold guard policy. For when asks become denials, see [Settings that hold for every guard](/references/hooks/#settings-that-hold-for-every-guard).

## What it does

| Call | Decision |
|---|---|
| Redirect, `mkdir`, `touch`, `cp`, `mv`, `tee`, `curl -o`, `git clone`, `mktemp` outside the project | ask |
| `Write`, `Edit`, `MultiEdit`, `NotebookEdit` targeting a path outside the project | ask |
| `sed -i`, `perl -pi`, `truncate`, `tar -C`, `unzip -d`, `git init <dir>` outside the project | ask |
| `ln`, `install`, `rsync`, `dd of=`, `wget`, `git worktree add` outside the project | ask |
| Write into the agent tool's offered scratchpad folder (under system temp) | deny |
| Write to a [protected file](#the-files-the-guards-protect) | deny |
| Redirect to an unresolvable word (`> $f`, `> *.log`, `> $(mktemp)`) | deny |
| Hard link whose source is outside the project or unresolvable | deny |
| Known outside folder with unknown suffix (`> /etc/$X`) | ask |
| Config-writing or owner-only `vulcan` command (see [Owner-only commands](#owner-only-commands)) | deny |

`TMPDIR=/tmp` and `mktemp -p /tmp` ask, or deny when `guard.outside` is `'deny'`. Unreadable parts of a call are always denied (never asked) so the agent rewrites them.

## How to write a call it reads

- **Use literal paths in redirects.** `> $f` and `> *.log` are denied.
- **Assign folders on the same line.** `S=.agents/tmp/x; cmd > $S/a`, `export X=dir`, and `for` loops over plain literals resolve. Variables set twice, appended to, read with `read`, or set via `eval` do not.
- **Use absolute paths or `cd` to a literal folder.** Relative paths after an unresolvable `cd` are denied.
- **Run helper scripts from `.agents/tmp/<task>/` by literal path.** The guard does not open script files, so keep their own redirects inside the project with literal paths.
- **Copy or symlink instead of hard-linking** a file outside the project.
- **Set `TMPDIR` to `.agents/tmp/`** for gate scripts that need a temp directory.

## Stores it allows

Writes pass for these tool-managed locations:

- Bun, npm, pnpm, and yarn cache folders.
- `$XDG_RUNTIME_DIR` (lock files).
- Agent tool `projects/*/memory/` and `plans/` folders.
- `/dev/null`, `/dev/stdout`, `/dev/stderr`, and `/dev/tty`.

Folders on `PATH` (`~/.bun/bin`) and shell/git config files (`~/.gitconfig`) are not built in.

| Setting | Meaning | Default |
|---|---|---|
| `guard.toolOwnedPaths` | Extra outside folders a tool manages (absolute globs, `~`, `$NAME`) | `[]` |
| `common.local.tmp` | Project scratch folder instead of `.agents/tmp/` | `.agents/tmp` |

## The files the guards protect

`guard-outside` denies writes to these paths (`V-B01-001`) regardless of `guard.outside`, `guard.asks`, or `guard.toolOwnedPaths`. Only `VULCAN_GUARDS=off` disables this guard.

| Path | Why |
|---|---|
| `.agents/local/vulcan.manifest.json` | Policy read by hooks |
| `.agents/atlas.manifest.json`, `.agents/vulcan.manifest.json`, `.agents/vulcan.local.json` | Other manifests and local settings |
| `.agents/local/profile.json`, `.agents/local/origin`, `.agents/local/secrets` | Stored profile, origin, and secrets |
| `.agents/local/vulz.db` (`-wal`, `-journal`, `-shm`) | Board SQLite database |
| `.agents/guard/` (`package.json`, `bun.lock`, `node_modules`) | Pinned guard install |
| `.configs/vulcan.config.*`, `.configs/vulcan/**`, imported config modules | Source config for the manifest |
| `.claude/settings.json`, `.claude/settings.local.json` | Claude Code hook settings |
| `.codex/hooks.json`, `.agents/hooks.json` | Codex and Antigravity hook files |
| `.omp/extensions/**`, `.omp/hooks/pre/**`, `.omp/hooks/post/**`, `.pi/extensions/**` | Code loaded by omp and pi |
| `node_modules/@venizia/vulcan` (and Bun's copy under `node_modules/.bun/@venizia+vulcan@*`) | Guard hook code |
| `node_modules/.bin/vulcan` | Owner CLI binary |

Imported config modules under `.configs/` (outside `.configs/vulcan/`) are protected once `vulcan project sync` records them in the manifest (`sync` and `doctor` warn about them); modules outside `.configs/` are not protected. Reads (`cat`, `grep`), `bun install`, and `vulcan project sync` pass. Comparisons are case-insensitive.

Detection covers file tools, redirects, `tee`, `cp`, `mv`, `install`, `ln`, `dd of=`, `rm`, `rmdir`, `unlink`, `shred`, `truncate`, `sed -i`, `perl -i`, `git rm`, `git mv`, `git restore`, and `git checkout` (including through symlinks, absolute paths, or `..`). It also catches destination folders (`cp y/settings.json .claude/`), globs (`rm .claude/settings.*`), `find .claude -delete`, `git clean -x`, `tar`/`unzip` into a folder holding a protected file, and deleting a parent folder (`rm -rf .claude`). `rm -rf node_modules` is **not** denied; it leaves guards missing until `bun install`.

## Owner-only commands

These `vulcan` commands are denied because they change trusted config or board state:

- `vulcan config format` (without `--check`), `vulcan config codemod ... --write`, and `vulcan migrate apply`.
- `vulcan check layout --write-baseline`.
- `vulcan board ingest token add|list|revoke`, and `vulcan board ingest key` commands (bare `ingest key` is denied when fed by `xargs`/`parallel`).
- `vulcan event ship --forget`, `--backfill`, and `--resume`.

They are detected through `bun`, `bunx`, `node`, and `npx`, as `vulcan` or `vulcan-board`, or via their entry files. A variable, glob, or placeholder in scope or action position is also refused. `config format --check`, codemod without `--write`, `check layout --prune-baseline`, `board show`, and `board serve` pass.

## What it does not read

- Dynamic command arguments (not redirects): `touch $X`, `mkdir $X`, `cp a $X`, `TMPDIR=$X/y`.
- Links inside archives (`unzip`, or `tar` without `-C`) and tracked links placed by `git checkout`, plus later writes through them.
- Writes inside scripts (`fs`, `os.link`, `os.symlink`).
- Files written directly by the agent tool (task output, memory) without a tool call.
- Non-Linux agent scratchpad paths (only the Linux pattern `/tmp/claude-[0-9]*/*/*/scratchpad` is checked; other OS paths are not verified).
- Built-in Claude Code worktrees sit under `.claude/worktrees/` (gitignored by `init`).
