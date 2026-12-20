---
title: vulcan package add
description: Add another app, a library or a shared package to a monorepo created by vulcan project init --preset.
---

# vulcan package add

`vulcan package add` adds an app, a library, or a side-neutral shared package to a monorepo created by `vulcan project init --preset`. Run it at the monorepo root.

```bash
bun node_modules/.bin/vulcan package add --preset ignis@next --app api2
bun node_modules/.bin/vulcan package add --preset ignis@next --lib billing
bun node_modules/.bin/vulcan package add --preset ignis@next --shared common
```

A successful backend run prints the files it created, runs install, sync, and checks, then prints the next steps:

```text
$ bun node_modules/.bin/vulcan package add --preset ignis@next --app api2
Fetching preset @venizia/ignis@next ...
  created  services/api2/package.json
  created  package.json
  created  .configs/vulcan/project.mts
  created  .agents/knowledge/packages/api2.md
  created  .agents/knowledge/index.md
vulcan project doctor: OK
check: OK - OKF v0.2 + house rules - 4 files, 2 concepts
Done. services/api2 is added. Next:
  make dev
  open http://localhost:3000/api/hello
  open http://localhost:3000/api/doc/explorer
  open http://localhost:3001/api/hello
  open http://localhost:3001/api/doc/explorer
```

The `created` lines and the `Done` lines were run on the current CLI; the `Fetching preset` line is the code's format. The install, sync, check, `doctor` and `okf` lines are left from an older real run, which also printed the install and preset-check lines between them.

In a terminal, `add` asks interactively ([Interactive prompts](/references/prompts)). Without a terminal, pass the kind flag (`--app`, `--lib`, or `--shared`). The kind is never defaulted.

