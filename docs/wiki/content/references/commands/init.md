---
title: vulcan project init
description: Scaffold the VULCAN project layer in an existing project, or create a new monorepo with its first app from a framework preset.
---

# vulcan project init

`vulcan project init` sets up VULCAN in two modes:

- **Without `--preset`:** scaffolds the project layer inside an existing repository.
- **With `--preset`:** creates a new monorepo with its first app ([Create a monorepo with --preset](#create-a-monorepo-with-preset)).

Run it at the repository root. Without `--preset`, the directory must contain a `package.json`. Otherwise it exits `1` with `vulcan project init: no package.json in <dir> - run 'bun init' first, or use --preset to create a new project`.

```text
$ bun node_modules/.bin/vulcan project init --key MYPROD
  created  AGENTS.md
  created  .agents/rules/README.md
  created  .agents/knowledge/index.md
  created  .configs/formatters/fmt.toml
  created  .configs/linters/lint.toml
  created  .configs/vulcan.config.mts
  created  .configs/vulcan/index.mts
  created  .configs/vulcan/project.mts
  created  .configs/vulcan/agent.mts
  created  .configs/vulcan/guard.mts
  created  .configs/vulcan/board.mts
  created  .configs/vulcan/knowledge.mts
  created  .configs/vulcan/check.mts
  created  .configs/vulcan/common.mts
  created  .dockerignore
  created  Makefile
  updated  .gitignore: + CLAUDE.md CLAUDE.*.md .claude/ .agents/plans .agents/local/ .agents/tmp/ **/.env **/.env.* !**/.env.example
installing @venizia/dev-configs@next
left to do:
  1. describe the project in .agents/knowledge/index.md, then delete the vulcan:scaffold line
  2. add the scripts that hand the configs to Bun, so bun lint and bun fmt use them: "lint": "bun --config=.configs/linters/lint.toml lint --no-script", "lint:fix": "bun --config=.configs/linters/lint.toml lint --no-script --fix --rule=arrow-body-style:off", "fmt": "bun --config=.configs/formatters/fmt.toml fmt --no-script"
  3. bun node_modules/.bin/vulcan project sync && bun node_modules/.bin/vulcan project doctor
tell VULCAN how you like to work (language, how to address you, tone): run 'bun node_modules/.bin/vulcan profile'
```

It writes files only when they do not exist yet and never writes `bunfig.toml`. Any existing `bunfig.toml` is left untouched.

## Options

Without `--preset`, only `--key` is used. Other preset flags are accepted and ignored. Unknown arguments exit `1` before writing anything.

| Option | Default | What it does |
| --- | --- | --- |
| `--key <KEY>` | Prompt, or derived from name | Sets the flow key in `.configs/vulcan/project.mts` (`2` to `8` uppercase letters or digits). |

Flows are named `VULZ-<key>-<number>`.

## Generated files

Up to 16 files are created. Existing files are kept unchanged.

| File | Purpose |
| --- | --- |
| `AGENTS.md` | Agent routing file. |
| `.agents/rules/README.md` | Project rules folder. |
| `.agents/knowledge/index.md` | OKF v0.2 knowledge bundle entry. |
| `.configs/linters/lint.toml` | `bun lint` settings. Skipped in workspaces repos. |
| `.configs/formatters/fmt.toml` | `bun fmt` settings. |
| `.dockerignore` | Excludes build output, `.git`, agent files, and `.env*` except `.env.example`. |
| `.configs/vulcan.config.mts` | Joins the seven config groups. |
| `.configs/vulcan/*.mts` | `index.mts` plus one module per group. |
| `Makefile` | Exports `DO_NOT_TRACK := 1` and includes `vulcan.mk`. |

- `bun fmt` reads `fmt.toml` only when `--config` is passed.
- If an existing `Makefile` lacks `-include node_modules/@venizia/vulcan/base/make/vulcan.mk`, `init` prints an `add` hint instead of editing it.

## Report statuses

| Status | Meaning |
| --- | --- |
| `created` | File written from template. |
| `updated` | Missing lines appended to `.gitignore`. |
| `kept` | Existing file left unchanged. |
| `add` | Missing line in a file `init` does not edit. |
| `skipped` | Lint config skipped in workspaces, or install skipped with `VULCAN_NO_INSTALL=1`. |

## Special cases

- **Workspaces:** root `.configs/linters/lint.toml` is skipped, while `fmt.toml` stays at root. Keep `lint.toml` per app from `node_modules/@venizia/vulcan/base/templates/lint.toml`.
- **`prepare` script:** added only by `--preset`. It runs `vulcan project sync` on `bun install` and cannot fail the install.
- **`.mcp.json`:** not written by `init`. `sync` writes it when a chosen agent reads it ([sync](/references/commands/sync#the-root-mcp-json)).
- **`.gitignore`:** appends `CLAUDE.md`, `CLAUDE.*.md`, `.claude/`, `.agents/plans`, `.agents/local/`, `.agents/tmp/`, `**/.env`, `**/.env.*`, and `!**/.env.example`.
- **Existing `.env` rules:** if `.gitignore` already has a non-comment `.env` rule, the three `.env` lines are skipped so your negation rules stay intact.
- **Dependencies:** runs `bun add -d --exact @venizia/dev-configs` if missing. On failure, exits `1` and tells you to run it yourself. `VULCAN_NO_INSTALL=1` skips it.
- **Scripts:** `init` does not add scripts to an existing `package.json`. It lists `lint`, `lint:fix`, and `fmt` for you to add with `--config` and `--no-script`.
- **Arrow-body fix:** `lint:fix` includes `--rule=arrow-body-style:off` because Bun 1.5.0's auto-fix drops `as X` and `satisfies X` on arrow bodies. `lint` still reports the rule.
- **Older presets:** presets of `@venizia/ignis` up to `0.5.1-10` still carry plain `--fix`. Add `--rule=arrow-body-style:off` by hand there.

## After init

1. Describe the project in `.agents/knowledge/index.md` and delete the `vulcan:scaffold` line. Otherwise `vulcan project doctor` fails the `scaffold` check.
2. Review any `.gitignore` note or `add` hints.
3. Run `bun node_modules/.bin/vulcan project sync && bun node_modules/.bin/vulcan project doctor`.
4. Optionally run `bun node_modules/.bin/vulcan profile` to set reply language, address, and tone.

## Create a monorepo with --preset

```bash
bun x @venizia/vulcan@next project init --preset ignis@next
```

A bare preset name resolves to `@venizia/<name>` and defaults to `latest`. Pass `@next` while `0.5.1` is in prerelease.

In a menu terminal, `init` asks for names, key, optional scope, and coding agents. See [Interactive prompts](/references/prompts) and [Choosing your agents](/references/commands/sync#choosing-your-agents).

### Flags

Without a terminal, pass all required names as flags. Names use lowercase letters, digits, and `-`, starting with a letter or digit.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--preset <name\|file:path>` | required | Preset package (`file:` writes a local `catalog` entry). |
| `--project <name>` | required without TTY | Project name and folder created in cwd. |
| `--backend-dir <path>` | required for backend | Backend apps folder, 1 to 4 path segments. |
| `--frontend-dir <path>` | required for frontend | Frontend apps folder, 1 to 4 path segments. |
| `--app <name>` | required without TTY | First app name. |
| `--shared-dir <path>` | optional | Shared code folder, 1 to 4 path segments. |
| `--key <KEY>` | derived from name | Project flow key. |
| `--scope <@scope>` | none | Optional npm scope for the first app package. |

With `VULCAN_NO_INSTALL=1`, install, `git init`, `sync`, and checks are skipped. npm presets are refused under it; use `file:` for format checks.

### What it creates

```text
my-product/
  .agents/
    knowledge/
    rules/
  .configs/
    formatters/fmt.toml
    vulcan/
    vulcan.config.mts
  <backend-dir>/<app>/
  <shared-dir>/
  AGENTS.md
  Makefile
  README.md
  package.json
  .gitignore
  .dockerignore
```

- The root `package.json` sets `workspaces`, `catalog`, `prepare`, and `"dev": "bun run --filter '*' server:dev"`.
- `@venizia/vulcan` is pinned to the running version.
- Edit `.configs/vulcan/project.mts` outside the `vulcan:apps:start` and `vulcan:apps:end` markers. `init` and `add` rewrite that block.
- Because `.dockerignore` excludes `.git`, pass build args when running `docker build` from root:
  `docker build -f <app>/.configs/builders/Dockerfile --build-arg APP_BUILD_COMMIT="$(git rev-parse HEAD)" --build-arg APP_BUILD_BRANCH="$(git rev-parse --abbrev-ref HEAD)" .`

### What it runs

Steps run in order and stop at the first failure:

1. `bun install`
2. `git init -b develop` (prints the command and continues if git is missing)
3. `vulcan project sync`
4. Each script in the preset's `checks`
5. `vulcan project doctor`
6. `vulcan okf check --strict`

When all steps pass, it prints:

```text
Done. Next:
  cd my-product && make dev
  open http://localhost:3000/api/hello
  open http://localhost:3000/api/doc/explorer
tell VULCAN how you like to work (language, how to address you, tone): run 'bun node_modules/.bin/vulcan profile'
```

The `open` lines come from the preset's `urls`. Add more apps with [`vulcan package add`](/references/commands/add).

### Refusals

All refusals exit `1` before writing anything.

| Message | Cause and fix |
| --- | --- |
| `vulcan project init: <project> exists and is not empty - init --preset only creates a new project` | Pick a new project name. |
| `vulcan project init: missing --backend-dir (...)` or `missing --app (...)` | Pass the missing flag in non-TTY mode. |
| `vulcan project init: --backend-dir and --shared-dir both name '<dir>' - each kind of code needs its own folder` | Give each kind its own folder. |
| `vulcan project init: --project '<name>' is not a name: lowercase letters, digits and '-'` | Use lowercase letters, digits, and `-`. |
| `vulcan project init: <pkg> has preset version 2; this VULCAN reads version 1 - upgrade @venizia/vulcan` | Upgrade VULCAN. |
| `vulcan project init: <pkg> ships no VULCAN preset ...` | The package is not a preset. |
| `vulcan project init: <pkg>: ./dist/presets/app/preset.json: ...` | Invalid `preset.json`. The preset author must fix it. |
| `vulcan project init: no package at <path> - was it installed?` | The `file:` path has no `package.json`. |

## See also

- [Adopt VULCAN](/guides/get-started/adopt-vulcan)
- [vulcan package add](/references/commands/add)
- [Presets](/references/presets)
- [vulcan project sync](/references/commands/sync)
