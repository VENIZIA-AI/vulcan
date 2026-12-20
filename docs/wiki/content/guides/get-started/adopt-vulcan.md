---
title: Adopt VULCAN
description: Start a new monorepo with one command, or add VULCAN to an existing repository, configure the project layer, and verify the setup with doctor.
---

# Adopt VULCAN

Start a new monorepo with [Start a new project](#start-a-new-project). For an existing repository, follow [Adopt an existing project](#adopt-an-existing-project).

## Prerequisites

- Bun 1.5.0 or newer.
- A root `package.json` for an existing project. Run `bun init` if missing.
- Git is optional for existing projects.

## Start a new project

```bash
bun x @venizia/vulcan@next project init --preset ignis@next
```

A bare preset name like `ignis` resolves to `@venizia/ignis`. Without a tag, presets use `latest`. While `0.5.1` is in prerelease, pass `@next` on both `@venizia/vulcan` and preset names.

In a menu terminal, `init` asks for the project names, flow key, optional scope, and coding agents. See [Interactive prompts](/references/prompts) for how prompts behave. It then writes the files and runs:

1. `bun install`
2. `git init -b develop`
3. `vulcan project sync`
4. Preset checks
5. `vulcan project doctor`
6. `vulcan okf check --strict`

It stops at the first failing step. If git is missing, it prints the `git init` command and continues.

When `init` succeeds, start your new project:

```bash
cd my-product && make dev
```

Without a terminal, pass the names as flags:

```bash
bun x @venizia/vulcan@next project init --preset ignis@next --project my-product --backend-dir services --app core-api --shared-dir libs
```

| Question | Flag |
| --- | --- |
| Project name | `--project my-product` |
| Backend folder | `--backend-dir services` |
| Frontend folder | `--frontend-dir apps` |
| First app name | `--app core-api` |
| Shared code folder | `--shared-dir libs` |
| Project key | `--key MYPROD` |
| Package scope | `--scope @acme` |

Omit `--shared-dir` to skip the shared folder. `--key` is derived from the project name when omitted.

Missing required flags fail loudly with a message naming the flag. Without a terminal, `sync` writes Claude files and prints how to pick other agents.

`init` creates the VULCAN layer and your first app folder. See the folder layout and next steps in the [init reference](/references/commands/init#create-a-monorepo-with-preset).

`.agents/tmp` and `.agents/local/` are gitignored. Set your working style with [`vulcan profile`](/references/commands/profile) and `agent.owner` in `.configs/vulcan/agent.mts`.

### Add more apps

Run `vulcan package add` from the monorepo root:

```bash
bun node_modules/.bin/vulcan package add --preset ignis@next --app api2
bun node_modules/.bin/vulcan package add --preset ignis@next --lib billing
bun node_modules/.bin/vulcan package add --preset ardor@next --app web --frontend-dir apps --api core-api
```

See all flags and defaults in the [add reference](/references/commands/add#options).

## Adopt an existing project

### 1. Install dependencies

Pin both packages with `--exact` so upgrades stay deliberate. `doctor`'s `style` check requires `@venizia/dev-configs`.

```bash
bun add -d --exact @venizia/vulcan@next @venizia/dev-configs@next
```

### 2. Scaffold with init

```bash
bun node_modules/.bin/vulcan project init
```

`init` creates `AGENTS.md`, `.agents/rules/README.md`, `.agents/knowledge/index.md`, `.configs/vulcan.config.mts`, `.configs/vulcan/*.mts`, `.configs/formatters/fmt.toml`, `.dockerignore`, and a `Makefile`. It skips root `lint.toml` in a workspaces repo.

It appends agent entries to `.gitignore` and installs `@venizia/dev-configs` if missing. Without a terminal, `--key` is derived from the project name. Details: [init reference](/references/commands/init).

### 3. Fill in scaffolded files

Describe your project in `.agents/knowledge/index.md` and delete the `vulcan:scaffold` line. If you already have a `Makefile`, add the `-include` line from the table below.

`packages` in `.configs/vulcan/project.mts` is optional. Set it only to control release order or unusual paths. `name` defaults to the root package name.

```ts
import type { VulcanConfig } from '@venizia/vulcan';

export const project = {
  key: 'MYPROD',
  name: 'my-project',
  packages: [{ dir: 'core', name: '@venizia/core', path: 'core' }],
} satisfies VulcanConfig.ProjectType;
```

All options: [configuration reference](/references/configuration/).

### 4. Synchronize adapters

```bash
bun node_modules/.bin/vulcan project sync
```

This writes agent adapters, `.agents/local/vulcan.manifest.json`, `.agents/local/profile.json`, and `.agents/tmp`. It also updates the generated blocks in `AGENTS.md` and `.git/info/exclude`.

An existing `CLAUDE.md` is left alone and reported as `skipped`. Delete it if you want `sync` to write `@AGENTS.md`.

Commit the generated blocks in `AGENTS.md`. Leave `CLAUDE.md`, `.claude/`, and `.agents/local/` gitignored. See the [sync reference](/references/commands/sync) for publishing repositories and edge cases.

### 5. Verify with doctor

```bash
bun node_modules/.bin/vulcan project doctor
```

If you left the scaffold marker in `.agents/knowledge/index.md`, `doctor` fails:

```text
$ bun node_modules/.bin/vulcan project doctor
  [scaffold] .agents/knowledge/index.md: still the scaffold - describe the project, then delete the vulcan:scaffold line
vulcan project doctor: 1 violation(s)
```

`warning` and `info` lines do not fail the check. When clean, it prints `vulcan project doctor: OK` and exits `0`. Details: [doctor reference](/references/commands/doctor).

## If your project already has...

| You already have | What to do |
| --- | --- |
| An existing `Makefile` | `-include node_modules/@venizia/vulcan/base/make/vulcan.mk` ([check](/references/commands/doctor/project-checks#make)). |
| A skill with a shipped name | Rename the directory under `.agents/skills/` ([skills check](/references/commands/doctor/project-checks#skills)). |
| Custom lint configs | Add `@venizia/dev-configs` and import from it ([style check](/references/commands/doctor/project-checks#style)). |
| Git tags of another layout | Add aliases or `knowledge.atlas.ignoreTags` ([check](/references/commands/doctor/project-checks#tags)). |

## Run it in CI

```bash
bun install --frozen-lockfile
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

Without a terminal, `sync` picks agents from the first source that is set:

1. `--agents <list>`
2. `.agents/local/profile.json`
3. `agent.list` in config
4. `claude` with a note

## Upgrade later

```bash
bun node_modules/.bin/vulcan project upgrade <version>
bun node_modules/.bin/vulcan project upgrade --nightly
```

Without `<version>`, `upgrade` installs `latest`. `--nightly` installs the newest of `latest` and `next`, which may be a prerelease.

If a prerelease is installed and `latest` is older or unreadable, plain `upgrade` fails with `nothing was installed`. Pass `--stable` to install `latest` anyway; when `latest` is older, that is a downgrade.

`upgrade` runs `vulcan project sync` with the new CLI. See the [sync reference](/references/commands/sync) if your repository publishes descriptors.

## See also

- [First day](/guides/get-started/first-day)
- [The project layer](/guides/core-concepts/the-project-layer)
- [Commands reference](/references/commands/)
