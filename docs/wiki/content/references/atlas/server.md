---
title: Atlas MCP server
description: Start and configure the atlas MCP server, read cold-start and refresh behavior, inspect status, and pull external sources.
---

# Atlas MCP server

Register atlas with an MCP client, inspect cold starts and background refreshes, check `status`, and pull external sources.

## Starting the server

Add the `atlas` entry to `.mcp.json`:

```json
{
  "mcpServers": {
    "atlas": {
      "command": "bun",
      "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."]
    }
  }
}
```

Pin `--root .` so atlas finds your manifest even if an editor launches from a subdirectory. For manifest search order, see [What atlas reads](/references/atlas/#what-atlas-reads).

### Options

| Option | Type | Default | Meaning |
|---|---|---|---|
| `--root <dir>` | Path | Working directory | Project root to serve |
| `--source <owner/repo>@<ref>` | String | None | External repository to fetch (also accepts `--source=<value>` and git URLs) |
| `--cache-dir <dir>` | Path | `.agents/local/cache` under root | Cache folder (relative paths resolve against project root) |
| `--no-prebuilt` | Flag | Off | Skip prebuilt index downloads and build every source locally |

Without `@<ref>`, `--source` defaults to `develop` and derives the source name from the repository basename without `.git`.

### Terminal versus client execution

With no arguments and stdin attached to a TTY, `vulcan atlas` prints usage and exits `0` (`--help` and `-h` do the same).
With arguments or piped stdin, it starts the MCP server over stdio.

atlas ships code only. Started outside a project without `--source`, it prints `vulcan-atlas: nothing to serve at <dir>` and exits `2`.

## Cold start and health

The server responds to `initialize` and `tools/list` immediately. It reads your project first, then fetches and indexes each remote source in a background child process.

- **Concurrency:** up to your CPU core count, lowered when free memory is short (each build assumes `640 MiB`), and always at least `1`.
- **Last good index:** each built source is recorded in `.agents/local/cache/atlas/status.json`. On the next start, atlas serves that index immediately while checking the remote in the background, swapping the fresh index in place when ready. An older index is reused only when it matches the same source, index format, and installed version pin; upgrades rebuild fresh. `migrate` and `tools` always wait for the fresh build.
- **Call wait:** `search`, `get`, `symbol`, `version`, `changes`, and `migrate` wait up to `20 s` for indexing sources (`source` waits only for that source). `presets` never waits. A failed source never stops other sources or the server.
- **`notServed` notice:** omitted, stale, or failed sources appear in tool responses with `ready` (`{ count, total }`, counting your project on both sides), `building` (`elapsed` and `expected` as `{ value, unit }` in seconds), `stale` (older commit or tag, plus refresh error if any), `failed` (with reason), and `retryIn` (`{ value, unit }` in seconds, default `30`, min `5`; omitted when `building` is empty).
- **`instructions` is a snapshot:** a client reads it once at connect, so rely on `notServed` for live readiness.

When started with `--cache-dir`, the server writes `.agents/local/atlas-cache-base` so `status` and `vulcan project doctor` find its record.

## What the server tells the agent

`vulcan atlas tools` prints the first sentence of each tool description generated from your config. An MCP client receives the full text plus `instructions` from `initialize`:

- A paragraph (at most `512` characters, naming up to four sources) telling the agent to call `symbol`, `search`/`get`, `version`/`changes`, and `presets` instead of answering from memory.
- A paragraph stating that how-to-build questions must call `search` first and plans never defer unfinished atlas lookups.
- One line per skill read fresh on connect from `node_modules/@venizia/vulcan/base/skills` and `.agents/skills` (project skills with a shipped name are omitted). Start each skill's `description` with what it does, then a `Use when ...` sentence; `vulcan project doctor` warns when missing.

Lines after the skills report each source's mode and any offline or unavailable source. `vulcan project sync` also writes an Atlas block into `AGENTS.md` reflecting rule `V-P00-002` ([Rules](/references/rules)).

## Why atlas shows develop

`develop` is the configured ref, not always the ref served. By default (`pin: 'installed'`), atlas reads docs at your installed release tag and falls back to `ref` only when no release matches or `pin: 'ref'` is set. See [Which version of the docs](/references/atlas/sources#which-version-of-the-docs).

## Status

`vulcan atlas status` (`--root <dir>`, `--cache-dir <dir>`) reads disk only. It lists declared sources with their last built ref, recorded build state, and each declared `@venizia/*` package copy (warning when versions differ).

| Exit code | Meaning |
|---|---|
| `0` | Healthy, or only `refresh-failed` / `abandoned` |
| `1` | Any source is `failed` (never served) or `hung` (building over `10` minutes in a live server) |

`vulcan project doctor` warns about all four states. Because `status` reads disk only, refs remain at their old value until a server re-checks.

## Pull

`vulcan atlas pull` fetches declared external sources plus any `--source` arguments (never reading user-level config). Repository-mode sources print nothing.

| Flag | Type | Default | Meaning |
|---|---|---|---|
| `--root <dir>` | Path | Working directory | Project root |
| `--source <name\|spec>` | String | None | Declared source name (space-separated) or spec containing `/` |
| `--only <name>` | String | None | Select one declared source by name |
| `--cache-dir <dir>` | Path | `.agents/local/cache` under root | Cache directory |
| `--warm` | Flag | Off | Fetch and index only what the cache lacks |
| `--no-prebuilt` | Flag | Off | Skip prebuilt downloads and build locally |
| `--json` | Flag | Off | Print the resolved remote source as one JSON line |

The server runs `pull --warm --json --only <name>` in a child process for each background build. For exit codes, cache layout, and authentication, see [atlas sources](/references/atlas/sources).

## Staying current while the server runs

When a tool is called after the refresh interval has passed, the server checks remotes in the background without blocking the call:

- A moved ref replaces the index, release table, and symbols. A new release tag refreshes only the release table.
- For your project, the release table recomputes when `HEAD` or a tag changes.
- A failed check keeps the last served index and logs one line to stderr.

| Variable | Type | Default | Meaning |
|---|---|---|---|
| `VULCAN_ATLAS_CALL_WAIT_SECONDS` | Number `>= 0` | `20` | Seconds a tool call waits for indexing sources (`0` returns immediately) |
| `VULCAN_ATLAS_INDEX_JOBS` | Integer `> 0` | Cores, capped by free memory | Maximum background source builds running at once |
| `VULCAN_ATLAS_INDEX_TIMEOUT_SECONDS` | Number `> 0` | `600` | Seconds before a source build is stopped and marked failed |
| `VULCAN_ATLAS_REFRESH_SECONDS` | Number `>= 0` | `300` | Seconds between background refresh checks (`0` disables refresh) |

Negative, empty, or invalid values fall back to the defaults (`0` is accepted for `CALL_WAIT` and `REFRESH`, not `INDEX_TIMEOUT`). `instructions` is not rewritten after startup; call `version` for current releases.

## See also

- [atlas tools](/references/atlas/tools)
- [atlas sources](/references/atlas/sources)
