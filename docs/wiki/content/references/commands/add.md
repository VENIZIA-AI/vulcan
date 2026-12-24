---
title: vulcan package add
description: Add an app, library, or shared package to a monorepo created by vulcan project init --preset.
---

# vulcan package add

Run `vulcan package add` at the root of a monorepo created by `vulcan project init --preset`. In a terminal it prompts ([Interactive prompts](/references/prompts)); otherwise pass `--app`, `--lib`, or `--shared`. The kind is never defaulted.

```bash
bun node_modules/.bin/vulcan package add --preset ignis --app api2
bun node_modules/.bin/vulcan package add --preset ignis --lib billing
bun node_modules/.bin/vulcan package add --preset ignis --shared common
```

- `--app`: runnable app.
- `--lib`: library that may depend on the framework ([Presets](/references/presets#a-library-kind)).
- `--shared`: side-neutral package with no framework dependency ([Presets](/references/presets#a-shared-kind)).

## Options

| Flag | Default | Meaning |
| --- | --- | --- |
| `--preset <name\|file:path>` | required | Preset package. Bare names resolve to `@venizia/<name>`. |
| `--app <name>` | prompted | New app name. |
| `--lib <name>` | prompted | New library name. |
| `--shared <name>` | prompted | New shared package name. |
| `--backend-dir <path>` | layout folder | Folder for backend apps. |
| `--frontend-dir <path>` | layout folder | Folder for frontend apps. |
| `--api <app>` | prompted | Backend app that a frontend proxies `/api` to. |
| `--no-api` | `false` | Frontend only: skip API proxy setup. |
| `--dir <folder>` | `shared` folder | Target folder for `--lib` or `--shared`. |
| `--scope <@scope>` | folder or root scope | npm scope for the package name. Folder stays bare. |

- Names use lowercase letters, digits, and `-`, starting with a letter or digit.
- Pass only one of `--app`, `--lib`, or `--shared`. `--shared-dir` belongs to `init`.
- `VULCAN_NO_INSTALL=1` skips install, `sync`, and checks (refuses npm presets; use `file:`).

## Add a frontend

```bash
bun node_modules/.bin/vulcan package add --preset ardor --app web --frontend-dir apps --api core-api
```

Without a terminal, pass `--api <backend>` or `--no-api`. The proxy target reads the port from `<backend>/.env.example` into <code v-pre>{{apiUrl}}</code>.

## Add a library

A library has no port, URLs, or `/api` proxy.

- **Folder:** `--dir`, else the sole `shared` folder in `layout`, else the folder existing libraries share. Multiple `shared` folders without a terminal require `--dir`. A valid new `--dir` is added to `project.layout.shared`.
- **Scope:** `--scope`, else the scope shared by packages in that folder, else the root `package.json` scope, else bare.
- **Entry:** joins `workspaces`, sets `type: "lib"` and `path` in config, and tags its knowledge page `library`.

## Add a shared package

Same placement and scope rules as `--lib`, with four differences:

1. Files come from the preset's `shared` kind (<code v-pre>{{project}}</code>, <code v-pre>{{shared}}</code>, <code v-pre>{{package}}</code>).
2. Lives in the same `shared` folder as libraries.
3. Config entry adds `presetType: "shared"` next to `type: "lib"`.
4. Adds no dependency on the preset package.

## Folders and writes

- Folders have 1 to 4 path segments and cannot nest inside or around another listed folder. A folder that strands existing apps is refused.
- Writes `<folder>/<name>/`, updates root `package.json` (`workspaces` and `catalog`), updates the `vulcan:apps` block in config, and adds the concept page plus index link in `.agents/knowledge/`.
- Existing `catalog` versions win over preset ranges. `devPort` increments to the next free port for apps.
- `file:` presets warn that the path works only on this machine.
- After writing, runs `bun install`, `vulcan project sync`, preset `checks`, `vulcan project doctor`, and `vulcan okf check --strict`.

> [!WARNING] Partial writes on post-write failure
> If install, sync, or a check fails, `add` stops at that step and leaves already-written files on disk.

## Refusals

All refusals exit `1` before the first write:

- Not at monorepo root, missing kind flag, or multiple kind flags.
- `<dir>` already exists, invalid path/name/`--scope`, or nested/conflicting folders.
- Missing `--backend-dir`, `--frontend-dir`, `--dir`, or `--api`/`--no-api` when ambiguous without a terminal.
- `--api` does not name a backend app, or `<app>/.env.example` lacks `*PORT=<number>`.
- Preset lacks a `lib` or `shared` kind.
- Catalog pins a prerelease, a non-version range/URL, or a version incompatible with the preset.
- Missing `vulcan:apps` block (prints the lines to paste by hand).

## See also

- [`vulcan project init`](/references/commands/init)
- [`vulcan package diff`](/references/commands/preset)
- [The `layout` key](/references/configuration/project#project-layout)
