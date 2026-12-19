---
title: Atlas MCP server
description: Start and configure the atlas MCP server, read cold-start and refresh behavior, inspect tools, and pull external sources.
---

# Atlas MCP server

This page is the reference for running the atlas MCP server, configuring its flags and environment variables, inspecting its tools, and pulling external sources. Read it when you register atlas with an MCP client, debug a slow or failed source, or tune background refreshes.

## Starting the server

To register atlas with an MCP client, add the `atlas` server entry to `.mcp.json`:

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

### A cold start responds at once

The server responds to `initialize` and `tools/list` as soon as it starts, whether or not any source is cached. It reads your project first, then fetches and indexes each remote source in a background child process.

- **A source joins when ready.** At most as many sources build at once as you have CPU cores, fewer when free memory is short (each build assumes 640 MiB), and always at least one.
- **A source serves its last good index at once.**
  - The server records each built source in `.agents/local/cache/atlas/status.json`.
  - On the next start, it responds from that index immediately while a child process checks the remote.
  - When the child finishes, the fresh index replaces the old one in place.
  - A recorded source is never marked as still indexing for calls that wait.
  - If the remote is down, the server keeps the last good index and records the refresh error in `notServed`.
  - An older index is reused only when it matches the same source, uses this atlas index format, and matches the installed version pin.
  - After an upgrade of a package or atlas, the source builds fresh.
  - `migrate` and `tools` always wait for the fresh build.
- **A call waits, then reports what it omitted.**
  - `search`, `get`, `symbol`, `version`, `changes`, and `migrate` wait up to 20 seconds for sources still indexing, then return results from the ones that are ready.
  - A call that names a `source` waits only for that source.
  - When any source is not ready, failed, or stale, the response includes `notServed`:
    - `ready`: `{ count, total }` ready sources, counting your project on both sides.
    - `building`: elapsed and usual duration (`{ value, unit }` in seconds) for each building source.
    - `stale`: sources served from an older commit or tag while refreshing, or whose refresh failed.
    - `failed`: sources that failed with their reason.
    - `retryIn`: `{ value, unit }` in seconds based on the longest remaining expected time (30 seconds when none was recorded, at least 5). Omitted when `building` is empty.
  - A failed source never stops other sources or the server.
  - `presets` needs no source and never waits.
- **`instructions` is a snapshot.** It lists a source that is still indexing as `INDEXING`. Because a client reads it once, rely on `notServed` in tool responses.
- **Check health with `vulcan atlas status` and `vulcan project doctor`.**
  - `vulcan atlas status` prints the declared sources, the last recorded state for each, and each declared `@venizia/*` package copy.
  - `status` exits `1` only for `failed` (never served) or `hung` (building for over 10 minutes in a live server). `refresh-failed` and `abandoned` do not fail the exit code.
  - `vulcan project doctor` warns about those states and failed refreshes.
  - A server started with `--cache-dir` writes `.agents/local/atlas-cache-base` so both commands locate its record.

### Options

| Option | Type | Default | Meaning |
|---|---|---|---|
| `--root <dir>` | Path | Working directory | Root directory of the project to serve |
| `--source <owner/repo>@<ref>` | String | None | External repository to fetch and serve |
| `--cache-dir <dir>` | Path | `.agents/local/cache` under root | Where atlas stores fetched sources and cache |
| `--no-prebuilt` | Flag | Off | Disable prebuilt index downloads; build every source locally |

Pin `--root .` in `.mcp.json` so atlas finds your manifest even if an editor launches from a subdirectory. Atlas looks for manifests in this order: `.agents/atlas.manifest.json`, legacy `.agents/vulcan.manifest.json` (older releases and sources), and `.agents/local/vulcan.manifest.json` (your own project only).

`--source` accepts both `--source <value>` and `--source=<value>`, as well as git URLs in place of `owner/repo`. Without `@<ref>`, it defaults to `develop`. The source name is derived from the repository basename with any trailing `.git` removed.

Atlas uses a git partial clone and sparse checkout under `.agents/local/cache/atlas/v1/` (gitignored). A relative `--cache-dir` resolves against the project root.

`--no-prebuilt` is accepted on `mcp`, `tools`, `pull`, and `migrate plan`. You can also disable prebuilt downloads by setting `knowledge.atlas.prebuilt: false` in config (written as `atlas.prebuilt: false` in the manifest).

### Env variables

| Variable | Type | Default | Meaning |
|---|---|---|---|
| `VULCAN_ATLAS_CALL_WAIT_SECONDS` | Number >= 0 | `20` | Seconds a tool call waits for indexing sources (`0` returns immediately) |
| `VULCAN_ATLAS_INDEX_JOBS` | Integer > 0 | Cores, capped by free memory | Maximum background source builds running at once |
| `VULCAN_ATLAS_INDEX_TIMEOUT_SECONDS` | Number > 0 | `600` | Seconds before a source build is stopped and marked failed |
| `VULCAN_ATLAS_REFRESH_SECONDS` | Number >= 0 | `300` | Seconds between background refresh checks (`0` turns refresh off) |

