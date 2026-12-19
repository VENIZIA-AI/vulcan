---
title: Adopt VULCAN
description: Start a new monorepo with one command, or add VULCAN to an existing repository, configure the project layer, and verify the setup with doctor.
---

# Adopt VULCAN

This page helps you bring VULCAN into your work in one of two ways. Use [Start a new project](#start-a-new-project) when you begin a monorepo from scratch and want one command to set it up. Use [Adopt an existing project](#adopt-an-existing-project) when you already have a repository and want to add VULCAN to it. Both paths use `vulcan project doctor`, the command that checks your setup.

## Prerequisites

Before starting:

- Bun 1.5.0 or newer
- An existing project needs a `package.json` at its root (run `bun init` if it has none)
- A git repository is optional for an existing project (atlas release tags and the per-machine ignore list in `.git/info/exclude` use it)

New project: read [Start a new project](#start-a-new-project). Repository you already have: jump to [Adopt an existing project](#adopt-an-existing-project).

## Start a new project

A framework ships its app template as a preset (a ready-made template). One command turns it into a monorepo (one repository holding several packages) with its first app, already checked. Run it where the project folder should go. The project does not exist yet, so call the package by its full name:

```bash
bun x @venizia/vulcan project init --preset ignis
```

> In a terminal that can draw menus, the questions are menus, except the project key, which you type; see [Interactive prompts](/references/prompts). The samples below show what a plain terminal (`TERM=dumb`) asks.

`ignis` means the package `@venizia/ignis`. In a terminal, `init` asks for the names. It never picks one for you:

```text
? Project name (the monorepo folder) > my-product
? Project key for flow ids, as VULZ-<key>-<number> (uppercase letters and digits, 2 to 8 of them) (MYPRODUC) > MYPROD
Fetching preset @venizia/ignis@latest ...
? Backend folder (holds every backend app) > services
? Name of this backend app > core-api
? Shared code folder (empty to skip) > libs
```

The project key names the project's flows (`VULZ-MYPROD-12`); Enter takes the one made from the project name, shown in brackets. In a menu terminal `init` also asks for an optional package scope (`--scope @acme` names the first app's package `@acme/<app>`), then shows the plan and waits for you to confirm it.

Then it writes the files and runs, in this order:

1. `bun install`
2. `git init -b develop` (the project is a git repository on `develop`)
3. `vulcan project sync`
4. the preset's own checks (their names come from the preset)
5. `vulcan project doctor`
6. `vulcan okf check --strict`

It stops at the first failing step. The one exception is `git init`: if git is missing, `init` prints the command to run yourself and goes on.

In a terminal, the `vulcan project sync` step asks which coding agents you use on this machine. Coding agents are the AI tools that work in your repository, such as Claude or Cursor. The `detected` line shows what it found, so yours differs; press Enter to accept it, or type your list. When you are asked again later, Enter keeps your earlier choice instead:

```text
Which coding agents do you use in this project? (comma-separated; Enter accepts the detected list: claude, omp)
  detected: claude, omp
  available: claude, omp, codex, cursor, copilot-cli, copilot-vscode, antigravity, pi, none
? Agents > claude
```

The answer is stored in `.agents/local/profile.json`, which stays on your machine. It decides which adapter files `sync` writes, the files your coding agents read to work with the project ([Choosing your agents](/references/commands/sync#choosing-your-agents)).

Without a terminal (CI, scripts), pass each answer as a flag:

```bash
bun x @venizia/vulcan project init --preset ignis --project my-product --backend-dir services --app core-api --shared-dir libs
```

| Question                                                     | Flag                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------- |
| Project name                                                 | `--project my-product`                                               |
| Backend folder (or `Frontend folder`, for a frontend preset) | `--backend-dir services` (or `--frontend-dir`)                       |
| Name of this app                                             | `--app core-api`                                                     |
| Shared code folder                                           | `--shared-dir libs` (leave it out to skip)                           |
| Project key (flow ids)                                       | `--key MYPROD` (made from the project name when left out)            |
| Package scope (optional)                                     | `--scope @acme` (a plain terminal never asks; leave it out for none) |

When you leave `--key` out, the key is made from the project name, with a note. A project name with fewer than 2 letters or digits cannot make a key: the command then fails and asks for `--key`.

A missing flag is an error that names it (`vulcan project init: missing --app (Name of the first app) - names are never chosen for you`). Without a terminal there is no agents question either: `sync` writes the Claude files and prints one line saying how to choose (`vulcan project sync --agents claude,omp`).

The project it creates (the files `init` and `sync` wrote, without `.git`, `node_modules` and the lockfile):

```text
$ cd my-product && find . -type f -not -path './.git/*' -not -path '*/node_modules/*' -not -name bun.lock | LC_ALL=C sort
./.agents/knowledge/index.md
./.agents/knowledge/packages/core-api.md
./.agents/local/profile.json
./.agents/local/vulcan.manifest.json
./.agents/rules/README.md
./.claude/settings.json
./.claude/vulcan-managed.json
./.configs/formatters/fmt.toml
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

Everything under `services/core-api/` comes from the preset (the list shows its shape; the exact files come from the preset you pick). The rest is the VULCAN layer.

`sync` also creates the scratch folder `.agents/tmp` and the `.agents/local/` subfolders; both are gitignored. `.agents/local/profile.json` exists only after you chose your agents.

When every step passes, `init` prints the next step (the lines depend on the preset):

```text
vulcan project doctor: OK
check: OK - OKF v0.2 + house rules - N files, N concepts
Done. Next:
  cd my-product && make dev
  open http://localhost:3000/api/hello
  open http://localhost:3000/api/doc/explorer
```

To save your working style (reply language, how to address you, tone), run [`vulcan profile`](/references/commands/profile). In a terminal, `init` does not offer this here, because `sync` already created `.agents/local/profile.json`. Without a terminal, `init` prints the command. The project's own `agent.owner.language` is not asked here: set `owner` in `.configs/vulcan/agent.mts` ([`agent.owner`](/references/configuration/#agent-owner)).

For every file and message, see the [init reference](/references/commands/init#create-a-monorepo-with-preset).

### Add more apps

Run `vulcan package add` at the monorepo root. `--app` adds another backend, or a frontend that proxies `/api` to a backend; `--lib` adds a library other apps import:

```bash
bun node_modules/.bin/vulcan package add --preset ignis --app api2
bun node_modules/.bin/vulcan package add --preset ignis --lib billing
```

In a terminal `add` asks what to create. Without one, pass the flags:

| Flag | What it does | Default |
|---|---|---|
| `--app <name>` | Adds a backend, or a frontend that proxies `/api` to a backend | required: one of `--app`, `--lib`, `--shared` |
| `--lib <name>` | Adds a library other apps import, in the shared code folder | required: one of the three |
| `--shared <name>` | Adds a package any side imports, when the preset ships that kind | required: one of the three |
| `--dir <folder>` | The folder of a library | the single shared folder |
| `--api <backend app>` or `--no-api` | Names the backend a frontend proxies to, or none | required for a frontend |

Without `--dir`, a terminal asks for the library folder and offers the folder your libraries already share. Without a terminal and with several shared folders there is no default: pass `--dir`. A frontend without a terminal needs `--api` or `--no-api`.

For example:

```bash
bun node_modules/.bin/vulcan package add --preset ardor --app web --frontend-dir apps --api core-api
```

See the [add reference](/references/commands/add).

## Adopt an existing project

Add VULCAN to a repository you already have in one sitting. Five steps, in order: install, scaffold, describe the project, sync, check.

### 1. Install dependencies

Every lint configuration builds on `@venizia/dev-configs`, and the `style` check in `vulcan project doctor` requires `@venizia/dev-configs` in `package.json`. Install both packages as dev dependencies, pinned with `--exact` so an upgrade is a step you take:

```bash
bun add -d --exact @venizia/vulcan @venizia/dev-configs
```

**Check:** Open `package.json` and confirm both packages appear under `devDependencies`.

### 2. Scaffold with init

`init` writes the VULCAN files into your repository. Run it at the root:

```bash
bun node_modules/.bin/vulcan project init
```

`init` writes `AGENTS.md`, `.agents/rules/README.md`, `.agents/knowledge/index.md`, `.configs/vulcan.config.mts` plus eight modules under `.configs/vulcan/`, `.dockerignore`, `bunfig.toml` and a `Makefile` (when yours lacks the VULCAN include line, it prints a hint instead).

It writes `.configs/formatters/fmt.toml`, and `.configs/linters/lint.toml` unless `package.json` declares `workspaces`; then it skips the lint config with a note. It also appends the agent entries (including `.agents/local/`) to `.gitignore`, installs `@venizia/dev-configs` with `bun add -d --exact` when it is missing (Bun lints and formats itself, so no lint tool is installed), and ends with a numbered list of what is left to do.

When it writes a new config, `init` also needs a project key: a terminal asks for it, and without a terminal it is made from the project name (pass `--key` to choose it). After the list, if you have no profile yet, a terminal that can draw menus offers to fill one in; elsewhere `init` prints the `vulcan profile` command.

For command options and file details, see the [init reference](/references/commands/init).

**Check:** The command exits with code 0.

### 3. Fill in scaffolded files

The scaffold holds placeholder text, and VULCAN checks that you replaced it. After initialization, `.agents/knowledge/index.md` always needs an edit. Describe your project there, and delete the `vulcan:scaffold` marker line. If you already have a `Makefile`, add the `-include` line `init` printed (see [If your project already has...](#if-your-project-already-has)).

The configuration needs no edits in most cases. `init` splits it: `.configs/vulcan.config.mts` combines the modules in `.configs/vulcan/`, and project settings go in `.configs/vulcan/project.mts`.

Declaring `packages` is optional: when you list none, they are derived from your workspace members, in path order. Write the list yourself only to set the release order or package names, to mark retired packages, or when none can be derived. `path` defaults to `packages/<dir>`; set it when the package lives elsewhere. The project `name` is optional and defaults to the root package name. Both keys belong in the `project` group; at the top level of the config they are refused (for example `name: moved to project.name`). The example below is `.configs/vulcan/project.mts`; keep your own `key`.

```ts
import type { VulcanConfig } from '@venizia/vulcan';

export const project = {
  key: 'MYPROD',
  name: 'my-project',
  packages: [{ dir: 'core', name: '@venizia/core', path: 'core' }],
} satisfies VulcanConfig.ProjectType;
```

For all configuration options, see the [configuration reference](/references/configuration/).

**Check:** `.agents/knowledge/index.md` contains no `vulcan:scaffold` line.

### 4. Synchronize adapters

Adapters are the files `sync` writes so your coding agents can work with the project. Create them now:

```bash
bun node_modules/.bin/vulcan project sync
```

```text
$ bun node_modules/.bin/vulcan project sync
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
  created   .claude/skills/vulz-rules
  created   .claude/skills/vulz-ship
  created   .claude/skills/vulz-visualize
  created   .mcp.json
  created   .agents/local/vulcan.manifest.json
  replaced  AGENTS.md (Atlas, rules and skills blocks)
  created   .agents/local/profile.json
  created   .agents/tmp (the project tmp folder, common.local.tmp)
  created   .agents/local (created worktrees, clones, cache, reports, prototypes)
  replaced  .git/info/exclude
```

In a repository that publishes, and in a folder where git cannot answer (not a git repository), `sync` also creates `.agents/atlas.manifest.json` and its copy `.agents/vulcan.manifest.json`, and skips `.git/info/exclude` when there is no repository. If you filled in the profile when `init` offered it, the `.agents/local/profile.json` line reads `replaced`.

The starter config suggests `claude` (`agent.list: ['claude']`), so `sync` takes that, in a terminal or not, and stores it in `.agents/local/profile.json` without asking. A project made with `init --preset` has no suggestion, so `sync` asks when you run it in a terminal before any choice is stored ([Start a new project](#start-a-new-project)). Change the choice later with [`vulcan agent`](/references/commands/agents).

A `CLAUDE.md` that already exists, one `bun init` wrote included, is left alone and reported as `skipped`; delete it to let `sync` write `@AGENTS.md`.

`init` already added `CLAUDE.md`, `CLAUDE.*.md`, `.claude/`, `.agents/plans` and `.agents/local/` to `.gitignore`, and `sync` lists the files it wrote for your agents in `.git/info/exclude`. These adapter files stay local on each machine.

Commit the Atlas, rules and skills blocks `sync` wrote into `AGENTS.md`. A repository that publishes (other projects read it through atlas) also commits `.agents/atlas.manifest.json` and its temporary copy `.agents/vulcan.manifest.json`. `sync` treats a repository as publishing when `knowledge.atlas.index.keys` lists at least one key, when git already tracks `.agents/atlas.manifest.json`, or when git cannot answer; it then keeps both files up to date, so commit their changes. Any other app in a git repository gets neither file. In such an app, a tracked old `.agents/vulcan.manifest.json` is left as it is, and `sync` does not create the new one. `.agents/local/vulcan.manifest.json` stays on your machine.

For details on adapter generation, see the [sync reference](/references/commands/sync).

**Check:** `.agents/local/`, `CLAUDE.md` and `.claude/` remain gitignored.

### 5. Verify with doctor

`doctor` checks your setup and reports anything that is not right. Run it until all violations resolve:

```bash
bun node_modules/.bin/vulcan project doctor
```

If you skipped editing `.agents/knowledge/index.md`, the command reports a scaffold violation:

```text
$ bun node_modules/.bin/vulcan project doctor
  [scaffold] .agents/knowledge/index.md: still the scaffold - describe the project, then delete the vulcan:scaffold line
vulcan project doctor: 1 violation(s)
```

`doctor` can also print `warning` and `info` lines before the count; they do not fail the check. Running `vulcan project doctor` before `vulcan project sync` also reports not-synced lines for adapters and the manifest.

Once all violations resolve, doctor reports OK:

```text
$ bun node_modules/.bin/vulcan project doctor
vulcan project doctor: OK
```

For individual check details and remediation, see the [doctor reference](/references/commands/doctor).

**Check:** The command prints `vulcan project doctor: OK` (or `OK with N warning(s)`) and exits with code 0.

## If your project already has...

Existing repositories may trigger doctor checks during adoption. The table below lists common findings and how to resolve them:

| You already have                           | What to do                                                                                                       |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| An existing Makefile                       | Include the shipped make file and do not reuse its target names. [Make check](/references/commands/doctor#make). |
| A project skill with a shipped name        | Rename the directory under `.agents/skills/`. See the [skills check](/references/commands/doctor#skills).        |
| Lint configs not built on the shared style | Add `@venizia/dev-configs` and import from it. See the [style check](/references/commands/doctor#style).         |
| Git tags of another layout                 | Declare the package, add an alias, or ignore the tags. See the [tags check](/references/commands/doctor#tags).   |

For Git tags of another layout, ignore them by adding them to `knowledge.atlas.ignoreTags`.

For an existing Makefile, the include line is `-include node_modules/@venizia/vulcan/base/make/vulcan.mk`.

## Run it in CI

On a clean checkout in CI, run install, sync, and doctor in that order. Without a sync, `vulcan project doctor` fails because the gitignored adapters do not exist yet. A project made with `init --preset` also syncs during `bun install` through its `prepare` script; the explicit step is safe there too:

```bash
bun install --frozen-lockfile
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

With no terminal, `sync` does not ask. The stored choice lives in the gitignored `.agents/local/profile.json`, so a CI checkout never has it. The agents get their files from the first of these that exists:

1. the `--agents <list>` flag of `sync`
2. `agent.list` in the config (the starter config written by `init` lists `claude`)
3. `claude`, with one line that says how to choose others

For CI details and output capture, see the [doctor reference](/references/commands/doctor).

## Upgrade later

Pass the target version to `vulcan project upgrade`:

```bash
bun node_modules/.bin/vulcan project upgrade <version>
```

Without a version argument, `vulcan project upgrade` installs the stable `latest` release. Add `--nightly` to take the newest of `latest` and `next`, which can be a prerelease:

```bash
bun node_modules/.bin/vulcan project upgrade --nightly
```

One exception: if a prerelease is installed and `latest` is older or cannot be read, a plain `upgrade` installs nothing and fails with `nothing was installed`. `--stable` installs `latest` even then. When `latest` is older, that is a downgrade, and a release from before the grouped config, such as 0.4.7, cannot read the config this page describes. `--nightly` keeps the prerelease line.

The command installs the target release and runs `vulcan project sync` with the newly installed CLI. For a publishing repository, commit `.agents/atlas.manifest.json` and `.agents/vulcan.manifest.json` if they changed. A repository counts as publishing when `knowledge.atlas.index.keys` lists at least one key, git tracks `.agents/atlas.manifest.json`, or git cannot answer.

For all available commands, see the [commands reference](/references/commands/).

## See also

- [First day](/guides/get-started/first-day)
- [The project layer](/guides/core-concepts/the-project-layer)
