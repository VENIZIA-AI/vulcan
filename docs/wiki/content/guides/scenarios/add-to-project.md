---
title: "Add an app or a package to your project"
description: How to add a second backend, frontend, library or shared package to a Vulcan monorepo.
---

# Add an app or a package to your project

Goal: one more backend, frontend, library or shared package in a monorepo that `vulcan project init --preset` made.

You need that monorepo, and you run every command at its root. Pick the step you need.

A preset name without a scope means `@venizia/<name>`, and without a version or tag it uses `latest` (the last stable release, `0.5.0` today). While `0.5.1` is in prerelease, use `@next` on the preset names below to get the `0.5.1` prerelease instead of `latest`.

> [!NOTE]
> The output shown comes from the source code and the reference pages, not from a fresh run.

## Commands

### 1. Add a second backend

```bash
bun node_modules/.bin/vulcan package add --preset ignis@next --app api2
```

You should see `Done. services/api2 is added. Next:`, then `make dev` and the addresses to open. The second backend takes port 3001.

### 2. Add a second frontend

```bash
bun node_modules/.bin/vulcan package add --preset ardor@next --app admin --api core-api
```

You should see `Done. apps/admin is added.` A second frontend takes port 5174.

Use `--no-api` to proxy to nothing. Add `--frontend-dir apps` when the project has no frontend folder yet and there is no terminal to ask in.

### 3. Add a library other apps import

```bash
bun node_modules/.bin/vulcan package add --preset ignis@next --lib billing
```

You should see `Done. libs/billing is added.`

### 4. Add a shared package

```bash
bun node_modules/.bin/vulcan package add --preset ignis@next --shared common
```

A shared package depends on no framework, so apps of either side can import it. You should see `Done. libs/common is added.`

Every step copies the preset, registers the package, then installs and checks it. In a terminal the command asks for what is missing and shows a confirmation.

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `vulcan package add: missing --api <app> or --no-api` | Pass `--api <app>` or `--no-api`. |
| `vulcan package add: say what to create - ...` | Pass `--app`, `--lib` or `--shared`. |
| `<folder>/<app> already exists` | Pick another name. |
| `vulcan package add: where should billing go? pass --dir <folder>` | Pass `--dir libs`. |

## See also

- [Add command reference](/references/commands/add)
- [Presets reference](/references/presets)