`VULCAN_ATLAS_CALL_WAIT_SECONDS` accepts `0`; negative, empty, or invalid values use `20`. `VULCAN_ATLAS_INDEX_TIMEOUT_SECONDS` requires a value greater than `0`; `0`, empty, or invalid values use `600`. `VULCAN_ATLAS_INDEX_JOBS` requires a positive integer. `VULCAN_ATLAS_REFRESH_SECONDS` falls back to `300` on negative, empty, or invalid values.

### Terminal versus client execution

The usage shortcut applies only with no arguments and stdin attached to a TTY. Running `vulcan atlas` with no arguments prints usage and exits with code `0`.

Flags `--help` and `-h` also print usage and exit with code `0`. Running `vulcan atlas --root .` at a terminal starts the server because arguments are present. When an MCP client launches atlas with stdin piped, atlas starts the MCP server over stdio and responds to JSON-RPC requests.

### The nothing to serve error

Atlas ships code only and includes no built-in documentation corpus. If you start atlas outside a VULCAN project without `--source`, it exits with code `2`:

```text
$ bun node_modules/.bin/vulcan atlas tools
vulcan-atlas: nothing to serve at /tmp/wiki-empty - run in a project (`vulcan project sync` writes .agents/atlas.manifest.json), or pass --source <owner/repo>@<ref>
usage: vulcan-atlas [mcp] [--root <dir>] [--source <owner/repo>@<ref>]... [--cache-dir <dir>] | pull [--source <name>] [--cache-dir <dir>] [--no-prebuilt] [--warm] | index --out <dir> [--key-env <name>] [--repo <owner/name>] [--root <dir>] | index keygen | index publish [--key-env <name>] | tools [--root <dir>] | status [--root <dir>] | <surface|api|symbols|releases|changelogs check|changelogs notes> | migrate plan [--package <name>] [--from <version>] --to <version|latest|next> [--app <dir>] [--format md|json] [--verbose] [--root <dir>] [--source <owner/repo>@<ref>]... [--cache-dir <dir>] [--no-prebuilt] | migrate apply [--package <name>] [--from <version>] --to <version|latest|next> [--app <dir>] [--force] | help
```

To resolve this error, run atlas inside a VULCAN project or pass `--source`.

## Tools

To inspect the tools the server offers without an MCP client, run `vulcan atlas tools`:

```text
$ bun node_modules/.bin/vulcan atlas tools
search   When the user asks how something works in my-product and ignis, how to build something in it, or about this project's conventions, search here before you answer from memory
get      After `search`, read the hit here before you rely on it
symbol   Before you import or call an export of my-product and ignis, get its real signature, import path and source line here instead of recalling it
version  When a version, an upgrade or an installed @venizia/* package comes up in my-product and ignis, check here
changes  When the user asks what changed, what a release added or what breaks on upgrade in my-product and ignis, list the entries here
migrate  When the user asks what to change to upgrade or roll back a @venizia/* package, or how to move an app between two versions of my-product and ignis, plan it here before you answer
presets  When you are asked to create a new app or package in my-product and ignis, ask here which preset and which exact command to use before you write any file
```

