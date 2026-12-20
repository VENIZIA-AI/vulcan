---
title: vulcan project init
description: Scaffold the VULCAN project layer in an existing project, or create a new monorepo with its first app from a framework preset.
---

# vulcan project init

`vulcan project init` sets VULCAN up in a project. It has two modes:

- **Without `--preset`**, it scaffolds the project layer of an existing project (from here to [After init](#after-init)).
- **With `--preset`**, it creates a new monorepo with its first app ([Create a monorepo with --preset](#create-a-monorepo-with-preset)).

The scaffold writes configuration files, agent routing, rules, a knowledge bundle and a Makefile.
It appends the agent entries to `.gitignore`, and it installs the missing packages with `bun add -d --exact`, among them `@venizia/dev-configs` (`@next` from a prerelease CLI, the stable release otherwise).

The scaffold itself writes a file only when it does not exist yet, and `.gitignore` is the one file it appends to, keeping every line already there.
One step does edit an existing file: when a package is missing, `bun add -d --exact` adds it to the `devDependencies` in `package.json`.

To scaffold a project, run `vulcan project init` at the repository root:

```text
$ bun node_modules/.bin/vulcan project init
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
  created  bunfig.toml
  created  Makefile
  updated  .gitignore: + CLAUDE.md CLAUDE.*.md .claude/ .agents/plans .agents/local/ .agents/tmp/ **/.env **/.env.* !**/.env.example
left to do:
  1. describe the project in .agents/knowledge/index.md, then delete the vulcan:scaffold line
  2. bun node_modules/.bin/vulcan project sync && bun node_modules/.bin/vulcan project doctor
```

The sample above is not the whole output. With no config yet and no `--key`, `init` first asks for the project key in a terminal, or, without a terminal, prints a note that the key was made from the project name, like the `project key FRESH, made from the name: ...` line in [Flags](#flags). When you have no profile yet, a profile line follows the list, or, in a terminal that can draw menus, a yes/no question; the second sample below ends with that line.

The config comes split: `.configs/vulcan.config.mts` holds no settings of its own; it only joins the seven groups and imports them from the modules of `.configs/vulcan/` (see [one file, or split into modules](/references/configuration/#one-file-or-split-into-modules)). With a config already there, none of them is written.

Run `vulcan project init` in a directory that holds a `package.json` (`bun init` writes one).
`init` keeps an existing `bunfig.toml` as it is.
Without a `package.json`, `vulcan project init` writes nothing and exits with code 1, because `bun add` would otherwise install into the nearest parent project:

```text
$ bun node_modules/.bin/vulcan project init
vulcan project init: no package.json in ~/work/demo - run 'bun init' first, or use --preset to create a new project
```

## Options

Without `--preset`, `vulcan project init` uses one option, `--key`. The other `init` flags (`--project`, `--app`, `--backend-dir`, `--frontend-dir`, `--shared-dir`, `--api`, `--no-api`, `--scope`) are accepted and ignored. Any argument that no `init` mode takes is refused with `vulcan project init: unknown argument '<argument>' - run 'bun node_modules/.bin/vulcan help'`; nothing is written, and the exit code is 1.

| Option        | What it does                                               |
| ------------- | ---------------------------------------------------------- |
| `--key <KEY>` | The project's flow key: 2 to 8 uppercase letters or digits |

The key is written to `.configs/vulcan/project.mts` as `export const project = { key: 'KEY' }`. A flow is named `VULZ-<key>-<number>`, such as `VULZ-ACME-15`. Without `--key`, a terminal asks (the key made from the project name is the default). With no terminal the key is made from the project name (its letters and digits in capitals, the first 8), `init` says which, and a name that makes fewer than 2 is an error that asks for `--key`. Without `--preset`, a key error (an invalid `--key`, or a name that makes no key) exits with code 2. An existing config is kept, and the key is not asked.

The config file is `.configs/vulcan.config.mts`, a TypeScript module that uses `satisfies VulcanConfigType`.

## Generated files

`vulcan project init` writes up to 17 files, and appends to `.gitignore`:
three agent layer files (`AGENTS.md`, `.agents/rules/README.md`, `.agents/knowledge/index.md`), `.configs/formatters/fmt.toml`, `.configs/linters/lint.toml` (not in a workspaces project), `.configs/vulcan.config.mts` with its eight modules, `.dockerignore`, `bunfig.toml` and the `Makefile`.

The project name in the generated files comes from `package.json` `name`, or from the directory name when there is none.

::: v-pre

It fills the `{{name}}` token in `AGENTS.md`, `rules/README.md`, the knowledge index and the `Makefile`.

:::

| File                               | Purpose                                                                                | What you edit                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `AGENTS.md`                        | Routing file that points coding agents to base rules, project rules and facts          | Usually nothing; it holds routing only                              |
| `.agents/rules/README.md`          | The folder of the project's own rules, one file per rule                               | Add rule files under `.agents/rules/<group>/<topic>/` with bare IDs |
| `.agents/knowledge/index.md`       | Entry point of the project knowledge bundle in okf v0.2 format                         | Describe the project                                                |
| `.configs/linters/lint.toml`       | Lint settings that `bun lint` reads; `config` names a preset of `@venizia/dev-configs` | Add `[lint.rules]` and `[[lint.overrides]]` when the project needs them |
| `.configs/formatters/fmt.toml`     | Format settings that `bun fmt` reads (`printWidth`, quotes, `flavor = "oxfmt"`)         | Nothing, unless the project formats differently                     |
| `.dockerignore`                    | Keeps dependencies, build output, `.git` and agent files out of a Docker build context | Edit it freely; `init` never overwrites it                          |
| `.configs/vulcan.config.mts`       | Main VULCAN configuration file                                                         | Nothing in this file; see the group modules in the next row         |
| `.configs/vulcan/*.mts`            | `index.mts`, which the main file imports, and the seven modules it re-exports          | See [After init](#after-init)                                       |
| `bunfig.toml`                      | Bun's telemetry off; the format settings are in `.configs/formatters/fmt.toml`         | Edit it freely; `init` never overwrites it, `sync` never touches it |
| `Makefile`                         | Root Makefile that includes shared VULCAN make targets from `vulcan.mk`                | Add project make targets                                            |

VULCAN's settings live in seven group modules under `.configs/vulcan/`: `project`, `agent`, `guard`, `board`, `knowledge`, `check` and `common`. Edit agents and rules in `agent.mts`, and packages in `project.mts`.

More on the rows:

- `.dockerignore` is the same list `init --preset` writes.
- `bunfig.toml` holds `telemetry = false` and nothing else: the format settings are in `.configs/formatters/fmt.toml`, so nothing is configured in two places. `fmt.toml` has `[fmt]` with `printWidth = 100`, `singleQuote = true`, `arrowParens = "always"`, the shared style, and `flavor = "oxfmt"`, which keeps oxfmt's output when oxfmt is not a dependency. `bun fmt` reads it only through `--config`, so a bare `bun fmt` in a folder without the `fmt` script formats with Bun's defaults: `init` lists the scripts to add, and doctor warns while they are missing. `bunfig.toml` sets no release-age gate: a gate of a few days fails a fresh install whose version floors are the latest releases.

## Report statuses

For each file and hint, `vulcan project init` prints one line with an eight-column status field:

| Status    | Meaning                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| `created` | `vulcan project init` wrote the file from a shipped template                                                  |
| `updated` | `vulcan project init` appended missing lines to `.gitignore`; the lines already there are kept                |
| `kept`    | The file exists on disk and `vulcan project init` left it unchanged; an existing config is reported as `kept` |
| `add`     | A required line is missing from a file that `vulcan project init` does not edit, printed as a hint            |
| `skipped` | A step `vulcan project init` did not do (see below)                                                           |

The `skipped` status is printed for the lint config (`.configs/linters/lint.toml`) when `package.json` declares `workspaces`, and for the install when `VULCAN_NO_INSTALL=1` is set.

When you run `vulcan project init` again on an initialized project, existing files receive the `kept` status:

```text
$ bun node_modules/.bin/vulcan project init
  kept     AGENTS.md
  kept     .agents/rules/README.md
  kept     .agents/knowledge/index.md
  kept     .configs/formatters/fmt.toml
  kept     .configs/linters/lint.toml
  kept     .configs/vulcan.config.mts
  kept     .dockerignore
  kept     bunfig.toml
left to do:
  1. describe the project in .agents/knowledge/index.md, then delete the vulcan:scaffold line
  2. .gitignore has .env rules of its own and was left as it is: check that they ignore **/.env **/.env.* !**/.env.example the way you want
  3. bun node_modules/.bin/vulcan project sync && bun node_modules/.bin/vulcan project doctor
tell VULCAN how you like to work (language, how to address you, tone): run 'bun node_modules/.bin/vulcan profile'
```

In this second run, `Makefile` produces no line because the include line already exists, and no install runs because the dependencies are declared. Apart from your profile, if you accept that question in a menu terminal, this run writes nothing. Item 2 is the note about the `.env` rules in `.gitignore`: it appears when `.gitignore` already holds a `.env` rule, and on a rerun the three lines `init` itself appended on the first run also match that test, so the note shows then too. The last line appears until you have a profile.

## Special cases and hints

This section covers workspaces projects, the `prepare` script, the MCP file and the hints `init` prints for manual changes.

### Workspaces projects

If `package.json` declares `workspaces`, `vulcan project init` omits the lint config at the root (the format config stays at the root). The command prints status `skipped` with the reason:

```text
  skipped  .configs/linters: a workspaces project keeps its lint.toml per app (apps/<name>/.configs/linters/); the template is node_modules/@venizia/vulcan/base/templates/lint.toml
```

### The prepare script

A project made with `--preset` gets a `prepare` script in its root `package.json`, so `bun install` runs `vulcan project sync` in every fresh clone. The script reads no terminal and cannot fail the install. `vulcan project init` in an existing directory does not add that `prepare` script. `vulcan project doctor` notes a missing `prepare` script and prints the line to add.

### The MCP file

`vulcan project init` does not write `.mcp.json`. The file is an agent file like the others: `vulcan project sync` writes it, on each machine, only when you chose an agent that reads it (Claude Code, omp or Copilot CLI), with the atlas entry, and lists it in your clone's `.git/info/exclude`. A project that already tracks a `.mcp.json` keeps it untouched ([sync](/references/commands/sync#the-root-mcp-json)).

### Configuration hints

`vulcan project init` prints a hint for a missing entry in a file it does not edit:

- For `Makefile`: prints `add Makefile: -include node_modules/@venizia/vulcan/base/make/vulcan.mk` when the include line is missing.

Every `add` line is also listed in `left to do:` as `add <hint>`, and stays until you make the edit yourself, because init only hints.

## Gitignore

`vulcan project init` appends to `.gitignore` every line below that the file does not already have, and creates the file when there is none.
The lines, in order:

```text
CLAUDE.md
CLAUDE.*.md
.claude/
.agents/plans
.agents/local/
.agents/tmp/
**/.env
**/.env.*
!**/.env.example
```

The three `.env` lines are the list the generated `.dockerignore` carries too, so a `.env.local` or a `.env.production` is neither committed nor copied into an image, and `.env.example` stays.

**A `.gitignore` that already has a `.env` rule is left alone on those three lines.** Git applies the last matching line, so lines appended after yours would override a negation such as `!.env.development`. In that case `init` adds the other lines, does not add the three `.env` lines, and says in `left to do:` to check that your rules ignore what you want. A comment that only mentions `.env` is not a rule.

Existing lines are kept in order, and the new lines follow them.

## Dependencies

`vulcan project init` runs `bun add -d --exact` for every package below that `dependencies` and `devDependencies` do not declare:

| Project                              | Packages installed                                            |
| ------------------------------------ | ------------------------------------------------------------- |
| Single package                       | `@venizia/dev-configs`                                        |
| `package.json` declares `workspaces` | `@venizia/dev-configs`                                        |

Bun lints and formats by itself, so no lint tool is installed. `init` never edits `package.json`: it lists the three scripts to add (`lint`, `lint:fix` and `fmt`, each passing its config to Bun with `--config` and `--no-script`) in what is left to do. `lint:fix` also passes `--rule=arrow-body-style:off`. With an `oxlint.config.ts`, Bun 1.5.0's auto-fix of that rule drops `as X` and `satisfies X` on an arrow body; `lint` still reports it. A project made with a preset (`vulcan project init --preset`, `vulcan package add`) gets that preset's script instead; `@venizia/ignis` presets up to `0.5.1-10` still carry plain `--fix`, so add the flag by hand there. A new workspaces root gets the `fmt` script itself.
When packages need installing, `installing <packages>` appears between the file lines and `left to do:`, followed by the output of `bun add -d --exact`.
If `bun add` fails, `vulcan project init` prints `vulcan project init: 'bun add ...' failed - run it yourself`, still prints `left to do:`, and exits with code 1.

Set `VULCAN_NO_INSTALL=1` to print the command as `skipped  bun add -d ... (VULCAN_NO_INSTALL)` instead of running it.

## After init

`vulcan project init` ends with `left to do:`, a numbered list.
Item 1 is always the knowledge index. The note about the `.env` rules in `.gitignore`, when it appears, comes next, then the `add` hints, and the `sync` and `doctor` command is last.

To configure your project, edit the modules in `.configs/vulcan/`. You do not need to edit the main file, `.configs/vulcan.config.mts`, because it only joins them:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';
import { agent, board, check, common, guard, knowledge, project } from './vulcan/index.mts';

export default {
  project,
  agent,
  guard,
  board,
  knowledge,
  check,
  common,
} satisfies VulcanConfigType;
```

The starter modules are small. `project.mts` holds the key you gave, and `agent.mts` the agents and the one rule setting every project starts with; the other five are empty objects to fill in:

```ts
// .configs/vulcan/project.mts
import type { VulcanConfig } from '@venizia/vulcan';

export const project = {
  key: 'ACME',
} satisfies VulcanConfig.ProjectType;

// .configs/vulcan/agent.mts
import type { VulcanConfig } from '@venizia/vulcan';

export const agent = {
  list: ['claude'],
  rules: { 'V-W02-001': 'on-user-word' },
} satisfies VulcanConfig.AgentType;
```

To complete your knowledge setup, edit `.agents/knowledge/index.md`.
The generated file contains a scaffold marker:

```md
<!-- vulcan:scaffold - describe the project here, then delete this line -->
```

`vulcan project doctor` runs the `scaffold` check ([the doctor reference](/references/commands/doctor/project-checks#scaffold)).
If `.agents/knowledge/index.md` still contains `vulcan:scaffold`, `vulcan project doctor` fails with exit code 1.
To pass the check, describe the project in `.agents/knowledge/index.md` and delete the marker line.

## Create a monorepo with --preset

`vulcan project init --preset <name>` creates a new project folder: a monorepo with its first app inside.
A preset is a framework's app template, shipped in the framework's npm package ([Presets](/references/presets)).
Run it where the project folder should go. The project does not exist yet, so call the package by its full name:

```bash
bun x @venizia/vulcan@next project init --preset ignis@next
```

A name without a scope means the package `@venizia/<name>`, so `ignis` is `@venizia/ignis`.
Any npm name works, `name@version` pins a version, and the default is the `latest` tag.

> In a terminal that can draw menus, the questions are menus, except the project key, which you type; see [Interactive prompts](/references/prompts). The samples below show what a plain terminal (`TERM=dumb`) asks.

In a terminal, `init` asks for every name. With a published preset the side of the app is not known until the package is read, so `init` asks the project name and the key first, fetches the package, then asks the rest with the side named:

This sample combines output from several older releases (its install line shows 0.4.8). It shows the order of the questions and steps. Current versions also create the modules in `.configs/vulcan/`, and other lines differ.

```text
$ bun x @venizia/vulcan project init --preset ignis
? Project name (the monorepo folder) > my-product
? Project key for flow ids, as VULZ-<key>-<number> (uppercase letters and digits, 2 to 8 of them) (MYPRODUC) > ACME
Fetching preset @venizia/ignis@latest ...
? Backend folder (holds every backend app) > services
? Name of this backend app > core-api
? Shared code folder (empty to skip) > libs
  created  package.json
  created  .gitignore
  created  README.md
  created  .dockerignore
  created  bunfig.toml
  created  libs/.gitkeep
  created  services/core-api/tsconfig.json
  created  services/core-api/.env.example
  created  services/core-api/src/application.ts
  created  services/core-api/src/index.ts
  created  services/core-api/src/smoke.test.ts
  created  services/core-api/src/controllers/hello.controller.ts
  created  services/core-api/.configs/linters/lint.toml
  created  services/core-api/.configs/formatters/.ignore
  created  services/core-api/.configs/builders/Dockerfile
  created  services/core-api/.configs/builders/compile.ts
  created  services/core-api/package.json
  created  AGENTS.md
  created  .agents/rules/README.md
  created  Makefile
  created  .configs/vulcan.config.mts
  created  .agents/knowledge/index.md
  created  .agents/knowledge/packages/core-api.md
bun install v1.4.3 (c6da4a4d3)
+ @venizia/vulcan@0.4.8
236 packages installed [69.23s]
Which coding agents do you use in this project? (comma-separated; Enter accepts the detected list: claude, omp)
  detected: claude, omp
  available: claude, omp, codex, cursor, copilot-cli, copilot-vscode, antigravity, pi, none
? Agents > claude
  created   CLAUDE.md
  created   .claude/settings.json (shipped, slot and agent.claude.settings over personal keys)
  created   .claude/skills/vulz-build
  created   .claude/skills/vulz-docs
  created   .claude/skills/vulz-fix
  created   .claude/skills/vulz-plan
  created   .claude/skills/vulz-report
  created   .claude/skills/vulz-research
  created   .claude/skills/vulz-retro
  created   .claude/skills/vulz-review
  created   .claude/skills/vulz-ship
  created   .claude/skills/vulz-visualize
  created   .mcp.json
  created   .agents/local/vulcan.manifest.json
  created   .agents/atlas.manifest.json
  replaced  AGENTS.md (Atlas block)
  created   .agents/local/profile.json
  replaced  .git/info/exclude
$ bun check
✓ No type errors in 5 files [201.02ms]
$ bun --config=.configs/linters/lint.toml lint --no-script
Found 0 warnings and 0 errors.
Finished in 311ms on 8 files with 97 rules using 12 threads.
Checking formatting...
All matched files use the correct format.
Finished in 12ms on 8 files using 12 threads.
$ bun test
bun test v1.4.3 (c6da4a4d3)
src/smoke.test.ts:
✓ core-api > GET /hello says hello [0.79ms]
✓ core-api > GET /doc/explorer serves the API reference [3.34ms]
 2 pass
 0 fail
 4 expect() calls
Ran 2 tests across 1 file. [921.00ms]
vulcan project doctor: OK
check: OK - OKF v0.2 + house rules - 3 files, 1 concepts
Done. Next:
  cd my-product && make dev
  open http://localhost:3000/api/hello
  open http://localhost:3000/api/doc/explorer
```

The timings, the `detected` line and the install output differ on your machine. The fetch is one line: the output of `bun add` is kept and printed only when the fetch fails, so it never lands between two questions.

The agents question appears because a project made from a preset has no `agent.list` in its config for `sync` to take as a suggestion. Your choice is stored in `.agents/local/profile.json` ([Choosing your agents](/references/commands/sync#choosing-your-agents)). Without a terminal, `sync` writes the Claude files and prints one line saying how to choose.

A local preset (`file:<folder>`) works the same, and its side is known at once, so `init` asks the project name, then the key, then the backend or frontend folder, without fetching. The package itself is then written to the catalog as `file:<absolute path>` and `init` prints a `warning:` line about it. With `VULCAN_NO_INSTALL=1` the install, `git init`, `sync` and the checks print as `skipped` instead of running. A preset from npm is refused under it, with `vulcan project init: an npm preset needs an install - use file: in tests`.

Because `.git` is not in the build context, an image cannot ask git for its commit: pass it as build arguments, `docker build -f <app>/.configs/builders/Dockerfile --build-arg APP_BUILD_COMMIT="$(git rev-parse HEAD)" --build-arg APP_BUILD_BRANCH="$(git rev-parse --abbrev-ref HEAD)" .`, run from the project root.

The `.gitignore` it writes holds `node_modules/`, `dist/`, `*.tsbuildinfo`, the agent entries and the `.env` patterns above, so the files `tsc` leaves behind after the checks do not show up as untracked.

### Flags

Without a terminal (CI, scripts), every name comes from a flag. A missing one is an error that names it. With a published preset the app side is not known yet, so with `--project` given, the first missing flag it names is `--app`. Without `--key`, a note like `project key FRESH, made from the name: ...` is printed before the preset is located; the first sample below shows it:

```text
$ bun x @venizia/vulcan@next project init --preset ignis@next --project fresh < /dev/null
project key FRESH, made from the name: flows will be VULZ-FRESH-<number>; to use another, change project.key in the config
vulcan project init: missing --app (Name of the first app) - names are never chosen for you
```

With a local preset (`file:`) the side is known, so the folder flag is named first:

```text
$ bun x @venizia/vulcan@next project init --preset file:./acme-api --project fresh < /dev/null
project key FRESH, made from the name: flows will be VULZ-FRESH-<number>; to use another, change project.key in the config
vulcan project init: missing --backend-dir (Backend folder (holds every backend app)) - names are never chosen for you
```

| Flag                         | Meaning                                                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `--preset <name\|file:path>` | The preset package. Required. Its presence selects this mode                                                           |
| `--project <name>`           | The project name and the folder to create in the current directory                                                     |
| `--backend-dir <path>`       | The folder that holds backend apps, a path of 1 to 4 segments (`frontends/apps`). Used when the preset is a backend    |
| `--frontend-dir <path>`      | The folder that holds frontend apps, a path of 1 to 4 segments. Used when the preset is a frontend                     |
| `--app <name>`               | The name of the first app                                                                                              |
| `--shared-dir <path>`        | A folder, a path of 1 to 4 segments, for code shared between apps. Optional: leave it out, or answer empty, to skip it |
| `--key <KEY>`                | The project's flow key, as above. Written to the new config                                                            |
| `--scope <@scope>`           | The npm scope of the first app's package. Optional                                                                     |

- `--key` is asked in a terminal right after the project name (the key made from the name is the default), else made from the name.
- `--scope @acme` names the first app `@acme/<app>`. The folder and the dir registered in the config stay bare. A menu asks for it (empty for none); a plain terminal does not.

A name is lowercase letters, digits and `-`, and starts with a letter or digit.
In a terminal an invalid name is asked again; with a flag it is an error.
VULCAN never invents a name, so `--project`, `--app` and the folder flags have no default.

### What it creates

```text
$ cd my-product && find . -type f -not -path '*/node_modules/*' -not -path './.git/*' -not -name bun.lock | LC_ALL=C sort
./.agents/knowledge/index.md
./.agents/knowledge/packages/core-api.md
./.agents/local/profile.json
./.agents/local/vulcan.manifest.json
./.agents/rules/README.md
./.claude/settings.json
./.claude/vulcan-managed.json
./.configs/vulcan.config.mts
./.configs/vulcan/agent.mts
./.configs/vulcan/board.mts
./.configs/vulcan/check.mts
./.configs/vulcan/common.mts
./.configs/vulcan/guard.mts
./.configs/vulcan/index.mts
./.configs/vulcan/knowledge.mts
./.configs/vulcan/project.mts
./.dockerignore
./.gitignore
./.mcp.json
./AGENTS.md
./CLAUDE.md
./Makefile
./README.md
./bunfig.toml
./libs/.gitkeep
./package.json
./services/core-api/.configs/builders/Dockerfile
./services/core-api/.configs/builders/compile.ts
./services/core-api/.configs/linters/lint.toml
./services/core-api/.env.example
./services/core-api/package.json
./services/core-api/src/application.ts
./services/core-api/src/controllers/hello.controller.ts
./services/core-api/src/index.ts
./services/core-api/src/smoke.test.ts
./services/core-api/tsconfig.json
```

The tree includes the files `sync` wrote: `.agents/local/profile.json`, `.agents/local/vulcan.manifest.json`, `.mcp.json`, `CLAUDE.md` and the files in `.claude/`. The `.claude/skills/*` links are not listed, because `find -type f` skips links.

| File                                                                                                     | What it holds                                                                                        |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `package.json`                                                                                           | A private root with `workspaces` (`services/*`, `libs/*`), a `catalog`, and a `dev` script           |
| `<folder>/<app>/`                                                                                        | The preset's files, plus a `package.json` whose dependencies are `catalog:`                          |
| `.gitignore`, `README.md`, `Makefile`                                                                    | The ignore list for agent files, a title, and the VULCAN targets plus `make dev`                     |
| `.dockerignore`                                                                                          | The build context of a Dockerfile built from the root                                                |
| `bunfig.toml`                                                                                            | The same file the scaffold above writes: `telemetry = false`. Edit it freely |
| `AGENTS.md`, `.agents/rules/README.md`                                                                   | The same layer as [the scaffold above](#generated-files)                                             |
| `.agents/local/vulcan.manifest.json`, `.agents/local/profile.json`, `.mcp.json`, `CLAUDE.md`, `.claude/` | What the first `sync` writes (see below)                                                             |
| `.configs/vulcan.config.mts`                                                                             | Joins the seven groups and holds no settings of its own                                              |
| `.configs/vulcan/*.mts`                                                                                  | `index.mts`, which the main file imports, and the seven group modules it re-exports                  |
| `.agents/knowledge/`                                                                                     | An index and one concept per app                                                                     |
| `<shared>/.gitkeep`                                                                                      | Keeps the shared folder in git                                                                       |

In a project made from a preset, `name` and `key` are in `.configs/vulcan/project.mts`. The generated `apps` block in the same file holds `layout`, one `packages` entry per app, `presets` and the preset's `atlas` sources; `.configs/vulcan/knowledge.mts` reads the sources from that block.

More on the rows:

- `package.json`: the `catalog` holds every version the preset declares. The `dev` script is `bun run --filter '*' server:dev`, which `make dev` calls: it starts every app that has a `server:dev` script (the name rule `V-B02-001` of the `venizia` rule pack asks for) and skips the rest. `@venizia/vulcan` is pinned to the exact running version.
- `.dockerignore`: it lists `**/node_modules`, `**/dist`, `**/*.tsbuildinfo`, `**/coverage`, `**/*.log`, `.git`, `.claude`, `.agents/plans`, the secrets `**/.env` and `**/.env.*` with `!**/.env.example` kept (in that order, after a comment saying why), and the per-machine files of every coding agent (the ones `sync` keeps in `.git/info/exclude`). The lockfile, every `package.json` and the sources are not listed: the image needs them. Edit it freely; `init` only creates a project, so it never overwrites one.
- The first `sync` writes the manifest, your choice of agents (when you were asked or gave one), the atlas entry for the agents that read `.mcp.json`, and the Claude adapters.

Between the `vulcan:apps:start` and `vulcan:apps:end` comments in `.configs/vulcan/project.mts`, the config holds a block that `init` and [`add`](/references/commands/add) rewrite.
Edit the file outside that block.

### What it runs

After the files, `init` runs these in order, in the new project:

1. `bun install`
2. `git init` on the branch `develop`; when `git` is missing, `init` prints `install git, then run: git init -b develop` with the project folder and goes on
3. `vulcan project sync`, run by the installed version; in a terminal it first asks which coding agents you use
4. each script listed in the preset's `checks`, with `bun run <script>` in the app
5. `vulcan project doctor`
6. `vulcan okf check --strict`

The first failure stops the command with that command's output. The project stays on disk for you to inspect.
When everything passes, `init` prints `Done. Next:`, `cd <project> && make dev` and one `open http://localhost:<devPort><path>` line per path in the preset's `urls`, or the root when it declares none. The port is the one the preset declares for the first app (a frontend app too).

Add more apps later with [`vulcan package add`](/references/commands/add).

### Refusals

`init --preset` exits 1 before writing anything when:

| Message                                                                                                                  | Cause and fix                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `vulcan project init: my-product exists and is not empty - init --preset only creates a new project`                     | The folder has content. Pick a new project name                                                     |
| `vulcan project init: missing --backend-dir (Backend folder (holds every backend app)) - names are never chosen for you` | No terminal and a flag is missing. Pass it                                                          |
| `vulcan project init: --backend-dir and --shared-dir both name 'code' - each kind of code needs its own folder`          | Two of `--backend-dir`, `--frontend-dir` and `--shared-dir` name the same folder. Give each its own |
| `vulcan project init: --project 'Fresh' is not a name: lowercase letters, digits and '-'`                                | A flag holds an invalid name                                                                        |
| `vulcan project init: @acme/api@1.0.0 has preset version 2; this VULCAN reads version 1 - upgrade @venizia/vulcan`       | The preset is newer than this VULCAN. Upgrade VULCAN                                                |
| `vulcan project init: @acme/none@1.0.0 ships no VULCAN preset (...)`                                                     | The package is not a preset                                                                         |
| `vulcan project init: @acme/api@1.0.0: ./dist/presets/app/preset.json: ...`                                              | `preset.json` breaks the format. The author fixes it                                                |
| `vulcan project init: no package at ~/work/nope - was it installed?`                                                     | The `file:` path has no `package.json`                                                              |

The `preset.json` message continues with the detail, such as `side one of: backend, frontend; devPort Invalid input: expected number, received undefined`.

The full text of the shortened "no VULCAN preset" row is `vulcan project init: @acme/none@1.0.0 ships no VULCAN preset (no "vulcan": { "presets": { "app" } } in its package.json)`.

A `file:` preset is allowed but warns, because it writes a `file:<path>` entry into `catalog` that does not work on another machine or in CI.

An npm preset is installed into a scratch folder first and read from there, so a refusal never leaves a half-made project.

## See also

- [Adopt VULCAN](/guides/get-started/adopt-vulcan)
- [vulcan package add](/references/commands/add)
- [Presets](/references/presets)
- [Configuration](/references/configuration/)
- [vulcan project sync](/references/commands/sync)
