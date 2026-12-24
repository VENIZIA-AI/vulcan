---
title: vulcan package diff
description: Compare a package's files against what its preset generates today without modifying any file.
---

# vulcan package diff

`vulcan package diff <package>` compares files in an app, library, or shared package against what a preset renders today (`same`, `differs`, or `missing`). It is read-only and never writes to your project.

Use it after a preset updates, because `vulcan package add` refuses to overwrite an existing folder or listed package. Run it from the monorepo root; `<package>` is the entry's `dir` (or `path`) in config `packages`.

```bash
bun node_modules/.bin/vulcan package diff core-api
bun node_modules/.bin/vulcan package diff common --preset @acme/kit
```

## Options

| Flag | Default | Meaning |
| --- | --- | --- |
| `--preset <name\|file:path>` | auto-detected | Preset to render (see forms below) |
| `--api <backend app>` | none | Proxy target for a frontend app whose preset uses `apiUrl` |
| `--no-api` | off | Explicit empty proxy target for a frontend app |
| `--full` | off | Print unified diff (`-` package, `+` preset) under each differing file |
| `--check` | off | Exit `1` when any file differs or is missing (for CI) |

- **`--preset` forms:** bare `name` reads `node_modules`; `name@range` fetches into the project tmp folder (`.agents/tmp/` by default, uses network) and deletes it afterward; `file:<path>` reads a local checkout.
- **`--api` / `--no-api`:** required when a frontend preset uses the proxy target (it cannot be inferred). Refused on libraries and shared packages.

## Output statuses

| Status | Meaning |
| --- | --- |
| `same` | Matches the rendered preset file exactly |
| `differs` | Differs from the preset. Notes: `(+N -M)` line delta, `(binary)` byte compare, `(line endings or the last newline)`, `(too large to diff)`, or `(the app/package has a folder here)`. |
| `missing` | Preset emits the file, package does not (cannot distinguish new preset file from locally deleted file). |

- Extra files owned only by the package are not listed.
- For libraries and shared packages, `package.json` is skipped because `add` generates it.
- Labels say `the app` for apps and `the package` for libraries/shared packages.

## Preset resolution

`add` does not record which preset created a package:

- **App:** uses `--preset`; otherwise matches the recorded preset in config for the app's side (backend/frontend) that the app's `package.json` depends on.
- **Library / shared:** uses `--preset` (must ship the matching kind); otherwise uses the single recorded preset shipping that kind (`presetType: "shared"` in [project.packages](/references/configuration/project#project-packages) vs default lib). A shared package never uses a lib kind, and a lib never uses a shared kind.

No match or multiple matches stops and asks for `--preset`. Without `--preset` or `name@range`, it reads the installed copy (app's `node_modules` first for isolated installs, then monorepo root) with no network call.

## Rendering tokens

::: v-pre

Same rules as `add`: dotfile names (`_env.example`), token substitution, binary files copied untouched, symlinks skipped.

| Package | Tokens |
| --- | --- |
| App | `{{project}}`, `{{app}}`, `{{appPath}}`, `{{devPort}}`, `{{apiUrl}}` |
| Library | `{{project}}`, `{{lib}}` (`dir`), `{{package}}` (npm name) |
| Shared | `{{project}}`, `{{shared}}` (`dir`), `{{package}}` |

`{{devPort}}` reads the app's `.env.example` (else the preset default). `{{project}}` uses config `name`, else root package name (else package `dir` for lib/shared).

:::

## Exit codes

| Code | When |
| --- | --- |
| `0` | Report printed (with `--check`, nothing differs or is missing) |
| `1` | `--check` found differences/missing files, unknown package, missing/ambiguous/uninstalled preset, preset refusal, missing `--api`/`--no-api` on frontend app or passed on lib/shared, duplicate/valueless `--preset` or `--api`, app outside layout folders, missing/invalid `package.json`, invalid config, unknown argument, or not a monorepo |

## See also

- [`vulcan package add`](/references/commands/add)
- [Presets](/references/presets)
