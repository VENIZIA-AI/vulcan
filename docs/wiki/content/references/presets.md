---
title: Presets
description: Format of a VULCAN preset (package.json field, preset.json keys, library/shared kinds, tokens, Dockerfiles, and dotfile names).
---

# Presets

A preset is data only. VULCAN never executes code from it. Declare `vulcan.presets.app` in `package.json` pointing to `preset.json`, plus optional `lib` and `shared` paths:

```json
{
  "name": "@acme/api",
  "version": "1.0.0",
  "files": ["dist/presets"],
  "vulcan": { "presets": { "app": "./dist/presets/app/preset.json" } }
}
```

## preset.json keys

| Key | Required | Meaning |
|---|---|---|
| `presetVersion` | yes | Format version (`1`) |
| `side` | yes | `backend` or `frontend` |
| `summary` | yes | One sentence for knowledge index and concept description |
| `devPort` | yes | Positive integer; `add` picks the next free port |
| `files` | yes | Folder to copy, relative to `preset.json` (must stay inside package; no `..`) |
| `dependencies` / `devDependencies` | no | Ranges added to root `catalog`; app gets `catalog:` |
| `peers` | no | Checked against packages already in root `catalog`; plain versions only. |
| `scripts` | no | Use the standard seven: `server:dev`, `compile`, `typecheck`, `lint`, `lint:fix`, `test`, `clean` (`V-B02-001`) |
| `checks` | no | Script names run after install (each must exist in `scripts`) |
| `urls` | no | Paths starting with `/` printed after `init`/`add` and saved in `vulcan.urls` |
| `imports` | no | Node subpath imports written verbatim; every key must start with `#` (tokens not replaced) |
| `atlas` | no | `{ name, repo, ref }[]` added to `knowledge.atlas.sources` |

A catalog pin equal to the preset's own `dependencies` or `devDependencies` entry passes the `peers` check.

The generated app `package.json` sets `name`, `version: "0.0.0"`, adds the preset package as a dependency, overwrites any `package.json` in `files/`, and writes `imports` after `private`.

```json
{
  "presetVersion": 1,
  "side": "backend",
  "summary": "A small HTTP API on Bun with one route.",
  "devPort": 3000,
  "dependencies": { "hono": "^5.0.2" },
  "devDependencies": { "@types/bun": "^1.5.0", "@venizia/dev-configs": "^0.5.1", "typescript": "^6.0.3" },
  "scripts": {
    "server:dev": "NODE_ENV=development bun run src/index.ts",
    "compile": "bun .configs/builders/compile.ts",
    "typecheck": "bun check",
    "lint": "bun --config=.configs/linters/lint.toml lint --no-script --max-warnings=0",
    "lint:fix": "bun --config=.configs/linters/lint.toml lint --no-script --fix --rule=arrow-body-style:off",
    "test": "bun test",
    "clean": "devz clean"
  },
  "checks": ["typecheck", "test"],
  "urls": ["/api/hello"],
  "imports": { "#src/*": "./src/*.js" },
  "files": "./files",
  "atlas": [{ "name": "acme", "repo": "acme/acme", "ref": "main" }]
}
```

Notes on `typecheck` and linting:

- Use `bun check` as `typecheck` on Bun 1.5.0 or newer.
- Above 50 identical errors, pass `--all` to print every one.
- Pass `--no-script` if the package also has a script named `check`.
- Keep `tsc` where a build emits JavaScript or declaration files.
- Generated apps must pass `vulcan project doctor`, so ship `.configs/linters/lint.toml` pointing to `@venizia/dev-configs` and list `@venizia/dev-configs` in `devDependencies`.

## A library kind

Add `presets.lib` beside `presets.app` (`app` stays required; lib-only packages are refused). It uses the same `presetVersion`, `summary`, `dependencies`, `devDependencies`, `peerDependencies` (added to `catalog`), `scripts`, `checks`, `imports`, `files`, and `atlas`, plus:

- `exports`: written verbatim.
- `packageFields`: only `type`, `sideEffects`, `browser`, `engines` (other keys are refused).
- App-only keys `side`, `devPort`, `urls`, `peers` are rejected.

