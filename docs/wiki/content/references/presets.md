---
title: Presets
description: The format of a VULCAN preset - the package field, the preset.json keys, the files tokens and the dotfile names - for framework authors.
---

# Presets

A preset is the app template a framework ships in its own npm package. `vulcan project init --preset` and `vulcan package add --preset` read it and create the app.
A preset is data only: VULCAN never imports or runs code from it.

Two things make a package a preset. The first is a `vulcan.presets.app` field in its `package.json`, the path to `preset.json`:

```json
{
  "name": "@acme/api",
  "version": "1.0.0",
  "files": ["dist/presets"],
  "vulcan": { "presets": { "app": "./dist/presets/app/preset.json" } }
}
```

The second is that `preset.json`, with the files it copies next to it:

```json
{
  "presetVersion": 1,
  "side": "backend",
  "summary": "A small HTTP API on Bun with one route.",
  "devPort": 3000,
  "dependencies": { "hono": "^4.13.13" },
  "devDependencies": { "@types/bun": "^1.4.1", "@venizia/dev-configs": "^0.3.4", "typescript": "^6.0.3" },
  "scripts": { "server:dev": "bun run src/index.ts", "typecheck": "bun check", "test": "bun test" },
  "checks": ["typecheck", "test"],
  "urls": ["/api/hello"],
  "imports": { "#src/*": "./src/*.js" },
  "files": "./files",
  "atlas": [{ "name": "acme", "repo": "acme/acme", "ref": "main" }]
}
```

```text
dist/presets/
  app/
    preset.json
    files/
      _env.example
      tsconfig.json
      .configs/lints/oxlint.config.mts
      src/index.ts
      src/__tests__/smoke.test.ts
```

The folder is yours to name; the official presets build into `dist/presets/{app,lib}`, and the examples here do the same.

