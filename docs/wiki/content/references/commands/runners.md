---
title: vulcan check runners
description: Fail when tracked files run an unscoped package fetched by name (rule V-S01-002).
---

# vulcan check runners

`vulcan check runners` scans tracked files for commands that fetch and run an unscoped package by name (no `@scope/` prefix), enforcing rule `V-S01-002`.

```bash
bun node_modules/.bin/vulcan check runners
```

`check` is the only subcommand and takes no flags. Run it from the project root (a git repository).

## What it reads and skips

Reads every file from `git ls-files` as text, skipping:

- Files over 1 MiB, files with a null byte in the first 8,000 bytes, and binary extensions (images, fonts, archives, `.wasm`, video).
- `node_modules`, `dist`, `build`, `coverage`, `__tests__`, `__fixtures__`, `fixtures`, `*.test.*`/`*.spec.*` JS/TS files, and lockfiles (`bun.lock`, `bun.lockb`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`).
- Frozen history: dated changelog entries (`changelogs/YYYY-MM-DD-<slug>.md`) and version folders (`log.md`, `migration.yaml`) whose `log.md` contains `released:`.

### Flagged commands

- `bunx`, `pnpx`, `bun x`, `npx`, `npm exec`, `pnpm dlx`, or `yarn dlx` (also behind `corepack`), with or without `--no-install`, followed by an unscoped name.
- `bun create`, `npm init`, `npm create`, `pnpm create`, or `yarn create` with a name (bare `npm init` passes; scoped `@scope/name` passes; bare `@scope` fails because it means `@scope/create`).
- `bun add -g` / `--global`.

Unknown flags are treated as taking the next word so they cannot hide the package name. `-c` on `npx`/`npm exec` parses its string as a nested command; on `pnpm`, `-c`/`--shell-mode` are switches. The live `guard-git` hook also inspects wrappers (`taskset`, `flock`, `runuser`, `parallel`, `xargs`, `find -exec`) and `-c` strings (`su`, `script`, `flock`, `runuser`, `sh`).

### Allowed

- Scoped packages (`@scope/name`). In tracked files, shell placeholders after `@` (`$(...)`, `${...}`) pass; in live agent commands they are blocked because a variable can hold `npm:<name>`.
- Names listed in [`guard.runners.allow`](/references/configuration/guard#guard-runners-allow) with an optional version or tag (`shadcn@latest` passes; `shadcn@npm:ardor` fails). The check reads the manifest regardless of `VULCAN_GUARD_ASKS` or `VULCAN_GUARD_OUTSIDE`; when either is `deny`, the live hook ignores `guard.runners.allow`.

## Output and example marker

Findings print to stderr:

<!-- runners: example -->
```text
<file>:<line>: <runner> <name> fetches a package by name; run `bun node_modules/.bin/<bin>` from the project root, or through a make target (V-S01-002)
```

A runner with no name prints `(no name)`. In Markdown files only, add `<!-- runners: example -->` on the line before a line or fenced block to exclude intentional warnings; the count prints to stderr.

## Exit codes

| Code | When |
| --- | --- |
| `0` | No findings |
| `1` | At least one finding |
| `2` | Bad arguments/flags, or `git ls-files` failed (not a git repo) |

## Security risk

On npm, unscoped names `vulcan`, `devz`, `ardor`, and `ignis` belong to unrelated packages, and `vulcan-atlas` is a placeholder. Bun can also execute a stale cached copy from `~/.bun/install/cache/.bunx-<uid>/<name>@latest/` (treated as fresh for 24 hours in Bun 1.4.5, and reused indefinitely under `--no-install`). If a bare `bunx` ever ran for any of those names, delete the matching entries under `~/.bun/install/cache/.bunx-*/`.

Always use `bun node_modules/.bin/<bin>` from the project root or a make target. Avoid `bun run <name>` when fallback is unacceptable, because it falls back to `$PATH` if no linked bin exists.

## See also

- [Hooks reference](/references/hooks/)
- [`guard.runners.allow`](/references/configuration/guard#guard-runners-allow)
- [`vulcan project doctor`](/references/commands/doctor)
