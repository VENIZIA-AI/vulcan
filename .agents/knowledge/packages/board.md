---
type: Package
title: board
description: "@venizia/vulcan-board - the board page and the live board server, built on IGNIS, run by the cli as a child process."
tags: [packages, board, ignis]
---

# board - `@venizia/vulcan-board`

The board left the cli so that the cli imports no framework. `vulcan board show` and `vulcan board serve` stay the commands; the cli runs this package.

| Scope | Role |
|---|---|
| `packages/cli/src/board/dispatch.ts` (`BoardDispatch`) | The cli side. It finds `@venizia/vulcan-board/package.json` from the project, then beside the cli, checks the version equals the cli's, and runs its `bin` with `bun` and the same arguments. It passes SIGINT and SIGTERM on and returns the board's exit code. Not installed, another version or no `dist`: exit 2 with the `bun add` line. The cli never imports this package; `__tests__/events/direction.test.ts` bundles every cli file to hold that. |
| `packages/cli/src/board/api.ts`, `shared.ts`, `store.ts` | What the board may import of the cli: `@venizia/vulcan/board` and `@venizia/vulcan/board/shared` (the page bundles only the second). vulz.db is reached only through `BoardStore`, which reads with `migrate: false` (contract section 3: only the cli migrates the file). |
| `src/entry/cli.ts`, `src/commands/board.command.ts` | The `vulcan-board` bin: `show` (the default) and `serve`, the same flags as before. `serve` loads `src/server/` lazily, so `show` loads no framework. |
| `src/server/` | `serve` on IGNIS: `BoardApplication` (`application.ts`) on 127.0.0.1 with one `BoardController` (`/`, `/stream`, `POST /__vulcan/stop`). The gate (`BoardServer.check`, unchanged) is installed before the framework's own middleware, so every refusal is an empty 403, 404 or 405 with the identity headers, the framework's favicon included. `idleTimeout: 0` keeps a stream open; `shutdownTimeout` is `BoardServe.STOP_MS`. `start` sets the framework logger to `warn`, so stdout holds only the address. The stream is the board's own `ReadableStream` (`BoardServer.send`): the page parses its frames. `watch.ts` is `fs.watch` plus a poll; `open-file.ts` is the `--open` page. |
| `src/page/page.ts`, `src/ui/`, `base/board.html` | The page. `make board-ui` builds `base/board.html` from `src/ui` (preact through the `react` aliases of `tsconfig.json`); a test holds the page to its source. |
| `dist/` | What a project runs. Bun applies the decorators IGNIS needs only under this package's own tsconfig, which it does not read under `node_modules`, so the package ships a bundle (`bun build --splitting --packages external`, the `POST_BUILD` of the Makefile), not its source. |

Gotchas:

- The cli's end-to-end board tests run the built `dist`: run `make build` before them.
- `scripts/checks/check-project-names.ts` lets this package import `@venizia/ignis*` and `@venizia/ardor*`, and nothing else names them; `scripts/checks/__tests__/no-framework-dependency.test.ts` exempts it the same way.
- `scripts/build/pack-smoke-board.ts` (`make smoke-board`) installs cli and board from their tarballs, imports both subpaths, and runs `board show` and `board serve` through the cli.
