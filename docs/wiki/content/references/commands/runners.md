---
title: vulcan check runners
description: List every tracked file that runs an unscoped package fetched by name, and how to write it so it cannot run the wrong package.
---

# vulcan check runners

<!-- runners: example -->
`vulcan check runners` lists every file that git tracks and that runs a command fetching a package by name, such as `bunx shadcn`, `npx turbo` or `pnpm dlx create-foo`. A name like `shadcn`, with no `@scope/` prefix, is an unscoped package. Use this command in CI, or run it yourself, whenever you want to catch such commands before they ship.

## Synopsis

```text
vulcan check runners
```

`check` is the only subcommand, and it takes no option. Anything else prints `usage: vulcan check runners` on stderr and exits `2`. Run it from the project root: it lists the files git tracks in the folder it runs in.

```bash
bun node_modules/.bin/vulcan check runners
```

<!-- runners: example -->
```text
$ bun node_modules/.bin/vulcan check runners
Makefile:2: bunx shadcn fetches a package by name; run `bun node_modules/.bin/<bin>` from the project root, or through a make target (V-S01-002)
scripts/ci.sh:2: npx --no-install turbo fetches a package by name; run `bun node_modules/.bin/<bin>` from the project root, or through a make target (V-S01-002)
1 command in Markdown marked as an example (<!-- runners: example -->) not counted
```

## What it reads

- Every file `git ls-files` lists is read as text. A file over 1 MiB, a file with a null byte in its first 8,000 bytes, and a file with a binary extension (images, fonts, archives, `.wasm`, video) are skipped.
- Tests, lockfiles, build output and fixtures are skipped: a `node_modules`, `dist`, `build`, `coverage`, `__tests__`, `__fixtures__` or `fixtures` folder, a JavaScript or TypeScript file named `*.test.*` or `*.spec.*`, and `bun.lock`, `bun.lockb`, `package-lock.json`, `pnpm-lock.yaml` and `yarn.lock`. They are not instructions.
- Frozen history is skipped: a dated changelog entry (`changelogs/YYYY-MM-DD-<slug>.md`) and the `log.md` and `migration.yaml` of a version folder whose `log.md` has `released:`.

### What counts as a runner

- `bunx`, `pnpx`, `bun x`, `npx`, `npm exec`, `pnpm dlx` or `yarn dlx`, also behind `corepack`, followed by an unscoped name, with or without `--no-install`.
- `bun create`, `npm init` and `npm create`, `pnpm create` and `yarn create` with a name after them. A bare `npm init` only makes a package.json, so it is not one. After these commands, a scoped `@scope/name` passes, and a bare `@scope`, which stands for the package `@scope/create`, is refused.
- `bun add` with `-g` or `--global`, because it fetches a package by name and installs it.

The hook also reads a runner behind `taskset`, `flock`, `runuser`, `parallel`, `xargs` and `find -exec`, and inside the string of `su -c`, `script -c`, `flock -c`, `runuser -c` and `sh -c`.

The check reads a flag it does not know as taking the next word, so an unknown flag cannot hide the name.

The `-c` flag of `npx` and of `npm exec` takes a command line, which is read as a command of its own. For pnpm, `-c` and `--shell-mode` are switches and the first word is still fetched.

### What passes

- A scoped package, whatever its scope: `bun x @venizia/vulcan@<version> init`, `npx @acme/tool`. A scope has an owner, so nobody can register a name in it. In a file, a scoped package may be pinned with a shell placeholder after the `@` (`$(...)` or `${...}`, the form a workflow uses). A command an agent types may not, because a variable can hold `npm:<name>`.
- A name in [`guard.runners.allow`](/references/configuration/guard#guard-runners-allow), with a version or a tag after it and nothing else. `shadcn@latest` passes; `shadcn@npm:ardor` is another package and does not.

## Output

Each finding is one line on stderr: ``<file>:<line>: <runner> <name> fetches a package by name; run `bun node_modules/.bin/<bin>` from the project root, or through a make target (V-S01-002)``. The runner is as written, with `--no-install` when it was there.

With no finding, the command exits `0`. It prints nothing, except the line that counts the commands in Markdown marked as examples, when there are any. A runner with no name after it prints `(no name)` in the place of the name.

## Show a command on purpose

A line in a Markdown file can show a refused command, such as a page that warns against it. Put `<!-- runners: example -->` on the line before the line, or before the fenced block, and the check does not count it. It prints how many it set apart. A script, a workflow or a Makefile has no such marker.

## Exit codes

- `0`: No file runs an unscoped package by name.
- `1`: At least one finding.
- `2`: The arguments are not `check`, or the check could not run: `vulcan check runners: git ls-files failed in <folder>: ...` when the folder is not a git repository.

## Common errors

- A finding on a line of a script or a workflow: Replace the runner with `bun node_modules/.bin/<bin>` from the project root, or a make target. If the package has no linked bin yet, add it to the project's dependencies so `bun install` links it.
- A finding on a name you trust, such as `shadcn`: Add the name to `guard.runners.allow` of `.configs/vulcan.config.mts` and run `vulcan project sync`; the check reads it from the manifest, whatever `VULCAN_GUARD_ASKS` and `VULCAN_GUARD_OUTSIDE` hold in your shell. The live hook does not: where either is `deny`, it ignores that list.
- A finding in a Markdown page that warns against the command: Mark it with `<!-- runners: example -->`.
- `vulcan check runners: git ls-files failed in ...`: Run it from the root of a git repository.
- `usage: vulcan check runners`: You gave another subcommand or an option.

If a `bunx` of a Venizia name ever ran on a machine, look in `~/.bun/install/cache/.bunx-*/`. The entries to look for are named in the form `<name>@<version>`. An entry named for `vulcan`, `devz`, `ardor` or `ignis` is a package that is not Venizia's. Delete it. An entry named `vulcan-atlas` is not the real tool either. From npm today, that name gives only the placeholder. Delete it too.

## Why

On npm today, the names `vulcan`, `devz`, `ardor` and `ignis` belong to unrelated packages. The name `vulcan-atlas` is held by a placeholder package. That package says it reserves the name, and it contains no code and no command. The real tool is `@venizia/vulcan-atlas`. A `bunx` command fetches and runs the package of that name wherever the bin is not linked.

This check is behind rule `V-S01-002`. The `guard-git` hook is the agent's side of the same rule.

Bun has a second risk. It can run a copy that an earlier bare `bunx` saved in `~/.bun/install/cache/.bunx-<uid>/<name>@latest/`. In Bun 1.4.5, that copy counts as fresh for 24 hours. After that, bunx refreshes it from the registry. If the registry cannot be reached, bunx uses the old copy. With `--no-install`, the saved copy is used however old it is.

The fix is to write `bun node_modules/.bin/<bin>` from the project root. That is the folder where the bin is linked. You can also call the bin through a make target.

Do not write `bun run <name>` for a command that must not fall back: it falls back to a program on `$PATH` when no linked bin matches. A hook, an editor's server entry and the shipped `make` module all name the path for this reason.

## In an agent session

`guard-git` denies the same command in Claude Code, Codex, Antigravity, omp and pi, with rule `V-S01-002` and the line above as the way to write it again. Another agent has the rule text only.

## See also

- [Hooks reference](/references/hooks/): `guard-git` and rule `V-S01-002`.
- [Configuration](/references/configuration/guard#guard-runners-allow): `guard.runners.allow`.
- [`vulcan project doctor`](/references/commands/doctor): the other check for CI.
