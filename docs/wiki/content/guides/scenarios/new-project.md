---
title: "Start a new project: IGNIS backend and ARDOR frontend"
description: Create one monorepo with an API app and a web app that calls it, run both, and check the setup.
---

# Start a new project: IGNIS backend and ARDOR frontend

Goal: a monorepo with `services/core-api` and `apps/web` (proxying `/api` to the API). Requires Bun 1.5.0 or newer.

## Commands

### 1. Create the monorepo and backend

```bash
bun x @venizia/vulcan project init --preset ignis --project my-product --key MYPROD --backend-dir services --app core-api --shared-dir libs
```

`init` writes the files, runs `bun install`, `git init -b develop`, `vulcan project sync`, preset checks, `doctor`, and `okf check --strict`. It stops at the first failure. In a terminal, leave out the name flags to answer prompts instead.

### 2. Add the frontend

```bash
cd my-product
bun node_modules/.bin/vulcan package add --preset ardor --app web --frontend-dir apps --api core-api
```

### 3. Run both apps and verify

```bash
make dev
```

`make dev` runs each app's `server:dev` script. By default, the web app serves at `http://localhost:5173/`, the API at `http://localhost:3000/api/hello`, and the explorer at `http://localhost:3000/api/doc/explorer`.

```bash
bun node_modules/.bin/vulcan project doctor
```

Expect `vulcan project doctor: OK`.

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `my-product exists and is not empty - init --preset only creates a new project` | Pick another name or an empty folder |
| `missing --app ... - names are never chosen for you` | Non-interactive mode needs every name as a flag |
| `missing --api <app> or --no-api` | Pass `--api <app>` or `--no-api` for a frontend |
| `init` stops after writing files | Finish inside `my-product` with `bun install`, `vulcan project sync`, then `vulcan project doctor` (rerunning `init` is refused) |

## See also

- [init reference](/references/commands/init)
- [add reference](/references/commands/add)
- [First day with VULCAN](/guides/get-started/first-day)
