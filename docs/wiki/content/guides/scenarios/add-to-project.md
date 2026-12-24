---
title: "Add an app or a package to your project"
description: How to add a second backend, frontend, library, or shared package to a Vulcan monorepo.
---

# Add an app or a package to your project

Run every command from the root of a monorepo created by `vulcan project init --preset`. A bare preset name resolves to `@venizia/<name>` at `latest`; append `@next` for a prerelease.

## Commands

```bash
# Second backend (picks the lowest free port from the preset default)
bun node_modules/.bin/vulcan package add --preset ignis --app api2

# Second frontend (use --no-api to skip proxying; add --frontend-dir if none exists)
bun node_modules/.bin/vulcan package add --preset ardor --app admin --api core-api

# Library imported by other apps on the same side
bun node_modules/.bin/vulcan package add --preset ignis --lib billing

# Shared package with no framework dependency (usable by both sides)
bun node_modules/.bin/vulcan package add --preset ignis --shared common
```

Each command copies the preset, registers the package, runs `bun install`, and runs the preset's checks. In a terminal, it prompts for missing values and asks for confirmation.

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `vulcan package add: missing --api <app> or --no-api` | Pass `--api <app>` or `--no-api` |
| `vulcan package add: say what to create - ...` | Pass `--app`, `--lib`, or `--shared` |
| `<folder>/<app> already exists` | Pick another name |
| `vulcan package add: where should billing go? pass --dir <folder>` | Pass `--dir libs` |

## See also

- [Add command reference](/references/commands/add)
- [Presets reference](/references/presets)
