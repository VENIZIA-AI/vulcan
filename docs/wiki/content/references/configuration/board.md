---
title: board configuration
description: Reference for board.page, board.provider, board.events, and board.events.transports.
difficulty: intermediate
---

# board configuration

The `board` group configures [`vulcan board show`](/references/commands/board), the code host provider, the event log, and log transports. Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## board.page

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `owner` | `string` | `git config user.name`, else `'Owner'` | Person an ask waits on |
| `title` | `string` | `<project name> Board` | Header and browser tab title |
| `logo` | `string` | none | Project-relative `.svg` path |
| `hostname` | `string` | `'vulz-board.venizia.ai.localhost'` | Lowercase `.localhost` hostname for `vulcan board serve` |
| `agents` | `Record<string, Face \| { shape?, lane?, role? }>` | `{}` | Agents listed first on the board |

- `logo`: ends in `.svg` (case-insensitive), no leading `/`, no `..` segment. Refuses symlinks escaping the project, non-regular files, files over 100 KiB (`102,400` bytes), or files without `/<svg[\s>]/i` in the first 2,000 bytes.
- `agents`: keys are at least 1 char. `Face` is `'bun' | 'flame' | 'ember' | 'rock' | 'banana'`. `lane` must name another listed agent without a `lane` of its own (never itself). `role` is trimmed, 1 to 60 chars.

`vulcan project sync` writes `board.page` to the manifest only when a field is set.

## board.provider

Selects the code host for pull requests/merge requests, checks/pipelines, and commits:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `type` | `'github' \| 'gitlab'` | `'github'` | `github` uses `gh`; `gitlab` uses `glab` |
| `host` | `string` | `'gitlab.com'` | Bare GitLab host with optional `:port` (refused for `github`) |

`host` refuses schemes, paths, credentials, and spaces. `vulcan project sync` writes `board.provider` only when `type` is `'gitlab'`. `glab` manages sign-in; VULCAN stores no token and sends only GET requests.

## board.events {#board-events}

Configures the agent event log ([`vulcan event`](/references/commands/event/)). Off until enabled.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `hooks.use` | `boolean` | `false` | Install event-log hooks for Claude Code, Antigravity, and omp |
| `maxSize` | `{ value, unit }` | `{ value: 50, unit: 'megabyte' }` | Max database size (`value >= 0`; units: `byte` to `terabyte`) |
| `maxAge` | `{ value, unit }` | `{ value: 30, unit: 'day' }` | Max row age (at least 1 day; units: `millisecond` to `day`) |
| `postCommit.use` | `boolean` | `false` | Install git `post-commit` hook for shell commits |

Strings like `'50MB'` are refused for quantities. `postCommit.use` is not schema-gated on `hooks.use`: `vulcan project sync` installs the hook, but it logs nothing unless `hooks.use` is `true` ([`vulcan event commit-hook`](/references/commands/event/commands#vulcan-event-commit-hook)).

`vulcan event add` and `tail` work regardless of `hooks.use`. Past either limit, rows prune oldest first (`maxAge`, then `maxSize`), while keeping every `flow-alias` row, the newest `queue` row per project, each flow's closing `done`/`dropped` row, and the newest `flow` row of each open flow (ordered by `ts`, then `id`, with aliases grouped under one flow ID). Doctor warns when live data minus kept rows exceeds twice `maxSize`.

`vulcan project sync` writes this block only when `hooks.use` is `true` or a limit is set; the manifest stores `hooks.use` under `log` (`log` is refused in the config file).

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  board: {
    provider: { type: 'gitlab', host: 'git.example.com' },
    events: {
      hooks: { use: true },
      maxSize: { value: 200, unit: 'megabyte' },
    },
  },
} satisfies VulcanConfigType;
```

### board.events.transports {#board-events-transports}

Up to 8 named destinations (`{ name, type, use }`). When `use` is `false`, no other field is allowed. An entry ships from a machine only when its `.agents/local/profile.json` also lists the same `name` and `type` with `use: true`. Secrets and `parent` database paths live only in `profile.json`.

| `type` | Destination | Fields when `use` is `true` |
| --- | --- | --- |
| `parent` | Another project's `vulz.db` | None |
| `http` | `https://` URL | `url`; optional `tls`, `batch`, `timeout`, `allocate` |
| `tcp` | TCP server | `host`, `port`; optional `tls`, `batch`, `timeout` |
| `udp` | UDP server | `host`, `port`, `family`; optional `rotate`, `window` |

| Field | Default | Validation / notes |
| --- | --- | --- |
| `name` | required | Unique, 1 to 24 chars, `[a-z][a-z0-9-]*`, not `wake` or `all` |
| `url` | required (`http`) | `https://`, no user, password, or `#fragment` (query is part of destination; keep secrets out) |
| `host` | required (`tcp`/`udp`) | Host name or IP, max 253 chars, no scheme, port, path, or brackets |
| `port` | required (`tcp`/`udp`) | Integer `1` to `65535` |
| `family` | required (`udp`) | `'ip4'` or `'ip6'`; IP literal in `host` must match |
| `tls` | `{}` | `ca.file`: relative project path, no `..`, `\`, or empty segment; `pins`: 1 to 4 64-char lowercase hex SHA-256 SPKI DER hashes |
| `batch` | `{ events: 200, bytes: 262144 }` | `events`: `1` to `1000`; `bytes`: `1024` to `786432` |
| `timeout` | `{ value: 10, unit: 'second' }` | Duration `1` to `120` seconds |
| `allocate` | `{ use: false }` | Flow number allocator on at most one `http` entry |
| `rotate` | `10` min / `100000` packets | `interval` >= 1 min; `packets` `1000` to `2147483648` |
| `window` | `32` | `udp` in-flight batches, integer `1` to `64` |

`udp` refuses `serverKey` in the tracked config (put it in `profile.json`). Enabled entries of the same type cannot share a destination (`http` by origin + path without trailing slash; `tcp`/`udp` by lowercased `host:port`). [`vulcan project doctor`](/references/commands/doctor/runtime-checks#transports) checks config against `profile.json`.

### Removed keys

| Removed key | Replacement / action |
| --- | --- |
| `board.events.log` | `hooks: { use: <value> }` or `vulcan config codemod events-use . --write` |
| `board.events.dir` | Delete; DB is `.agents/local/vulz.db` (copy `<dir>/.flow-ids` into `.agents/local/events/` first) |
| `board.events.maxFiles` | Delete or run `vulcan config codemod events-store . --write` (refused if `dir` is present or shorthand syntax is used) |
| `board.events.maxAgeDays` | `maxAge: { value: <n>, unit: 'day' }` or codemod `quantities` |
| `timeoutMs` (`http`/`tcp`) | `timeout: { value: <n>, unit: 'millisecond' }` or codemod `quantities` |
| `rotate.ms` (`udp`) | `rotate.interval: { value: <n>, unit: 'millisecond' }` or codemod `quantities` |