- `--app` creates a runnable app.
- `--lib` creates a library that may use the framework ([Presets](/references/presets#a-library-kind)).
- `--shared` creates a side-neutral package with no framework dependency ([Presets](/references/presets#a-shared-kind)).

## Options

| Flag | Default | Meaning |
| --- | --- | --- |
| `--preset <name\|file:path>` | required | Preset package. Bare names mean `@venizia/<name>`. |
| `--app <name>` | prompted | New app name. |
| `--lib <name>` | prompted | New library name. |
| `--shared <name>` | prompted | New shared package name. |
| `--backend-dir <path>` | layout folder | Folder for backend apps. |
| `--frontend-dir <path>` | layout folder | Folder for frontend apps. |
| `--api <app>` | prompted | Backend app that a frontend proxies `/api` to. |
| `--no-api` | `false` | Frontend only: do not configure an API proxy. |
| `--dir <folder>` | `shared` folder | Target folder for `--lib` or `--shared`. |
| `--scope <@scope>` | folder or root scope | npm scope for the package name. Folder stays bare. |

- Names use lowercase letters, digits, and `-`, starting with a letter or digit.
- `--app`, `--lib`, and `--shared` cannot be used together.
- `--shared-dir` belongs to `init`, not `add`.
- With `VULCAN_NO_INSTALL=1`, install, `sync`, and checks are skipped.

## Add a frontend

```bash
bun node_modules/.bin/vulcan package add --preset ardor@next --app web --frontend-dir apps --api core-api
```

- Without a terminal, a frontend requires `--api <backend>` or `--no-api`.
- The frontend proxies `/api` to the port read from `<backend>/.env.example` via `{{apiUrl}}`.
- After checks pass, `add` prints `make dev` and `open` lines for every app in the monorepo.

## Add a library

A library has no port, URLs, or `/api` proxy.

- **Folder:** uses `--dir`, else the sole `shared` folder in `layout`, else the folder existing libraries share.
- **Ambiguous folder:** if multiple `shared` folders exist without a terminal, pass `--dir`.
- **New folder:** a valid new `--dir` is added to `project.layout.shared`.
- **Scope:** uses `--scope`, else the scope packages in that folder agree on, else the root `package.json` scope, else bare.
- **Workspace entry:** the folder joins `workspaces`, the config entry sets `type: "lib"` and `path`, and the knowledge page is tagged `library`.

## Add a shared package

`--shared` follows the same placement and scope rules as `--lib`, with four differences:

1. Files come from the preset's `shared` kind (`{{project}}`, `{{shared}}`, `{{package}}`).
2. It lives in the same `shared` folder as libraries.
3. Its config entry adds `presetType: "shared"` next to `type: "lib"`.
4. It adds no dependency on the preset package itself.

```json
{ "dir": "common", "name": "common", "path": "libs/common", "type": "lib", "presetType": "shared" }
```

## The folder

- Folders have 1 to 4 path segments.
- Folders cannot nest inside or around another listed folder.
- If one folder is listed for a side, `add` uses it automatically.
- If several folders are listed, pass the flag or pick in a terminal.
- A different folder that strands existing apps is refused.

## What it writes

| File | Change |
| --- | --- |
| `<folder>/<name>/` | Preset files with tokens filled and a generated `package.json`. |
| `package.json` | Adds folder to `workspaces` and new versions to `catalog`. |
| `.configs/vulcan.config.mts` | Updates the `vulcan:apps` block with layout, package entry, and atlas sources. |
| `.agents/knowledge/` | Adds the package concept and links it in `index.md`. |

- Existing versions in `catalog` win over preset ranges.
- For apps, `devPort` increments to the next free port if another app already holds it.
- `file:` presets print a warning that the path works only on this machine.
- After writing, `add` runs `bun install`, `vulcan project sync`, preset `checks`, `vulcan project doctor`, and `vulcan okf check --strict`.
- On failure, `add` stops at the first failed step and leaves written files on disk.

## Refusals

All refusals exit `1` before the first write.

| Message | Cause and fix |
| --- | --- |
| `vulcan package add: run it at the root of a monorepo ...` | Run from the monorepo root. |
| `vulcan package add: the backend folder '<path>' does not fit the layout ...` | Folder nests with another listed folder. |
| `vulcan package add: missing --backend-dir (...)` | Multiple folders listed. Pass one. |
| `vulcan package add: --backend-dir '<path>' ...` | Invalid path segment or `node_modules`. |
| `vulcan package add: <dir> already exists` | Pick another name. |
| `vulcan package add: say what to create - ...` | Pass `--app`, `--lib`, or `--shared`. |
| `vulcan package add: --app, --lib and --shared cannot be used together` | Pass one kind per run. |
| `vulcan package add: --shared needs a name` | Pass the package name. |
| `vulcan package add: preset <pkg> has no lib kind` | Use `--app` or another preset. |
| `vulcan package add: preset <pkg> has no shared kind (...)` | Pick a preset that offers a shared kind. |
| `vulcan package add: where should <name> go? pass --dir <folder>` | Pass `--dir`. |
| `vulcan package add: the packages in <dir> use more than one scope ...` | Pass `--scope`. |
| `vulcan package add: --scope '<val>' is not a scope like @acme` | Scope must start with `@`. |
| `vulcan package add: the monorepo pins <pkg> <v1>, but the preset needs <v2> ...` | Move the catalog version first. |
| `vulcan package add: the monorepo pins <pkg> <pre>, a prerelease ...` | Pin a release in catalog first. |
| `vulcan package add: the monorepo pins <pkg> <val>, which is not a version ...` | Replace range or URL with a plain version. |
| `vulcan package add: the frontend folder '<dir>' is the backend folder ...` | Give each kind its own folder. |
| `vulcan package add: missing --api <app> or --no-api` | Pass `--api` or `--no-api` for frontends. |
| `vulcan package add: --api '<x>' is not a backend app of this monorepo` | Name an existing backend app. |
| `vulcan package add: no *PORT=<number> line in <app>/.env.example ...` | Add a `PORT=` line to `.env.example`. |
| `vulcan package add: the vulcan:apps block is gone ...` | Paste the printed lines into config by hand. |

## See also

- [`vulcan package diff`](/references/commands/preset)
- [`vulcan project init`](/references/commands/init)
- [Presets](/references/presets)
- [The `layout` key](/references/configuration/project#project-layout)
