---
title: 'Adopt VULCAN in an existing repository'
description: 'Set up VULCAN rules, guards, skills and atlas in a repository you already have.'
---

# Adopt VULCAN in an existing repository

Goal: rules, guards, skills and atlas in a repository you already have.

## What you need

- Bun 1.5.0 or newer
- A `package.json` at the root. `bun init` writes one.

> [!NOTE]
> The output shown comes from the source code and the reference pages, not from a fresh run.

## Commands

### 1. Install the packages

```bash
bun add -d --exact @venizia/vulcan@next @venizia/dev-configs@next
```

While `0.5.1` is in prerelease, `@next` installs the prerelease line instead of `latest`.

You should see both packages listed under `devDependencies`.

### 2. Initialize the project

```bash
bun node_modules/.bin/vulcan project init
```

You should see one status line per file and a "left to do:" list. This writes `AGENTS.md`, `.agents/rules/README.md`, `.agents/knowledge/index.md` and `.configs/vulcan.config.mts` with its modules. Existing files are `kept`. If your `Makefile` lacks the VULCAN line, `init` only prints the line to add:

```make
-include node_modules/@venizia/vulcan/base/make/vulcan.mk
```

### 3. Describe the project

Edit `.agents/knowledge/index.md`. Describe the project and delete the `vulcan:scaffold` line.

### 4. Sync agent files

```bash
bun node_modules/.bin/vulcan project sync
```

You should see `created` lines for the files your agents read, such as `CLAUDE.md`, `.claude/` and `.mcp.json`. To use other agents than Claude Code, see [Use several coding agents](/guides/scenarios/several-agents).

### 5. Check the setup

```bash
bun node_modules/.bin/vulcan project doctor
```

You should see `vulcan project doctor: OK` (or `OK with N warning(s)`).

Then commit what `git status` shows. The agent files such as `CLAUDE.md` and `.claude/` stay out of git.

## Common errors and fixes

| You see                                                                                                                  | Fix                                           |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `vulcan project init: no package.json in <dir> - run 'bun init' first, or use --preset to create a new project`          | Run `bun init`                                |
| `[scaffold] .agents/knowledge/index.md: still the scaffold - describe the project, then delete the vulcan:scaffold line` | Do step 3                                     |
| `CLAUDE.md` reported "skipped"                                                                                           | You already had one. Delete it and sync again |

## See also

- [Adopt VULCAN guide](/guides/get-started/adopt-vulcan)
- [Doctor command reference](/references/commands/doctor)
