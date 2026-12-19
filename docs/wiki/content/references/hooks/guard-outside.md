---
title: guard-outside
description: What the guard-outside hook asks about and denies when a call writes outside the project, which files it protects, and the settings that change its answers.
---

# guard-outside

`guard-outside` is one of the three guards of the `guard` hook ([Hooks](/references/hooks/)). Everything an agent creates lives under the project's `.agents/local/` (`V-B01-001`), and scratch goes in `.agents/tmp/<task>/`, never in `/tmp` or the home folder. The hook asks when a tool call would create something outside the project root, and it denies a write to a file that could switch a guard off. It reads the call with the parser of [guard-git](/references/hooks/guard-git).

## What it answers

| Call | Answer |
|---|---|
| A redirect, `mkdir`, `touch`, `cp`, `mv`, `tee`, `curl -o`, `git clone` or `mktemp` outside the project | ask |
| The `Write`, `Edit`, `MultiEdit` and `NotebookEdit` tools on a path outside the project | ask |
| `sed -i`, `perl -pi`, `truncate`, `tar -C`, `unzip -d` or `git init <dir>` outside the project | ask |
| A write into the scratchpad folder the agent tool offers (under the system temp directory) | deny |
| A write to a file in [the protected files](#the-files-the-guards-protect) | deny, in every mode |
| A write to a word it cannot work out (`> $f`, `> *.log`, `> $(mktemp)`) | deny |
| A hard link whose source is outside the project | deny |
| A `vulcan` command that writes the config, or an ingest token or key command | deny |

An ask becomes a denial in the cases listed in [guard-writes](/references/hooks/guard-writes). A part of a call the guard cannot read is denied in both modes and never asked, because the agent can write the call again; the reason says how.

## How to write a call it reads

- **Use a literal path in every redirect.** `> $f` and `> *.log` are denied, since the file may be outside the project.
- **Assign the folder on the same line.** `S=.agents/tmp/x; cmd > $S/a` is worked out; a variable set twice, read into or set through `eval` is not.
- **Write a path absolute, or `cd` to a literal folder first.** A relative path after a `cd` the guard cannot work out is denied.
- **Put a script in a file under `.agents/tmp/<task>/`** and run it by its literal path; the guard does not read the script, so its own redirects are literal paths inside the project too.
- **Copy a file in, or make a symbolic link, instead of a hard link** to a file outside the project.
- **Set `TMPDIR` to `.agents/tmp/`** for a gate script that needs a temp directory. Pointing `TMPDIR` or `mktemp` at the system temp directory is not allowed.

## Stores it allows

The bun, npm, pnpm and yarn cache folders, `$XDG_RUNTIME_DIR` (lock files) and the agent tool's `projects/*/memory/` folders are allowed, because those tools manage them. A folder that holds programs on `PATH` (`~/.bun/bin`) and a file git or a shell runs (`~/.gitconfig`) are not. Add other stores with `guard.toolOwnedPaths`.

## Settings

| Setting | Meaning | Default |
|---|---|---|
| `guard.outside` | `'deny'` makes every outside write a deny, naming `V-B01-001` and each path | `'ask'`, `'deny'` with the `venizia` pack |
| `guard.asks` | `'deny'` makes every answer that would ask a person a deny, for every guard | `'ask'` |
| `guard.toolOwnedPaths` | Folders outside the project that a tool manages and the hook allows | `[]` |
| `VULCAN_GUARD_OUTSIDE` | `deny` in the launch environment holds `guard.outside` | unset |
| `VULCAN_GUARD_ASKS` | `deny` in the launch environment holds `guard.asks` | unset |

The hook reads the manifest, not the config, so run `vulcan project sync` after you change a setting; sync writes the manifest, and a config the installed `vulcan` cannot parse changes nothing in it. Use `deny` where the agent runs in an auto mode, because an ask can be approved there without the owner seeing it. On Codex and Cursor an ask is already printed as a deny.

## The owner's choice in the launch environment

- The effective value is the strictest of the environment and the manifest: `deny` from either wins, and the manifest cannot loosen what the environment holds.
- Where the environment holds either variable at `deny`, `guard.toolOwnedPaths` and `guard.runners.allow` of the manifest are ignored too. The built-in tool-owned stores stay.
- Only the exact word `deny` counts.
- Set it in the shell that starts the agent (`VULCAN_GUARD_ASKS=deny claude`), or with an `export` in the profile of that shell. Do not set it in `.claude/settings.json` of the project: an agent that could edit that file could unset it.
- A manifest that exists and cannot be read holds every ask too, and the answer says to run `vulcan project sync`.
- Every hook runs with `bun --no-env-file --config=/dev/null`, so a `VULCAN_GUARDS=off` in a `.env` or a `preload` in `bunfig.toml` switches nothing off.

`guard.asks` and `guard.outside` are a drift guard, not a boundary. They keep an agent that works normally from running what a human should confirm; they do not stop one that sets out to undo them ([What the guards do not stop](/references/hooks/what-the-guards-do-not-stop)).

## The files the guards protect

`guard-outside` denies a write to these files, whatever `guard.outside`, `guard.asks` or `guard.toolOwnedPaths` say, because an agent that can write one can switch a guard off:

| Path | Why |
|---|---|
| `.agents/local/vulcan.manifest.json` | The policy the hooks read |
| `.configs/vulcan.config.*` and every file under `.configs/` it imports | The config the manifest comes from |
| `.claude/settings.json` and `.claude/settings.local.json` | Where Claude Code finds the hooks |
| `.codex/hooks.json` and `.agents/hooks.json` | The files `sync` writes for Codex and Antigravity |
| `.omp/extensions/`, `.omp/hooks/pre/`, `.omp/hooks/post/`, `.pi/extensions/` | omp and pi load any file there as code |
| `node_modules/@venizia/vulcan` and Bun's copy of it | The hooks themselves |
| `node_modules/.bin/vulcan` | The bin the owner runs |

A module of the config outside `.configs/` is not protected; `vulcan project sync` and `vulcan project doctor` warn about it, so keep the modules under `.configs/vulcan/`. A read of a protected file (`cat`, `grep`) is not touched, and neither are `bun install` and `vulcan project sync`. The answer says the owner changes these files, by hand or through `vulcan project sync`.

The guard reads these ways to write one: the file tools, a redirect, `tee`, `cp`, `mv`, `install`, `ln`, `dd of=`, `rm`, `unlink`, `truncate`, `sed -i`, `perl -i`, `git rm`, `git mv`, `git restore` and `git checkout`, through a link, an absolute path or a `..`. It reads four more: a name put into its folder (`cp y/settings.json .claude/`), a pattern (`rm .claude/settings.*`), a delete of many (`find .claude -delete`) and `git clean -x`. Removing a folder that holds one (`rm -rf .claude`) is denied, but `rm -rf node_modules` is not: it leaves the guards missing, and every call is blocked until `bun install`. A protected path is compared without regard to case.

`vulcan project sync` refuses a config whose `agent.claude.settings.env` sets any `VULCAN_GUARD*` variable, `BUN_OPTIONS`, `NODE_OPTIONS`, a `BUN_CONFIG_*` or a `BUN_INSPECT*` variable. The first would write the owner's choice into a project file; the others are why the next section exists.

## The loader variables the hooks remove

Bun reads options from its environment, and the environment of a hook is the environment of the session. `BUN_OPTIONS=--preload=./x.ts` runs `./x.ts` before the guard does, and it is the only variable proven to. Every hook command of Claude Code, Codex and Antigravity starts by unsetting `BUN_OPTIONS`, `NODE_OPTIONS`, every `BUN_CONFIG_*` and every `BUN_INSPECT*`; the omp and pi extension starts the guards with a copy of its environment without them. The commands the agent runs are not changed. `PATH`, `NODE_PATH` and any other variable bun or node reads are not removed.

## The package manager and the guard package

The `vulcan` command the owner runs comes from `node_modules/@venizia/vulcan`, so whatever puts another package there runs when the owner next uses it. `guard-git` reads the command of `bun`, `npm`, `pnpm` and `yarn` (rule `V-S01-001`) and denies:

- `add`, `install`, `update` or `link` of `@venizia/vulcan` from a source that is not a registry version, range or tag (`file:`, `link:`, `workspace:`, a path, a URL, a git ref, an `npm:` alias).
- `link` or `patch` of it at all, including `bun patch` into the installed copy.
- A folder given to an install (`bun add ./evil`) that holds a package of that name or has no `package.json` to read.
- `--registry`, `--cache-dir` or `--config`, and `BUN_CONFIG_REGISTRY`, `npm_config_registry` or `NPM_CONFIG_REGISTRY`, on an install.

`bun add @venizia/vulcan@^0.5.0`, `bun add left-pad`, `bun install`, `bun remove` and `bun update` pass. This is a first line, not a boundary: an edit of `package.json`, `bunfig.toml`, `.npmrc` or a lockfile is not read, and install scripts an agent adds to a `package.json` run arbitrary code ([What the guards do not stop](/references/hooks/what-the-guards-do-not-stop)).

## What it does not read

- A path it cannot work out (an unset variable, a glob, a command substitution) in a place that is not a write target passes.
- The links an archive holds: `tar` and `unzip` are read as a write into their folder, but a link inside the archive and a later write through it are not followed.
- A tracked link that `git checkout` places, and a later write through it.
- What a script writes with `fs`, `os.link` or `os.symlink`.
- What the agent tool writes by itself (its task output, its memory) without a tool call.
- The scratchpad folder of the agent tool is checked for its Linux path only; another system's folder was not verified.
- Claude Code puts its built-in worktrees under `.claude/worktrees/` in the repository, which `init` gitignores.
- The full reading rules of redirects, `~`, `$PWD`, symlinks and hard links are in the knowledge bundle of the repository.
