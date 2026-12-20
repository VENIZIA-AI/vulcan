---
title: vulcan package add
description: Add another app, a library or a shared package to a monorepo that vulcan project init created, from a framework preset - a backend, a frontend that proxies to one, a library other apps import, or a side-neutral package.
---

# vulcan package add

`vulcan package add` puts one more app, one library or one shared package into a monorepo that `vulcan project init --preset` created.
Run it at the monorepo root:

```bash
bun node_modules/.bin/vulcan package add --preset <name>
```

> In a terminal that can draw menus, every question is a menu, not a typed answer; see [Interactive prompts](/references/prompts). The samples below show what a plain terminal (`TERM=dumb`) asks.

The command:

1. Asks what to create (when the preset makes more than one kind), the folder and the name.
2. Copies the preset.
3. Registers it.
4. Then installs and checks.

In a terminal it asks. Without one, the kind and every name come from flags:

```bash
bun node_modules/.bin/vulcan package add --preset ignis@next --app api2
bun node_modules/.bin/vulcan package add --preset ignis@next --lib billing
bun node_modules/.bin/vulcan package add --preset ignis@next --shared common
```

- `--app` makes a runnable app.
- `--lib` makes a library other apps import, which may use the project's framework. Only a preset that ships a library kind accepts it (see [Presets](/references/presets#a-library-kind)).
- `--shared` makes a side-neutral package that depends on no framework. Only a preset that ships a shared kind accepts it (see [Presets](/references/presets#a-shared-kind)).

A frontend, without a terminal, also needs `--api <backend app>` (the backend `/api` is proxied to) or `--no-api`. Without one of them `add` stops with `vulcan package add: missing --api <app> or --no-api` before it downloads anything.

The kind is never defaulted:

- With no kind flag, a terminal asks `What do you want to create? (app, lib, shared)`, listing only the kinds the preset offers.
- A preset with one kind skips that question and asks the folder and the name as it always did.

Without a terminal, `add` stops before it downloads or writes anything and prints the command of each kind:

```text
$ bun node_modules/.bin/vulcan package add --preset ignis < /dev/null
vulcan package add: say what to create - `--app <name>` (a runnable app), `--lib <name>` (a library other apps import) or `--shared <name>` (a side-neutral package other apps import)
  bun node_modules/.bin/vulcan package add --preset ignis --app <name>
  bun node_modules/.bin/vulcan package add --preset ignis --lib <name>
  bun node_modules/.bin/vulcan package add --preset ignis --shared <name>
```

The three commands print whether or not the preset has the kind. A preset without it refuses the flag when you run it (see [Refusals](#refusals)).

This page covers `add`. The first app and the monorepo come from [`vulcan project init --preset`](/references/commands/init#create-a-monorepo-with-preset); the preset format is in [Presets](/references/presets).

## Add a frontend

A frontend asks which backend app to proxy `/api` to. Without a terminal it needs `--api <app>` or `--no-api`.

This run adds the `ardor` frontend `web` in a terminal. `ardor` makes apps and libraries, so `add` asks the kind first:

```text
$ bun node_modules/.bin/vulcan package add --preset ardor
Fetching preset @venizia/ardor@latest ...
? What do you want to create? (app, lib) > app
? Frontend folder (holds every frontend app) > apps
? Name of this frontend app > web
? Backend app to proxy /api to (empty for none) > core-api
  created  apps/web/package.json
  created  package.json
  created  .configs/vulcan.config.mts
  created  .agents/knowledge/packages/web.md
  created  .agents/knowledge/index.md
bun install v1.4.3 (c6da4a4d3)
113 packages installed [769.00ms]
  unchanged CLAUDE.md
  unchanged .claude/settings.json
  unchanged .claude/skills/vulz-build
  unchanged .claude/skills/vulz-docs
  unchanged .claude/skills/vulz-fix
  unchanged .claude/skills/vulz-plan
  unchanged .claude/skills/vulz-report
  unchanged .claude/skills/vulz-research
  unchanged .claude/skills/vulz-retro
  unchanged .claude/skills/vulz-review
  unchanged .claude/skills/vulz-ship
  unchanged .claude/skills/vulz-visualize
  unchanged .mcp.json
  replaced  .agents/local/vulcan.manifest.json
  replaced  .agents/atlas.manifest.json
  replaced  AGENTS.md (Atlas block)
  unchanged .agents/local/profile.json
  unchanged .git/info/exclude
$ bun check --no-pretty -p tsconfig.json
✓ No type errors in 10 files [188.95ms]
$ devz lint
Found 0 warnings and 0 errors.
$ bun test
 1 pass
 0 fail
$ vite build --config .configs/builders/vite.config.mts
✓ built in 426ms
vulcan project doctor: OK
check: OK - OKF v0.2 + house rules - 4 files, 2 concepts
Done. apps/web is added. Next:
  make dev
  open http://localhost:3000/api/hello
  open http://localhost:3000/api/doc/explorer
  open http://localhost:5173/
```

The output of the install, the lint and the build, and the timings, are cut or differ on your machine. The preset's files are not listed. `add` also first prints the files it copied; they depend on the preset.

Without a terminal, the same run is one command:

```bash
bun node_modules/.bin/vulcan package add --preset ardor@next --app web --frontend-dir apps --api core-api
```

Without `--api` and `--no-api` it stops at once:

```text
$ bun node_modules/.bin/vulcan package add --preset ardor@next --app web --frontend-dir apps < /dev/null
vulcan package add: missing --api <app> or --no-api
```

With a published preset, `add` first prints `Fetching preset <name>@<range> ...`, then asks. The output of `bun add` is printed only when the fetch fails.

The last lines list every app of the monorepo, the one just added included: `make dev`, then one `open` line per url its preset declared (see `urls` in [Presets](/references/presets)), or the root of its port when it declared none.

::: v-pre

The frontend's dev server proxies `/api` to the port of the backend you named. A frontend preset writes that through the `{{apiUrl}}` token ([Presets](/references/presets#tokens-in-files)), so a generated `vite.config` holds, for example:

:::

```ts
export default defineConfig({
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
});
```

With `VULCAN_NO_INSTALL=1` the install, `sync` and the checks print as `skipped` and nothing runs. VULCAN's own tests use that.

## Add a backend app

```text
$ bun node_modules/.bin/vulcan package add --preset ignis --app api2
Fetching preset @venizia/ignis@latest ...
  created  services/api2/package.json
  created  package.json
  created  .configs/vulcan.config.mts
  created  .agents/knowledge/packages/api2.md
  created  .agents/knowledge/index.md
bun install v1.4.3 (c6da4a4d3)
Checked 239 installs across 278 packages (no changes) [18.00ms]
  unchanged CLAUDE.md
  unchanged .claude/settings.json
  unchanged .claude/skills/vulz-build
  unchanged .claude/skills/vulz-docs
  unchanged .claude/skills/vulz-fix
  unchanged .claude/skills/vulz-plan
  unchanged .claude/skills/vulz-report
  unchanged .claude/skills/vulz-research
  unchanged .claude/skills/vulz-retro
  unchanged .claude/skills/vulz-review
  unchanged .claude/skills/vulz-ship
  unchanged .claude/skills/vulz-visualize
  unchanged .mcp.json
  replaced  .agents/local/vulcan.manifest.json
  replaced  .agents/atlas.manifest.json
  unchanged AGENTS.md
  unchanged .agents/local/profile.json
  unchanged .git/info/exclude
$ bun check
✓ No type errors in 5 files [206.00ms]
$ devz lint
Found 0 warnings and 0 errors.
$ bun test
 2 pass
 0 fail
vulcan project doctor: OK
check: OK - OKF v0.2 + house rules - 4 files, 2 concepts
Done. services/api2 is added. Next:
  make dev
  open http://localhost:3000/api/hello
  open http://localhost:3000/api/doc/explorer
  open http://localhost:3001/api/hello
  open http://localhost:3001/api/doc/explorer
```

The second backend listens on `3001`: the preset's `devPort` is `3000` and `core-api` already holds it, so `add` takes the next free one (`PORT=3001` in `services/api2/.env.example`).

## Add a library

A library is a package other apps import: no port, no urls, no `/api` proxy. This run adds `billing` from the `ignis` preset to a project whose shared folder is `libs`:

```text
$ bun node_modules/.bin/vulcan package add --preset ignis --lib billing
Fetching preset @venizia/ignis@latest ...
  created  libs/billing/tsconfig.json
  created  libs/billing/src/index.ts
  created  libs/billing/src/services/greeting.service.test.ts
  created  libs/billing/src/services/greeting.service.ts
  created  libs/billing/.configs/lints/oxlint.config.mts
  created  libs/billing/.configs/lints/eslint.config.mjs
  created  libs/billing/.configs/formatters/.ignore
  created  libs/billing/package.json
  created  package.json
  created  .configs/vulcan.config.mts
  created  .agents/knowledge/packages/billing.md
  created  .agents/knowledge/index.md
bun install v1.4.3 (c6da4a4d3)
Checked 240 installs across 279 packages (no changes) [19.00ms]
  unchanged CLAUDE.md
  unchanged .claude/settings.json
  unchanged .claude/skills/vulz-build
  unchanged .claude/skills/vulz-docs
  unchanged .claude/skills/vulz-fix
  unchanged .claude/skills/vulz-plan
  unchanged .claude/skills/vulz-report
  unchanged .claude/skills/vulz-research
  unchanged .claude/skills/vulz-retro
  unchanged .claude/skills/vulz-review
  unchanged .claude/skills/vulz-ship
  unchanged .claude/skills/vulz-visualize
  unchanged .mcp.json
  replaced  .agents/local/vulcan.manifest.json
  replaced  .agents/atlas.manifest.json
  unchanged AGENTS.md
  unchanged .agents/local/profile.json
  unchanged .git/info/exclude
$ bun check
✓ No type errors in 3 files [106.20ms]
$ bun --config=.configs/linters/lint.toml lint --no-script --max-warnings=0
Found 0 warnings and 0 errors.
$ bun test --preload @venizia/dev-configs/testing/tmpdir-preload
 1 pass
 0 fail
vulcan project doctor: OK
check: OK - OKF v0.2 + house rules - 5 files, 3 concepts
Done. libs/billing is added.
```

The `package.json` it wrote lists dependencies as `catalog:`; the ranges went into the root `catalog`, where a version the monorepo already pins wins:

```json
{
  "name": "billing",
  "version": "0.0.0",
  "private": true,
  "exports": {
    ".": "./src/index.ts"
  },
  "imports": {
    "#src/*.json": "./src/*.json",
    "#src/*": "./src/*.js"
  },
  "scripts": {
    "typecheck": "bun check",
    "lint": "bun --config=.configs/linters/lint.toml lint --no-script --max-warnings=0",
    "lint:fix": "bun --config=.configs/linters/lint.toml lint --no-script --fix --rule=arrow-body-style:off",
    "fmt": "bun --config=.configs/formatters/fmt.toml fmt --no-script",
    "test": "bun test --preload @venizia/dev-configs/testing/tmpdir-preload",
    "clean": "devz clean"
  },
  "devDependencies": {
    "@types/bun": "catalog:",
    "@venizia/dev-configs": "catalog:",
    "@venizia/ignis": "catalog:",
    "typescript": "catalog:"
  },
  "peerDependencies": {
    "@venizia/ignis": "catalog:"
  }
}
```

In a terminal, the library questions are the kind, the name and then the folder with its default:

```text
? What do you want to create? (app, lib) > lib
? Name of this library > invoices
? Folder (libs) >
```

Where the library goes, and what it is called:

- **The folder** is `--dir`, else the one `shared` folder of `layout`, else the one folder the existing libraries share.
  - With several `shared` folders and no `--dir`, `add` refuses and lists them (`pass --dir <folder> (the layout lists 'kits/a', 'kits/b')`); a terminal picks one.
  - A `--dir` the layout does not list yet is added to `project.layout.shared` when it is a valid layout folder that nests with no other.
  - A `--dir` that is not one (uppercase, a dot, more than 4 segments, or nested with a listed folder) is still used, and `add` prints one line saying why it was not recorded (`note: 'libs/UI' is not added to layout.shared (...)`).
  - With none of those, `add` refuses: `vulcan package add: where should billing go? pass --dir <folder>`. In a terminal it asks `Folder (libs)`, with that default.
- **The scope** is `--scope @acme`, else the scope the packages in that folder agree on, else the scope of the project's own `package.json` (`@acme/shop` gives `@acme`), else none. If the packages there use more than one scope, `add` refuses and asks for `--scope`.
- **The workspace** must cover the folder. A new folder is added to `workspaces`, as for an app.
- **The registration** is a `packages` entry with `type: "lib"` and an explicit `path`, so `doctor` does not ask a library to live in a backend or frontend folder; it only checks that a `workspaces` glob covers it. The knowledge page is tagged `library`.

## Add a shared package

A shared package is the third kind a preset can ship. It is side-neutral: it belongs to no backend or frontend framework, and apps of either side import it.

`--shared` follows every rule of `--lib` above: the folder, the scope, the workspace, the generated `package.json`, the knowledge page and the checks.

```bash
bun node_modules/.bin/vulcan package add --preset <name> --shared common
```

Four things differ from a library:

::: v-pre

- **The files** come from the preset's shared kind, not its lib kind. They take the tokens `{{project}}`, `{{shared}}` (the folder name, `common`) and `{{package}}` (the npm name).
- **The folder** is the same one a library uses. It comes from `--dir` or the project's `layout`, never from the preset or the kind, so a library and a shared package sit side by side in one `shared` folder.
- **The config entry** carries `presetType: "shared"` next to `type: "lib"`; a library carries no `presetType`. The preset's record gains a `shared` summary ([Configuration](/references/configuration/project#project-presets)).
- **No app of the preset is needed.** The command adds no dependency on the preset's package, to the root or to the new package. A project with only frontend apps runs `vulcan package add --preset ignis@next --shared common` with no IGNIS app and no backend folder; the dependencies it adds are the ones the shared preset file lists.

:::

The package's entry in the `packages` list of the config then reads:

```json
{ "dir": "common", "name": "common", "path": "libs/common", "type": "lib", "presetType": "shared" }
```

[`vulcan package diff`](/references/commands/preset) reads `presetType` to pick the files to compare.

## Options

| Flag | Meaning |
|---|---|
| `--preset <name\|file:path>` | The preset package. Required (see below) |
| `--app <name>` | The name of the new app. Always asked in a terminal, never pre-filled |
| `--backend-dir <path>` | The folder for backend apps. Used when the preset is a backend |
| `--frontend-dir <path>` | The folder for frontend apps. Used when the preset is a frontend |
| `--api <app>` | A frontend only: the backend app to proxy `/api` to |
| `--no-api` | A frontend only: proxy to nothing |
| `--lib <name>` | Create a library other apps import, instead of an app (see below) |
| `--shared <name>` | Create a side-neutral package, from the preset's shared kind (see below) |
| `--dir <folder>` | A library or shared package only: the folder it goes in, from the root. Default: the one `shared` folder; with none, the one folder your libraries share; otherwise required |
| `--scope <@scope>` | The npm scope of the package name (see below) |

About the flags above:

- `--preset`: a name without a scope means `@venizia/<name>`; `name@version` pins a version, and the default is `latest`.
- `--lib`: it may use the project's framework. Not with `--app` or `--shared`.
- `--shared`: it depends on no framework, so apps of either side import it. Not with `--app` or `--lib`. `--shared-dir` is a different flag: the folder option of `init`.
- `--scope`: it applies to a library, a shared package and an app. `--app web --scope @acme` names the app `@acme/web`. A library with no flag takes the scope its folder agrees on, as above; an app with no flag stays bare. The folder and the dir registered in the config stay bare. A menu asks for it for an app (empty for none); a plain terminal does not.

A name is lowercase letters, digits and `-`, and starts with a letter or digit.

A name is never invented: without a terminal, no kind flag is an error that prints the command of each kind, and `--lib` or `--shared` alone with no name is an error that names the flag.

Without a terminal, the flags are checked before the preset is downloaded:

- No kind flag.
- A side folder that neither the flag nor `layout` gives (or, when `layout` lists several for the side, the flag is missing).
- A frontend with neither `--api` nor `--no-api`.

A preset's side is known then only from the flags: `--frontend-dir`, `--api` or `--no-api` mean a frontend, `--backend-dir` alone a backend. With none of them, the side check waits for the download.

## The folder

The preset says whether it is a backend or a frontend, and the app goes in one of that side's folders in `.configs/vulcan.config.mts`. A folder is a path of 1 to 4 segments (`--frontend-dir frontends/guests`; see [the `layout` key](/references/configuration/project#project-layout)).

- One folder listed: it is the folder. Another valid folder given with the flag is added to the list (the string becomes a list) and the confirmation says so.
- Several folders listed: pick one with the flag, or in a terminal from a menu. Without a terminal and without the flag, `add` refuses and lists them.
- A folder that is another key's, or nested in or around a listed one, is refused.

- The question shows the folder you chose before in parentheses: `Backend folder (holds every backend app) (services)`.
- Without a terminal and without the flag, the stored folder is used.
- A different folder is refused, because the apps already there would be stranded.
- A side with no folder yet (the first frontend) is asked with nothing pre-filled, or takes its flag. The folder is added to `workspaces`.

## What it writes

| File | Change |
|---|---|
| `<folder>/<app>/` | The preset's files, with the placeholders filled in, and a generated `package.json` |
| `package.json` | The folder joins `workspaces`; the preset's versions join `catalog` |
| `.configs/vulcan.config.mts` | The `vulcan:apps` block is read and extended |
| `.agents/knowledge/` | A concept for the app, and one bullet in `index.md` |

More on the rows:

::: v-pre

- `<folder>/<app>/`: a library or shared package goes in `<folder>/<name>/`, from the lib or shared kind. The placeholders are `{{project}}`, `{{app}}`, `{{appPath}}`, `{{devPort}}` and `{{apiUrl}}`.
- `package.json`: an array stays an array, and the catalog stays where the project keeps it (top level or inside `workspaces`).
- `.configs/vulcan.config.mts`: the block between `vulcan:apps:start` and `vulcan:apps:end` is extended with `layout`, the new `packages` entry and the preset's `atlas` sources. Everything you added outside the markers is untouched and never copied in.
- `.agents/knowledge/`: the bullet goes after the last one under `## Apps` in `index.md`. A section is added when there is none; the rest of the file is yours.

:::

Then it runs:

- `bun install`.
- `vulcan project sync` from the installed CLI.
- The preset's `checks` in the new app.
- `vulcan project doctor`.
- `vulcan okf check --strict`.

The first failure stops the command, and the files stay for you to inspect.

Two rules keep apps consistent:

- **The catalog keeps its versions.** A version already in `catalog` wins over the preset's, so every app shares one copy of each package.
- **A `file:` preset warns.** Its catalog entry is `file:<path>`, which only works on this machine; `add` prints a `warning:` line saying so and writes it anyway.
- **The port is the next free one.** The preset's `devPort` is used unless another app's `.env.example` already holds it. A second backend that asks for `3000` gets `3001`:

  ```text
  $ cat services/api2/.env.example
  PORT=3001
  ```

## Refusals

Every refusal happens before the first write, with exit code 1.

| Message | Cause and fix |
|---|---|
| `vulcan package add: run it at the root of a monorepo vulcan project init created (...)` | The folder has no `layout`. Run `add` at the monorepo root |
| `vulcan package add: the backend folder 'services/x' does not fit the layout ... are nested` | A folder inside another listed folder, or around one. Pick a folder that is neither |
| `vulcan package add: missing --backend-dir (...)` | Several folders are listed and there is no terminal. Pass one |
| `vulcan package add: --backend-dir '../x' ...` | The folder is not a layout folder (rules below) |
| `vulcan package add: missing --app (Name of this [backend\|frontend] app) - names are never chosen for you` | `--app` was given with no name and there is no terminal to ask. Pass the name |
| `vulcan package add: services/billing already exists` | An app or folder has that name. Pick another |
| `vulcan package add: say what to create - ...` | No kind flag, and no terminal to ask. The message prints the command of each kind |
| `vulcan package add: --app, --lib and --shared cannot be used together` | One kind per run |
| `vulcan package add: --shared needs a name` | `--shared` with no name and no terminal to ask. Pass the name (`--lib` says the same with `--lib`) |
| `vulcan package add: preset @acme/api has no lib kind` | `--lib` on a preset with no `vulcan.presets.lib`. Use `--app`, or another preset |
| `vulcan package add: preset @acme/api has no shared kind (...)` | `--shared` on a preset with no `vulcan.presets.shared`. Nothing is written (details below) |
| `vulcan package add: where should billing go? pass --dir <folder>` | A library with no `--dir`, no `shared` folder and no folder shared by existing libraries |
| `vulcan package add: the packages in libs use more than one scope (@a, @b) - pass --scope <@scope>` | The folder's packages disagree on a scope |
| `vulcan package add: --scope 'acme' is not a scope like @acme` | A scope starts with `@` |
| `vulcan package add: the monorepo pins typescript ^6.0.3, but the preset needs ^7.0.0 - ...` | The preset declares `peers` that the catalog does not satisfy (details below) |
| `vulcan package add: the monorepo pins x ^0.2.2-5, a prerelease, which does not meet the preset's ^0.2.2 ...` | A prerelease sorts before its release, so it does not meet a plain range. Pin a release in the catalog first |
| `vulcan package add: the monorepo pins x workspace:*, which is not a version vulcan can compare ...` | The catalog value is a range, a `workspace:` link or a URL. Pin a version first |
| `vulcan package add: the frontend folder 'services' is the backend folder in ...` | A folder holds one kind of code. Pick another |
| `vulcan package add: missing --api <app> or --no-api` | A frontend without a terminal needs one of the two flags |
| `vulcan package add: --api 'x' is not a backend app of this monorepo` | `--api` takes the name of an app under the backend folder |
| `vulcan package add: no *PORT=<number> line in services/core-api/.env.example to proxy to` | The backend app has no port line to read |
| `vulcan package add: the vulcan:apps block is gone from .configs/vulcan.config.mts - add by hand:` | The markers were edited away. `add` prints the lines to paste and never rewrites your config |
| `vulcan package add: the vulcan:apps block in .configs/vulcan.config.mts is not the JSON vulcan wrote - add by hand:` | The block between the markers was edited into something else. Same: the new lines are printed |

Full text and details of the rows that were shortened:

- `vulcan package add: run it at the root of a monorepo vulcan project init created (no layout in .configs/vulcan.config.*)`.
- `vulcan package add: the backend folder 'services/x' does not fit the layout of .configs/vulcan.config.mts: ... are nested`.
- `vulcan package add: missing --backend-dir (Backend folder (holds every backend app); the layout lists backends, backends-2) - names are never chosen for you`.
- `--backend-dir` rules: no `..`, no leading or trailing `/`, no backslash, no `node_modules`, at most 4 segments of lowercase letters, digits and `-`.
- `vulcan package add: preset @acme/api has no shared kind (it makes: app and lib); a preset with one: run bun node_modules/.bin/vulcan package add --preset ignis --shared x`. The message names what the preset makes. It then names every preset that has a shared kind, each with its command. The project's recorded presets come first, then the official ones. When none is known it says `no preset known to this project or to the official list has one`.
- `vulcan package add: the monorepo pins typescript ^6.0.3, but the preset needs ^7.0.0 - move the catalog first`. Change the catalog version first. A pin equal to the version the preset itself lists is never refused.
- `vulcan package add: the frontend folder 'services' is the backend folder in .configs/vulcan.config.mts; each kind of code needs its own folder`.

The preset itself can also be refused; those messages are listed under [`vulcan project init`](/references/commands/init#refusals).

## See also

- [`vulcan package diff`](/references/commands/preset): what a preset changed since `add` copied it
- [`vulcan project init`](/references/commands/init)
- [Presets](/references/presets)
- [The `layout` key](/references/configuration/project#project-layout)
