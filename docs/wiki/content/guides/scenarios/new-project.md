---
title: "Start a new project: IGNIS backend and ARDOR frontend"
description: Create one monorepo with an API app and a web app that calls it, run both, and check the setup.
---

# Start a new project: IGNIS backend and ARDOR frontend

Goal: one monorepo with an API app (`services/core-api`) and a web app (`apps/web`) whose `/api` requests go to the API.

You need Bun 1.4 or newer (1.4.4 or newer if a preset's `typecheck` script is `bun check`).

> [!NOTE]
> This wiki describes VULCAN 0.5.0, which npm still serves under the `next` tag. A bare name installs the 0.4 line, so write `@next` as below until 0.5.0 is stable. The output shown comes from the source code, not from a fresh run. The commands of steps 1 and 2 follow ARDOR's preset smoke test ([CI run](https://github.com/VENIZIA-AI/ardor/actions/runs/49054244426)), which runs them with local preset files.

## Commands

### 1. Create a new project with its backend app

Run this where the project folder should go:

```bash
bun x @venizia/vulcan@next project init --preset ignis@next --project my-product --key MYPROD --backend-dir services --app core-api --shared-dir libs
```

`init` writes the files, runs `bun install`, `git init -b develop`, `vulcan project sync` and the preset's checks, and stops at the first step that fails. In a terminal it may also ask for a package scope, a confirmation and your coding agents. Leave out the name flags and it asks for those too.

You should see, at the end:

```text
Done. Next:
  cd my-product && make dev
  open http://localhost:3000/api/hello
  open http://localhost:3000/api/doc/explorer
```

### 2. Add the frontend

```bash
cd my-product
bun node_modules/.bin/vulcan package add --preset ardor@next --app web --frontend-dir apps --api core-api
```

You should see, at the end:

```text
Done. apps/web is added. Next:
  make dev
  open http://localhost:3000/api/hello
  open http://localhost:3000/api/doc/explorer
  open http://localhost:5173/
```

### 3. Run both apps

```bash
make dev
```

This runs the `server:dev` script of every app. Open `http://localhost:5173/` for the web app and `http://localhost:3000/api/hello` for the API.

### 4. Check the setup

```bash
bun node_modules/.bin/vulcan project doctor
```

You should see:

```text
vulcan project doctor: OK
```

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `vulcan project init: my-product exists and is not empty - init --preset only creates a new project` | Pick another name, or an empty folder. |
| `vulcan project init: missing --app (Name of the first app) - names are never chosen for you` | There is no terminal to ask in. Pass every name as a flag. |
| `vulcan package add: missing --api <app> or --no-api` | Without a terminal, a frontend needs one of the two flags. |
| `init` stops at a failing step after it wrote the files | Fix it, then finish by hand (below). Running `init` again is refused. |

If `init` stopped after writing the files, finish inside `my-product` with `bun install`, `bun node_modules/.bin/vulcan project sync`, then step 4.

## See also

- [init](/references/commands/init) and [add](/references/commands/add): every flag and message
- [Your first day](/guides/get-started/first-day)