For what `symbol` returns, including its `declaration` field, see the [atlas tools reference](/references/atlas/tools#symbol).

Each description opens with when to call the tool and names the projects the server holds. The text is rendered from the config when the server starts. The command prints only the first sentence of each description; an MCP client receives the full text.

### What the server tells the agent

An agent that is not told when to use atlas guesses from memory. The server sends two generated texts built from your project config:

- **`instructions`**, returned by `initialize`, which a client can add to the agent context.
- **The tool descriptions** above.

This example shows the start of the `instructions` text for a project:

```text
Atlas holds the real code and docs of my-product (this repository) and ignis. Do not answer facts about my-product and ignis from memory when atlas can answer them: call `symbol` for each export before you write code that imports their packages (`@venizia/*`, `api`), `search` then `get` when the user asks how something works or which convention applies, `version` or `changes` for a release or an upgrade, `presets` before you create an app or package.

Before you answer how to build something in my-product and ignis (a feature, a controller, a service, a repository, a datasource) or how a convention is organised, call `search` and read the hits with `get`; do not answer from the files you happen to open. A plan never says "check atlas" for a step you have not done: call it first.

Skills: a request matches one, load it before you answer. A workflow question counts.
- `vulz-build`: the user asks to build, add or implement something, asks how a feature would be built here
- `vulz-docs`: the user asks to update the wiki or the docs, document a change or a feature, refresh a page
```

The `instructions` text contains:

- A first paragraph naming the corpora, the rule not to guess from memory, and the four triggers in at most 512 characters (up to four sources named).
- A second paragraph stating that how-to-build questions must call `search` first, and that a plan never says "check atlas" for an unfinished step.
- A third section listing the project skills, one line each with its `Use when` trigger (trimmed at about 110 characters), instructing the agent to load a matching skill first.

Skill lines are read from disk on each client connect from the shipped skills in `node_modules/@venizia/vulcan/base/skills` and your own skills in `.agents/skills`. A project skill whose name matches a shipped skill is omitted.

- Adding, renaming, or deleting a skill takes effect on the next connect.
- Nothing needs to be written by hand and `AGENTS.md` does not grow.
- Start each skill's `description` with what it does, then a `Use when ...` sentence.
- `vulcan project doctor` warns, without failing, about a skill missing that sentence.

Lines after the skills describe how each source was reached, naming any source that is offline or unavailable. `vulcan project sync` also writes an Atlas block into `AGENTS.md` reflecting rule `V-P00-002` ([Rules](/references/rules)).

For tool arguments and reply schemas, see the [atlas tools reference](/references/atlas/tools).

## Why atlas shows develop

`develop` is the ref a source is configured with, not always the ref its docs are read at. Atlas reads a remote source's docs at the release tag your project has installed. It falls back to the configured ref when no release is installed, when the installed version has no release tag or the tag cannot be fetched, or when the source sets `pin: 'ref'`.

- The start line of an indexing source says whether docs are read at your installed release or the ref. A client reads that line once for the session.
- `vulcan atlas status` names the ref the last build read.
- The `version` tool reports how each source was pinned and why.

## Status

Run `vulcan atlas status` (`--root <dir>` and `--cache-dir <dir>` accepted) to see what atlas reads from disk. It lists declared sources with the ref from the last build, recorded build status, and each declared `@venizia/*` package copy (highlighting mismatched versions).

```text
$ bun node_modules/.bin/vulcan atlas status
atlas status for /path/to/project

Sources:
- ignis: VENIZIA-AI/ignis@ignis-v0.4.0

What the last server run recorded for each source (`building`, `ready` or `failed`):
- ignis: ready for 12 s; a build usually takes about 8 s

The @venizia/* packages this project declares, and the copy atlas reads of each (the first found, nearest the root):
- @venizia/ignis 0.4.0 at node_modules/@venizia/ignis
```

Because `status` reads only the disk, a ref stays at its old value after an update until a server checks again.

## Pull

Run `vulcan atlas pull` to fetch external sources declared in the manifest plus any `--source` arguments. Sources come only from the manifest and `--source`; no user-level file is read.

```text
$ bun node_modules/.bin/vulcan atlas pull
pull: ignis 1a2b3c4d (fresh)
```

Repository-mode sources print nothing because atlas reads project files directly.

| Flag | Type | Default | Meaning |
|---|---|---|---|
| `--root <dir>` | Path | Working directory | Root directory of the project |
| `--source <name\|spec>` | String | None | Declared source name (space-separated `--source <name>`) or spec containing `/` |
| `--only <name>` | String | None | Select one declared source by name (separate from `--source`) |
| `--cache-dir <dir>` | Path | `.agents/local/cache` under root | Cache directory to write into |
| `--warm` | Flag | Off | Fetch and index only what the cache lacks |
| `--no-prebuilt` | Flag | Off | Skip prebuilt downloads and build locally |
| `--json` | Flag | Off | Print the resolved remote source as one JSON line |

The server itself runs `pull --warm --json --only <name>` inside a child process for each background build. For caching and source configuration details, see the [atlas sources reference](/references/atlas/sources).

## Staying current while the server runs

An MCP server lives as long as its agent session, often for days. While running, it checks again when a tool is called and the refresh interval has passed. The check runs in the background, so no tool call waits for it.

- **A remote source** re-checks its ref (`git ls-remote`, as on start). A moved ref is pulled and replaces the index, release table, and symbols; a newly pushed release tag refreshes only the release table. `version` and `changes` then report releases shipped after the session started.
- **Your project** recomputes its release table when `HEAD` or a tag changes. Its search index already follows local files.
- **A failure keeps what was served.** An offline machine or unreachable remote keeps the cached source and logs one line to stderr.

Set `VULCAN_ATLAS_REFRESH_SECONDS` to change the interval in seconds (default `300`, `0` disables refresh). The `instructions` text sent at startup is not rewritten, so ask `version` for current releases. Running `vulcan atlas pull` refreshes the cache manually, and a running server picks it up on the next check.
