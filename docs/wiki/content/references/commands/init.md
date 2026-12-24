---
title: vulcan project init
description: Scaffold the VULCAN project layer in an existing repo, or create a new monorepo from a preset.
---

# vulcan project init

Run at the repository root in one of two modes:

- **Without `--preset`:** scaffolds the project layer in an existing repo (requires `package.json`, else exits `1`).
- **With `--preset`:** creates a new monorepo with its first app ([Create a monorepo with --preset](#create-a-monorepo-with-preset)).

```bash
bun node_modules/.bin/vulcan project init --key MYPROD
```

`init` never overwrites existing files and never writes `bunfig.toml`.

## Options (existing repo)

| Option | Default | Meaning |
| --- | --- | --- |
| `--key <KEY>` | Prompt, or derived from name | Flow key in `.configs/vulcan/project.mts` (2 to 8 uppercase letters or digits; flows are `VULZ-<key>-<n>`). |

Without `--preset`, preset flags are accepted and ignored. Bad `--key` exits `2`; unknown arguments exit `1` before writing anything.

## Generated files

Up to 16 files are created (`created`, `updated`, `kept`, `add`, or `skipped`):

| File | Purpose |
| --- | --- |
| `AGENTS.md` | Agent routing file. |
| `.agents/rules/README.md` | Project rules folder. |
| `.agents/knowledge/index.md` | OKF v0.2 knowledge bundle entry. |
| `.configs/linters/lint.toml` | `bun lint` settings (skipped in workspaces; copy per app from `base/templates/lint.toml`). |
| `.configs/formatters/fmt.toml` | `bun fmt` settings (requires `--config` flag). |
| `.configs/vulcan.config.mts`, `.configs/vulcan/*.mts` | Config entry, `index.mts`, and one module per group. |
| `.dockerignore` | Excludes build output, `.git`, agent files, and `.env*` except `.env.example`. |
| `Makefile` | Sets `DO_NOT_TRACK := 1` and includes `vulcan.mk` (prints an `add` hint if an existing `Makefile` lacks it). |

- **`.gitignore`:** appends `CLAUDE.md`, `CLAUDE.*.md`, `.claude/`, `.agents/plans`, `.agents/local/`, `.agents/tmp/`, `**/.env`, `**/.env.*`, `!**/.env.example`. Skips the three `.env` lines if `.gitignore` already has a non-comment `.env` rule.
- **Dependencies:** runs `bun add -d --exact @venizia/dev-configs` if missing (exits `1` on failure; `VULCAN_NO_INSTALL=1` skips it).
- **Scripts:** does not edit an existing `package.json`; prints `lint`, `lint:fix`, and `fmt` scripts using `--config` and `--no-script`.
- **`.mcp.json`:** written later by `vulcan project sync`, not `init`.
- **After init:** describe the project in `.agents/knowledge/index.md` and remove the `vulcan:scaffold` line (or `doctor` fails `scaffold`), then run `vulcan project sync && vulcan project doctor`.

> [!WARNING] Older @venizia/dev-configs
> Plain `lint:fix` requires `@venizia/dev-configs` `0.5.2` or later. With `0.5.1` or older, Bun's arrow-body fix drops `as X` and `satisfies X`. Upgrade `@venizia/dev-configs` first.

## Create a monorepo with --preset

```bash
bun x @venizia/vulcan project init --preset ignis
```

Bare preset names resolve to `@venizia/<name>` at `latest`. For a prerelease, pass `@next` on both `@venizia/vulcan` and the preset. In a terminal, `init` prompts for missing names, key, scope, and coding agents ([Interactive prompts](/references/prompts)).

| Flag | Default | Meaning |
| --- | --- | --- |
| `--preset <name\|file:path>` | required | Preset package (`file:` writes a local `catalog` entry). |
| `--project <name>` | required without TTY | Project name and folder created in cwd. |
| `--backend-dir <path>` | required for backend | Backend apps folder (1 to 4 segments). |
| `--frontend-dir <path>` | required for frontend | Frontend apps folder (1 to 4 segments). |
| `--app <name>` | required without TTY | First app name. |
| `--shared-dir <path>` | optional | Shared code folder (1 to 4 segments). |
| `--key <KEY>` | derived from name | Project flow key. |
| `--scope <@scope>` | none | Optional npm scope for the first app package. |

- Names use lowercase letters, digits, and `-`, starting with a letter or digit.
- `VULCAN_NO_INSTALL=1` skips install, `git init`, `sync`, and checks (refuses npm presets; use `file:`).
- Writes `workspaces`, `catalog`, `prepare` (runs `vulcan project sync` on install and never fails install), and `"dev": "bun run --filter '*' server:dev"` into root `package.json`. Pins `@venizia/vulcan` to the running version.
- Edit `.configs/vulcan/project.mts` outside `vulcan:apps:start` / `vulcan:apps:end`; `init` and `add` rewrite that block.
- Because `.dockerignore` excludes `.git`, pass `--build-arg APP_BUILD_COMMIT="$(git rev-parse HEAD)" --build-arg APP_BUILD_BRANCH="$(git rev-parse --abbrev-ref HEAD)"` when running `docker build` from root.
- Runs in order (stops at first failure): `bun install`, `git init -b develop` (continues if git is missing), `vulcan project sync`, preset `checks`, `vulcan project doctor`, `vulcan okf check --strict`.
- Refusals exit `1` before writing anything: non-empty target folder, missing required non-TTY flags, colliding dir flags, invalid project name, incompatible preset version, missing preset/manifest, or invalid `preset.json`.

## See also

- [Adopt VULCAN](/guides/get-started/adopt-vulcan)
- [`vulcan package add`](/references/commands/add)
- [Presets](/references/presets)
