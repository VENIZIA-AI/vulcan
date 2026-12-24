---
title: vulcan board show
description: Render or serve the project event log as flows, or run an ingest server for remote events.
---

# vulcan board show

`vulcan board show` folds the [event log](/references/commands/event/) (`.agents/local/vulz.db`) and optional GitHub/GitLab pull requests into one offline HTML file. Install the board package at the exact version of `@venizia/vulcan`, or `show`/`serve` exit `2`:

```bash
bun add -d --exact @venizia/vulcan-board@<vulcan-version>
```

## Usage

```text
vulcan board show [--out <file>] [--open] [--since <date>] [--repo owner/name]... [--no-github]
vulcan board serve [--port <n>] [--open] [--since <date>] [--repo owner/name]... [--no-github]
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--out <file>` | `.agents/local/reports/board.html` | Output path relative to project (`show` only). |
| `--open` | `false` | Open in browser. |
| `--since <date>` | Last 7 days | Include events and PRs changed since date. |
| `--repo <path>` | Detected from `gh` or `origin` | GitHub `owner/name` or GitLab path. Repeatable. |
| `--no-github` | `false` | Skip GitHub and GitLab. |
| `--port <n>` | `4317` | Listen port for `serve` (`0` picks a free port). |

- `--dir` is removed and exits `2`. Both commands work from subfolders.
- An explicit `--port` fails if busy; without `--port`, `serve` falls back to a free port.
- Exit codes: `0` ok, `1` write or server error, `2` bad input.

## Serve it live

`vulcan board serve` binds to `127.0.0.1` only and pushes updates over `EventSource` when the event log changes. GitHub/GitLab is polled at most once per minute.

- Default URL: `http://vulz-board.venizia.ai.localhost:<port>/?t=<token>` (override via `board.page.hostname`). Falls back to a `127.0.0.1` URL on stderr if the hostname fails.
- Snapshots over 20 MB prompt a manual reload.
- **Auto-start:** set `{ "board": { "serve": { "autoStart": true } } }` in gitignored `.agents/local/profile.json`. `SessionStart` starts `serve --port 4317` when `board.events.hooks.use` is on, logs the token URL to `board-serve.log` in the project tmp folder (`.agents/tmp/` or `common.local.tmp`), strips `.env` and `bunfig.toml`, and trims the environment to `PATH`, `HOME`, `TMPDIR`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `LANG`, and `LC_*`.

> [!WARNING] Local server security
> Every request requires the 128-bit token, a matching `Host` header (`127.0.0.1`, `localhost`, or configured `.localhost`), and same-origin. Responses set strict CSP, `no-store`, and `no-referrer`; max 8 concurrent event streams. Any local process running as your user can still read the log file and stop the server.

## Run an ingest server

`vulcan board ingest` accepts events from [`board.events.transports`](/references/configuration/board#board-events-transports) over `http`, `tcp`, and `udp`. It allocates flow numbers over `http` only.

Owner commands (guards refuse them to agents):

```bash
vulcan board ingest key new --config ingest.json
vulcan board ingest token add --projects ACME,SHOP --config ingest.json
vulcan board ingest serve --config ingest.json
vulcan board ingest token list --config ingest.json
vulcan board ingest token revoke <id> --config ingest.json
```

Pass a plain JSON config file (max 64 KiB, no symlinks, not group/world-writable; use `chmod 600`). Unknown keys and renamed keys (`maxAgeDays`, `maxBytes`, `quotaBytes`) are refused.

| Field | Default | Meaning |
| --- | --- | --- |
| `data` | required | Database folder relative to config file. |
| `http` | required | Local `127.0.0.1` listener (`port`, `base` default `/`). Put a TLS 1.3 proxy in front. |
| `tcp` | omitted | Direct TLS 1.3 listener (`host`, `port`, `certificate`, `key`, optional `clientCa`, `perSource`). |
| `udp` | omitted | Sealed UDP listener (`host`, `port`, `key` from `ingest key new`). |
| `retention` | `use: true`, `90 day`, `2 gigabyte` | Hourly pruning of removable lines. Set `{ "use": false }` to disable. |
| `quota` | `256 megabyte` | Daily per-token upload limit in UTC. Resets on restart; excess returns `429`. |

- `data` refuses group- or world-accessible folders (use mode `700`), the project's `.agents/local` directory itself, and any folder inside a git work tree that git does not ignore (or when `git` is unavailable).
- `tcp` takes PEM files max 1 MiB each; restart after renewing a certificate.
- `retention` always keeps moves, the newest work order, flow state lines, and allocated flow numbers.
- Each token binds to one project copy on first request; another copy gets `403`.
- HTTP enforces 1 MiB batches (max 2 MiB raw body read), 15 s body timeout, 10 s idle timeout, and 64 concurrent reads (8 per token). No access log is kept.

## Flow mapping and limits

- Events join their `flowId` (`VULZ-ACME-12`). Unlinked events show under **Unsorted**; PRs/MRs link via `Flow: <id>` in body or branch name.
- State from [`vulcan flow set`](/references/commands/flow) always wins. **Done** shows the last 7 days; **Dropped** is hidden unless filtered.
- Agent plumbing lines never move a flow. The newest `flow` line's `--title` sets the heading.
- Configure `board.page` (`owner`, `title`, `logo` max 100 KiB `.svg`, `hostname`, `agents`) in [board configuration](/references/configuration/board#board-page), then run `vulcan project sync`.
- Keys in the UI: `/` search, `j`/`k` next/prev flow, `c` copy code, `Esc` close, `?` help.
- Limits: request/design/release/handover stages have no log source; GitHub reads newest 30 PRs (newest run per check); GitLab reads newest 30 MRs/pipelines/commits and jobs only for finished pipelines among the first 10; English and Vietnamese only.
- Not verified: macOS/Windows file watching, Firefox/Safari `EventSource`, and live Codex/Cursor/Antigravity/pi logs.

## See also

- [vulcan event](/references/commands/event/)
- [Board configuration](/references/configuration/board)
- [vulcan project clean](/references/commands/clean)