The `typecheck` script is `bun check` (Bun 1.4.4 or later); it reports the same errors as `tsc`. See [bun check](https://bun.com/docs/runtime/check).

Two things matter in a script:

- Above 50 errors, identical ones are grouped unless you pass `--all`, which you want when you count errors.
- If the package has a script named `check`, `bun check` runs that script instead. Pass `--no-script` to run the type checker.

`bun check -b` also checks the projects in references, like `tsc -b`. Keep `tsc` where the run emits files (build output, declaration files).

The app must pass `vulcan project doctor`, which `init` runs last.

Its `style` check wants `@venizia/dev-configs` declared and a lint config that imports it. The example ships `.configs/lints/oxlint.config.mts` (`import { defineConfig } from 'oxlint'; import { oxlintConfigs } from '@venizia/dev-configs/linters'; export default defineConfig(oxlintConfigs);`) and lists `@venizia/dev-configs` in `devDependencies`.

A preset without them ends `init` with `[style] package.json: add @venizia/dev-configs as a devDependency - here, or at the root`.

## preset.json keys

- `presetVersion` (number, required): The format version. This VULCAN reads `1`
- `side` (`backend` or `frontend`, required): Which folder of `layout` the app goes in
- `summary` (string, required): One sentence. It becomes the app's line in the knowledge index and its concept description
- `devPort` (positive integer, required): The default dev port. `add` picks the next free one when another app holds it
- `dependencies` (object, optional): Package to range. They go in the root `catalog` and in the app as `catalog:`
- `devDependencies` (object, optional): The same, for development
- `peers` (object, optional): Package to range compared against the root `catalog` when `add` runs.
    - Only a package the catalog already lists is compared; a peer the catalog does not list is not checked.
    - A catalog pin that is not a plain version, such as `workspace:*` or a git URL, is refused.
    - A pin equal to the version this preset lists for that package in `dependencies` or `devDependencies` is accepted without the comparison, a prerelease included.
- `scripts` (object, optional): The `scripts` of the app's `package.json`.
    - Use the standard seven (`server:dev`, `compile`, `typecheck`, `lint`, `lint:fix`, `test`, `clean`; rule `V-B-05`).
    - The root `dev` script runs `server:dev` in every app.
    - `vulcan project doctor` notes an app that lacks one or carries `dev`, `start`, `build`, `rebuild`, `preview` or `server:prod`.
- `checks` (array of script names, optional): Scripts that `init` and `add` run in the app after install, in order. Each entry must be a key of `scripts`, or the preset is refused
- `urls` (array of paths, optional): Paths to open on the dev port, each starting with `/` (`/api/hello`).
    - `init` and `add` end with one `open http://localhost:<port><path>` line per path. With none, they print the root.
    - They are recorded in the app's `package.json` under `vulcan.urls`, so a later `add` prints them too.
- `imports` (object of strings, optional): Node subpath imports for the app, written to its `package.json` as `imports` exactly as given, so code can import `#src/...` with no `tsconfig` `paths`, `tsc-alias` or Vite alias.
    - Every key must start with `#`, or the preset is refused and the message names the key. Every value is a string.
    - The [tokens](#tokens-in-files) are not replaced here.
    - VULCAN 0.3.3 and older ignore the key.
- `files` (string, required): The folder to copy, relative to `preset.json`.
    - It, and the `vulcan.presets.app` path, must stay inside the package. A path that climbs out with `..` is refused.
- `atlas` (array of `{ name, repo, ref }`, optional): Documentation sources added to `knowledge.atlas.sources`, so agents read the framework's docs

The app's `package.json` is generated from these keys:

- `name` is the app name.
- `version` is `0.0.0`.
- The preset package itself is a dependency.
- A `package.json` in `files/` is overwritten.
- When the preset has `imports`, the app's `package.json` carries it after `private`; a preset without it leaves the key out.

## A library kind

A preset can also make libraries of the same framework: packages other apps import.

Add a `lib` path next to `app` under `presets`; the file it names is a second, smaller preset. A package with no `presets.lib` makes no libraries.

```json
{
  "vulcan": {
    "presets": {
      "app": "./dist/presets/app/preset.json",
      "lib": "./dist/presets/lib/preset.json"
    }
  }
}
```

Both paths are any JSON file inside the package; they need not be named `preset.json`.

A package that has `presets.lib` must keep its `presets.app` too: a lib-only package is not supported.

```json
{
  "presetVersion": 1,
  "summary": "A shared library on Bun.",
  "dependencies": { "zod": "^4.0.0" },
  "devDependencies": { "typescript": "^6.0.3" },
  "peerDependencies": { "@acme/core": "^1.0.0" },
  "scripts": { "typecheck": "bun check", "lint": "eslint .", "test": "bun test" },
  "checks": ["typecheck"],
  "imports": { "#src/*": "./src/*.js" },
  "exports": { ".": "./src/index.ts" },
  "packageFields": { "type": "module", "sideEffects": false },
  "files": "./files",
  "atlas": []
}
```

- `presetVersion`: `1`. Same rule as the app file
- `summary`: One line; it becomes the description of the package's knowledge page and its bullet in the index
- `dependencies`, `devDependencies`, `peerDependencies`: Name to range.
    - Each range joins the root `catalog` and the package's `package.json` says `catalog:`.
    - A version the monorepo already pins wins.
- `scripts`: Written to the package's `package.json`
- `checks`: Keys of `scripts` that run in the new package after the install
- `imports`: Subpath imports; every key starts with `#`
- `exports`: Written verbatim
- `packageFields`: Only `type`, `sideEffects`, `browser` and `engines`. Any other key is refused.
    - A generated key (`name`, `version`, `private`, `exports`, `imports`, `scripts`, the three dependency maps) says `is generated by vulcan - declare it in <field> instead`.
    - Anything else says `is not allowed - one of: type, sideEffects, browser, engines`.
- `files`: The folder to copy, relative to this file
- `atlas`: Sources to add, as in the app file

The app-only keys `side`, `devPort`, `urls` and `peers` are not allowed here. The file is read strictly, and a library has no port or url.

::: v-pre

The library files take the tokens `{{project}}`, `{{lib}}` (the folder name, `billing`) and `{{package}}` (the npm name, `@acme/billing`).

:::

`vulcan package add --lib` generates `package.json` as `name`, `version` (`0.0.0`), `private`, the `packageFields`, `exports`, `imports`, `scripts`, then the three dependency maps.

A library lands in the `--dir` folder, else the one `shared` folder of `layout`, else the one folder the existing libraries share. With none of those, or with several `shared` folders, `add` asks for `--dir`.

Its name takes `--scope`, else the scope the packages already in that folder agree on, else the project's own scope, else none.

See [`vulcan package add`](/references/commands/add#add-a-library).

## A shared kind

A preset can make a third kind: a side-neutral package that apps of either side import. The `lib` kind makes a library of one framework; the `shared` kind makes a package that depends on no framework.

Add a `shared` path next to `app` and `lib`:

```json
{
  "vulcan": {
    "presets": {
      "app": "./dist/presets/app/preset.json",
      "lib": "./dist/presets/lib/preset.json",
      "shared": "./dist/presets/shared/preset.json"
    }
  }
}
```

The `shared` file has the same keys as a lib preset file, the [keys listed above](#a-library-kind), read by the same schema. Its `files` folder is copied the same way.

`app` stays required: a package that has only `presets.shared` is refused, as a lib-only package is.

A package with no `presets.shared` makes no shared packages, and a VULCAN that predates the kind ignores the key.

::: v-pre

The shared files take the tokens `{{project}}`, `{{shared}}` (the folder name, `common`) and `{{package}}` (the npm name, `@acme/common`).

The token `{{lib}}` is not replaced in a shared package, and `{{shared}}` is not replaced in a library.

:::

`vulcan package add --shared` generates `package.json` and places the package by the rules of `--lib`, in the same `shared` folder of `layout`; the folder never depends on the kind.

The preset's package is not added as a dependency. So a project with only frontend apps can run `vulcan package add --preset <name> --shared common` and needs no app of that preset.

The config records the preset with a `shared` summary and the package with `presetType: "shared"` ([Configuration](/references/configuration/#project-presets)). See [`vulcan package add`](/references/commands/add#add-a-shared-package).

## Tokens in files

Every text file under `files/` has these tokens replaced.

A file with a NUL byte or invalid UTF-8 (an image, a font) is copied byte for byte, and a script keeps its executable bit. Symbolic links under `files/` are skipped.

::: v-pre

- `{{project}}`: The project name
- `{{app}}`: The app name
- `{{appPath}}`: The app's folder from the project root, with no slash at either end: `apps/web`, `be/api3`. A Dockerfile that is built from the root uses it for `COPY`
- `{{devPort}}`: The port `init` or `add` chose
- `{{apiUrl}}`: A frontend's proxy target, `http://localhost:<port>` of the backend app chosen with `--api`. Empty for a backend, with `--no-api`, and on `init`

An unknown token such as `{{other}}` stays as written.

:::

## A Dockerfile in a preset

::: v-pre

A preset may ship `.configs/builders/Dockerfile` in its `files/`. It is built from the monorepo root, so every path in it starts from the root and `{{appPath}}` names the app:

:::

```dockerfile
COPY {{appPath}}/package.json ./{{appPath}}/package.json
```

```bash
docker build -f be/api3/.configs/builders/Dockerfile \
  --build-arg APP_BUILD_COMMIT="$(git rev-parse HEAD)" \
  --build-arg APP_BUILD_BRANCH="$(git rev-parse --abbrev-ref HEAD)" .
```

The root `.dockerignore` that `vulcan project init` writes leaves out `.git`, so the image gets the commit and branch from the build arguments instead.

It also excludes `**/.env` and `**/.env.*` (and keeps `!**/.env.example`). A Dockerfile that copies the project would otherwise put every app's secrets in an image layer, which a CI cache can keep.

Never copy a file with a credential into an image:

- an `.npmrc` with an auth token
- a `.netrc`
- a key

A build that installs from a private registry takes it from the environment, `BUN_CONFIG_REGISTRY`, handed over as a build secret (`docker build --secret`) and never as a copied file. A build argument is visible in the image history, so it does not carry a token either.

An app root holds only `.configs/`, `src/`, `package.json`, `tsconfig.json` and `.env.example`. There is no `scripts/` folder and no `README.md` (the app's knowledge page is its documentation). Nothing in VULCAN expects either: `doctor` reads the scripts in `package.json` and never the files behind them.

::: v-pre

A frontend preset puts `{{apiUrl}}` in its dev server proxy:

:::

```ts
export default defineConfig({
  server: { port: {{devPort}}, proxy: { '/api': '{{apiUrl}}' } },
});
```

::: v-pre

A backend preset needs a `.env.example` with a line ending in `PORT=<number>` (for example `APP_ENV_SERVER_PORT={{devPort}}`).

:::

`add` reads that line to find the next free port and to find the backend a frontend proxies to.

## The dotfile names

npm never includes `.npmrc` in a package, and it reads `.gitignore` as a list of files to leave out (see [npm's package.json `files` rules](https://docs.npmjs.com/cli/configuring-npm/package-json#files)). A preset ships these four names with a leading `_`, and the copy writes each one with a leading `.`:

| In `files/` | Written as |
|---|---|
| `_gitignore` | `.gitignore` |
| `_npmrc` | `.npmrc` |
| `_env` | `.env` |
| `_env.example` | `.env.example` |

Only these four file names are renamed, in any folder of `files/`. Every other name keeps its spelling, so `__root.tsx`, `_app.tsx`, `_layout.tsx` and `_redirects` are copied as they are, and folder names are never renamed.

Any other dotfile (`.editorconfig`, for one) copies from a `file:` preset under its real name. Check npm's rules before relying on one in an npm package.

## presetVersion

`presetVersion` lets VULCAN refuse a preset it does not understand.
A preset with another number stops `init` with a message that names both versions:

```text
vulcan project init: @acme/api@1.0.0 has preset version 2; this VULCAN reads version 1 - upgrade @venizia/vulcan
```

Write the version your preset was made for, and raise it only when you use a newer format.

## Test a preset

Point `--preset` at the package folder with `file:`. The path resolves against the current directory. Until
0.5.0 is stable, write `@venizia/vulcan@next`: a bare name runs the 0.4 line.

```bash
bun x @venizia/vulcan@next project init --preset file:../acme-api --project demo --backend-dir services --app core-api
```

With `file:`, the preset package itself is written to the catalog as `file:<absolute path>`, so the generated app installs from your folder.

`--preset` takes `<name>` (an unscoped name is `@venizia/<name>`), `<name>@<range>`, `@scope/<name>` or `file:<path>`.

`init --preset` creates a new project folder and refuses one that exists and is not empty; see [vulcan project init](/references/commands/init).

Run it without `VULCAN_NO_INSTALL`: a good preset ends with the checks, `vulcan project doctor` and `okf check --strict` all green.

To test the format without an install, set `VULCAN_NO_INSTALL=1`. It works with a `file:` preset; a preset from npm needs an install.

With it, the install, `git init`, `sync` and the checks print as `skipped`, and the files are still written.
This is what VULCAN's own tests do.

A preset that does not fit the format stops with the key and the reason:

```text
vulcan project init: @acme/api@1.0.0: ./dist/presets/app/preset.json: side one of: backend, frontend; devPort Invalid input: expected number, received undefined
```

## See also

- [vulcan project init](/references/commands/init#create-a-monorepo-with-preset)
- [vulcan package add](/references/commands/add)
- [Configuration: `layout`](/references/configuration/)
