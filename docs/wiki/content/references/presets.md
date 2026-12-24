---
title: Presets
description: Format of a VULCAN preset package, including app, library, and shared kinds, tokens, Dockerfiles, and dotfile names.
---

# Presets

A preset is data only; VULCAN never executes code from it. Declare `vulcan.presets.app` in `package.json`, plus optional `lib` and `shared` paths:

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
| `summary` | yes | One-sentence description for knowledge index |
| `devPort` | yes | Positive integer; `add` picks next free port |
| `files` | yes | Folder relative to `preset.json` (inside package; symlinks resolved) |
| `dependencies` / `devDependencies` | no | Added to root `catalog`; app gets `catalog:` |
| `peers` | no | Checked against root `catalog` (pin matching own dependency passes) |
| `scripts` | no | Standard seven (`V-B02-001`): `server:dev`, `compile`, `typecheck`, `lint`, `lint:fix`, `test`, `clean` |
| `checks` | no | Script names run after install (must exist in `scripts`) |
| `urls` | no | `/`-prefixed paths printed after `init`/`add` and saved in `vulcan.urls` |
| `imports` | no | Node subpath imports (`#`-prefixed keys), copied verbatim (tokens not replaced) |
| `atlas` | no | `{ name, repo, ref }[]` added to `knowledge.atlas.sources` |

Generated `package.json` sets `name`, `version: "0.0.0"`, adds the preset package as a dependency, overwrites any `package.json` in `files/`, and places `imports` after `private`.

```json
{
  "presetVersion": 1,
  "side": "backend",
  "summary": "Small HTTP API on Bun.",
  "devPort": 3000,
  "dependencies": { "hono": "^5.0.2" },
  "devDependencies": { "@venizia/dev-configs": "^0.5.2-0" },
  "scripts": {
    "server:dev": "NODE_ENV=development bun run src/index.ts",
    "typecheck": "bun check",
    "lint": "bun --config=.configs/linters/lint.toml lint --no-script --max-warnings=0",
    "test": "bun test"
  },
  "checks": ["typecheck", "test"],
  "files": "./files"
}
```

- Use `bun check` for `typecheck` on Bun 1.5.0+ (`--all` past 50 identical errors, `--no-script` if a `check` script exists); keep `tsc` when emitting JS or `.d.ts`.
- Ship `.configs/linters/lint.toml` referencing `@venizia/dev-configs` (in `devDependencies`) so generated apps pass `vulcan project doctor`.

## A library kind

Add `presets.lib` beside `presets.app` (`app` remains required; lib-only packages are refused). It uses the same keys as `app` except:

- Rejects app-only keys (`side`, `devPort`, `urls`, `peers`).
- Adds `peerDependencies` (added to `catalog`), `exports` (written verbatim), and `packageFields` (`type`, `sideEffects`, `browser`, `engines` only; generated or unknown keys are rejected).

::: v-pre

Library files replace `{{project}}`, `{{lib}}` (folder name), and `{{package}}` (npm name).

:::

Placement uses `--dir`, else the sole `shared` folder in `layout`, else the folder existing libs share. Scope uses `--scope`, else neighbors' scope, else project scope, else none. See [`vulcan package add`](/references/commands/add#add-a-library).

## A shared kind

Add `presets.shared` beside `presets.app` (and optional `lib`; `app` remains required). It shares the `lib` schema and placement rules, except the preset package is **not** added as a dependency and config records `presetType: "shared"`.

::: v-pre

Shared files replace `{{project}}`, `{{shared}}`, and `{{package}}`. `{{lib}}` is untouched in shared packages, and `{{shared}}` is untouched in libraries.

:::

See [`vulcan package add`](/references/commands/add#add-a-shared-package).

## Tokens in files

Binary files (NUL byte or invalid UTF-8) are copied verbatim; executable bits are kept; symlinks are skipped. Unknown tokens stay as written.

::: v-pre

- `{{project}}`: project name
- `{{app}}`: app name
- `{{appPath}}`: app path from repo root without leading or trailing slashes (for example `apps/web`)
- `{{devPort}}`: chosen port
- `{{apiUrl}}`: backend proxy URL (`http://localhost:<port>`), empty for backends, `--no-api`, or `init`

:::

## A Dockerfile in a preset

::: v-pre

Ship `.configs/builders/Dockerfile` built from the monorepo root using `{{appPath}}`:

```dockerfile
COPY {{appPath}}/package.json ./{{appPath}}/package.json
```

:::

The root `.dockerignore` excludes `.git`, `**/.env`, and `**/.env.*` (keeping `!**/.env.example`). Pass commit and branch via `--build-arg APP_BUILD_COMMIT=...` and `--build-arg APP_BUILD_BRANCH=...`. **Never** copy `.npmrc`, `.netrc`, or keys into an image, and never pass tokens in `--build-arg`; pass `BUN_CONFIG_REGISTRY` via `docker build --secret`.

App roots hold only `.configs/`, `src/`, `package.json`, `tsconfig.json`, and `.env.example` (no `scripts/` or `README.md`).

::: v-pre

Frontend presets use `{{apiUrl}}` in their dev proxy (`proxy: { '/api': '{{apiUrl}}' }`). Backend presets need a `.env.example` line ending in `PORT=<number>` (for example `APP_ENV_SERVER_PORT={{devPort}}`) so `add` can allocate ports and wire proxies.

:::

## The dotfile names

Because npm strips `.gitignore` and omits `.npmrc`, ship these four names with a leading `_`; VULCAN renames them on copy in any subfolder (nothing else is renamed):

| In `files/` | Written as |
|---|---|
| `_gitignore` | `.gitignore` |
| `_npmrc` | `.npmrc` |
| `_env` | `.env` |
| `_env.example` | `.env.example` |

## presetVersion

A mismatched `presetVersion` stops `init` and prints both versions (`has preset version 2; this VULCAN reads version 1 - upgrade @venizia/vulcan`).

## Test a preset

```bash
bun x @venizia/vulcan project init --preset file:../acme-api --project demo --backend-dir services --app core-api
```

`--preset` accepts `<name>` (unscoped resolves to `@venizia/<name>`), `<name>@<range>`, `@scope/<name>`, or `file:<path>` (recorded as `file:<absolute path>` in `catalog`). Run without `VULCAN_NO_INSTALL` for full install, checks, `doctor`, and `okf check --strict`. Set `VULCAN_NO_INSTALL=1` (with `file:` presets only) to skip install, git, sync, and checks and inspect generated files.

## See also

- [vulcan project init](/references/commands/init#create-a-monorepo-with-preset)
- [vulcan package add](/references/commands/add)
- [Configuration: `layout`](/references/configuration/project#project-layout)
