---
title: Adopt VULCAN
description: Start a new monorepo with one command, or add VULCAN to an existing repository, configure the project layer, and verify the setup with doctor.
---

# Adopt VULCAN

Prerequisites: Bun 1.5.0 or newer. An existing project needs a root `package.json` (`bun init` creates one); git is optional.

## Start a new project

```bash
bun x @venizia/vulcan project init --preset ignis
```

A bare preset name like `ignis` resolves to `@venizia/ignis`. Without a tag, both use `latest`. Pass `@next` on both for a prerelease.

In a terminal, `init` prompts for names, flow key, optional scope, and coding agents ([prompts](/references/prompts)). It writes files, then runs these steps and stops on the first failure (if git is missing, it prints `git init` and continues):

1. `bun install`
2. `git init -b develop`
3. `vulcan project sync`
4. Preset checks
5. `vulcan project doctor`
6. `vulcan okf check --strict`

When it succeeds, run `cd my-product && make dev`.

Without a terminal, pass the names as flags (missing required flags fail loudly; `sync` defaults to Claude files and prints how to pick other agents):

```bash
bun x @venizia/vulcan project init --preset ignis --project my-product --backend-dir services --app core-api --shared-dir libs
```

Omit `--shared-dir` to skip the shared folder; `--key` derives from `--project` when omitted. Full flag list and layout: [init reference](/references/commands/init#create-a-monorepo-with-preset).

`.agents/tmp` and `.agents/local/` are gitignored. Set personal style with [`vulcan profile`](/references/commands/profile) and `agent.owner` in `.configs/vulcan/agent.mts`.

Add more apps or libraries from the monorepo root (all flags: [add reference](/references/commands/add#options)):

```bash
bun node_modules/.bin/vulcan package add --preset ignis --app api2
bun node_modules/.bin/vulcan package add --preset ignis --lib billing
bun node_modules/.bin/vulcan package add --preset ardor --app web --frontend-dir apps --api core-api
```

## Adopt an existing project

### 1. Install and scaffold

Pin both packages with `--exact`. `doctor`'s `style` check requires `@venizia/dev-configs`.

```bash
bun add -d --exact @venizia/vulcan @venizia/dev-configs
bun node_modules/.bin/vulcan project init
```

`init` writes `AGENTS.md`, `.agents/rules/README.md`, `.agents/knowledge/index.md`, `.configs/vulcan.config.mts`, `.configs/vulcan/*.mts`, `.configs/formatters/fmt.toml`, `.dockerignore`, and `Makefile`. It skips root `lint.toml` in a workspaces repo, appends agent entries to `.gitignore`, and installs `@venizia/dev-configs` if missing. Without a terminal, `--key` derives from the project name. Details: [init reference](/references/commands/init).

### 2. Fill in scaffolded files

Describe your project in `.agents/knowledge/index.md` and delete the `vulcan:scaffold` line. `packages` in `.configs/vulcan/project.mts` is optional (set it only for release order or unusual paths); `name` defaults to the root package name.

```ts
import type { VulcanConfig } from '@venizia/vulcan';

export const project = {
  key: 'MYPROD',
  name: 'my-project',
  packages: [{ dir: 'core', name: '@venizia/core', path: 'core' }],
} satisfies VulcanConfig.ProjectType;
```

### 3. Sync and check

```bash
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

For other agents than Claude Code, see [Use several agents](/guides/scenarios/several-agents). `sync` writes agent adapters, `.agents/local/vulcan.manifest.json`, `.agents/local/profile.json` (when agents are chosen or set in config), `.agents/tmp`, the generated blocks in `AGENTS.md`, and `.git/info/exclude`. An existing `CLAUDE.md` is left alone and reported as `skipped` - delete it if you want `sync` to write `@AGENTS.md`. Commit what `git status` shows, the generated blocks in `AGENTS.md` included; keep `CLAUDE.md`, `.claude/`, and `.agents/local/` gitignored.

`doctor` fails on the `vulcan:scaffold` line; `warning` and `info` lines do not fail it. Clean runs print `vulcan project doctor: OK` and exit `0`.

## If your project already has...

| You already have | What to do |
| --- | --- |
| An existing `Makefile` | Add `-include node_modules/@venizia/vulcan/base/make/vulcan.mk` ([check](/references/commands/doctor/project-checks#make)) |
| A skill with a shipped name | Rename the directory under `.agents/skills/` ([check](/references/commands/doctor/project-checks#skills)) |
| Custom lint configs | Add `@venizia/dev-configs` and import from it ([check](/references/commands/doctor/project-checks#style)) |
| Git tags of another layout | Add aliases or `knowledge.atlas.ignoreTags` ([check](/references/commands/doctor/project-checks#tags)) |

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `vulcan project init: no package.json in <dir> - run 'bun init' first, or use --preset to create a new project` | Run `bun init` |
| `[scaffold] .agents/knowledge/index.md: still the scaffold - describe the project, then delete the vulcan:scaffold line` | Do step 2 |
| `CLAUDE.md` reported `skipped` | Delete the existing `CLAUDE.md` and run `sync` again |

## Run it in CI

```bash
bun install --frozen-lockfile
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

Without a terminal, `sync` picks agents from the first set source: `--agents <list>`, `.agents/local/profile.json`, `agent.list` in config, or `claude` (with a note).

## Upgrade later

```bash
bun node_modules/.bin/vulcan project upgrade <version>
bun node_modules/.bin/vulcan project upgrade --nightly
```

Without `<version>`, `upgrade` installs `latest`. `--nightly` installs the newest of `latest` and `next` (may be a prerelease). From a prerelease, plain `upgrade` fails with `nothing was installed` if `latest` is older or unreadable; pass `--stable` to force `latest` (which may downgrade). `upgrade` runs `sync` with the new CLI.

## See also

- [First day](/guides/get-started/first-day)
- [The project layer](/guides/core-concepts/the-project-layer)
- [Commands reference](/references/commands/)