::: v-pre

Library files replace `{{project}}`, `{{lib}}` (folder name), and `{{package}}` (npm name).

:::

Placement uses `--dir`, else the sole `shared` folder of `layout`, else the folder existing libs share. Scope uses `--scope`, else neighbours' scope, else project scope, else none. See [`vulcan package add`](/references/commands/add#add-a-library).

## A shared kind

Add `presets.shared` beside `presets.app` (and optional `lib`; `app` stays required). It uses the exact same schema and placement rules as `lib`, except:

- The preset package itself is **not** added as a dependency.
- Config records `presetType: "shared"`.

::: v-pre

Shared files replace `{{project}}`, `{{shared}}`, and `{{package}}`. `{{lib}}` is not replaced in shared packages, and `{{shared}}` is not replaced in libraries.

:::

See [`vulcan package add`](/references/commands/add#add-a-shared-package).

## Tokens in files

Binary files (NUL byte or invalid UTF-8) are copied verbatim; executable bits are kept; symlinks are skipped.

::: v-pre

- `{{project}}`: project name
- `{{app}}`: app name
- `{{appPath}}`: app path from repo root without leading/trailing slashes (e.g. `apps/web`)
- `{{devPort}}`: chosen port
- `{{apiUrl}}`: backend proxy URL (`http://localhost:<port>`), empty for backends, `--no-api`, or `init`
- Unknown tokens stay as written.

:::

## A Dockerfile in a preset

::: v-pre

Ship `.configs/builders/Dockerfile` built from the monorepo root using `{{appPath}}`:

```dockerfile
COPY {{appPath}}/package.json ./{{appPath}}/package.json
```

:::

The root `.dockerignore` written by `vulcan project init` excludes `.git`, `**/.env`, and `**/.env.*` (keeping `!**/.env.example`). Pass commit/branch via `--build-arg APP_BUILD_COMMIT=...` and `--build-arg APP_BUILD_BRANCH=...`. **Never** copy `.npmrc`, `.netrc`, or keys into an image, and never put tokens in `--build-arg`: pass `BUN_CONFIG_REGISTRY` via `docker build --secret`.

App roots hold only `.configs/`, `src/`, `package.json`, `tsconfig.json`, and `.env.example` (no `scripts/` or `README.md`).

::: v-pre

Frontend presets use `{{apiUrl}}` in their dev proxy (`proxy: { '/api': '{{apiUrl}}' }`). Backend presets need a `.env.example` line ending in `PORT=<number>` (for example `APP_ENV_SERVER_PORT={{devPort}}`) so `add` can allocate ports and wire proxies.

:::

## The dotfile names

Because npm strips `.gitignore` and omits `.npmrc`, ship these four names with a leading `_`; VULCAN renames them on copy (in any subfolder, nothing else is renamed):

| In `files/` | Written as |
|---|---|
| `_gitignore` | `.gitignore` |
| `_npmrc` | `.npmrc` |
| `_env` | `.env` |
| `_env.example` | `.env.example` |

## presetVersion

A mismatched `presetVersion` stops `init` naming both versions (`has preset version 2; this VULCAN reads version 1 - upgrade @venizia/vulcan`).

## Test a preset

```bash
bun x @venizia/vulcan@next project init --preset file:../acme-api --project demo --backend-dir services --app core-api
```

`--preset` accepts `<name>` (unscoped resolves to `@venizia/<name>`), `<name>@<range>`, `@scope/<name>`, or `file:<path>` (written to catalog as `file:<absolute path>`). Run without `VULCAN_NO_INSTALL` for full install, checks, `doctor`, and `okf check --strict`. Set `VULCAN_NO_INSTALL=1` (with `file:` presets only) to skip install/git/sync/checks and inspect generated files.

## See also

- [vulcan project init](/references/commands/init#create-a-monorepo-with-preset)
- [vulcan package add](/references/commands/add)
- [Configuration: `layout`](/references/configuration/project#project-layout)
