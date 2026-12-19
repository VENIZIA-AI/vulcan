---
title: board configuration
description: Reference for board.page, board.provider, board.events, and board.events.transports.
difficulty: intermediate
---

# board configuration

The `board` group configures [`vulcan board show`](/references/commands/board), the code host provider, the event log, and log transports. Leave any key unset to use its default.
Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## board.page

`board.page` controls what [`vulcan board show`](/references/commands/board) renders on its page.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `owner` | `string` | `git config user.name`, else `Owner` | Person an ask waits on |
| `title` | `string` | `<project name> Board` | Name in the header and browser tab |
| `logo` | `string` | none | Path inside the project to an `.svg` file |
| `hostname` | `string` | `'vulz-board.venizia.ai.localhost'` | Hostname for `vulcan board serve` |
| `agents` | `Record<string, Face \| { shape?, lane?, role? }>` | `{}` | Agents listed on the board |

- `logo` must end in `.svg` (case-insensitive), cannot start with `/`, and cannot contain a `..` path segment. The board refuses a symlink whose target lies outside the project, a non-regular file, a file over 100 KiB (`102,400` bytes), or a file that does not match `/<svg[\s>]/i` in its first 2,000 bytes.
- `hostname` must be lowercase and end in `.localhost`. See [vulcan board show](/references/commands/board).
- `agents`: each record key must be at least 1 character. `Face` is `'bun' | 'flame' | 'ember' | 'rock' | 'banana'`, and `shape` is a `Face`.
- `lane` must be at least 1 character and name another listed agent that has no `lane` of its own. It cannot name itself.
- `role` is trimmed and must be 1 to 60 characters. Every agent gets a card, and listed agents appear first in order.

`vulcan project sync` writes `board.page` to the manifest only when you set a field.

Example `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  board: {
    page: {
      owner: 'Ana',
      title: 'Acme Shop Board',
      logo: '.configs/board-logo.svg',
    },
  },
} satisfies VulcanConfigType;
```

## board.provider

`board.provider` selects the code host that [`vulcan board show`](/references/commands/board) reads pull requests, checks, and commits from. GitHub via `gh` is the default.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `type` | `'github' \| 'gitlab'` | `'github'` | `github` uses `gh`; `gitlab` uses `glab` |
| `host` | `string` | `'gitlab.com'` | GitLab host name with optional port |

With `gitlab`, the board reads merge requests, approvals, pipelines with jobs, and default-branch commits. `host` accepts bare host names such as `git.example.com` or `git.example.com:8443`. Schemes, paths, credentials, and spaces are refused. Setting `host` with `type: 'github'` is also refused.

`vulcan project sync` writes `board.provider` to the manifest only when `type` is `'gitlab'`. `glab` manages sign-in. VULCAN stores no token and sends only GET requests.

Example `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  board: {
    provider: { type: 'gitlab', host: 'git.example.com' },
  },
} satisfies VulcanConfigType;
```

## board.events

`board.events` configures the agent event log ([vulcan event](/references/commands/event/)). It is off until you turn it on.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `hooks.use` | `boolean` | `false` | Install event-log hooks for Claude Code, Antigravity, and omp |
| `maxSize` | `{ value, unit }` | `{ value: 50, unit: 'megabyte' }` | Maximum event database size |
| `maxAge` | `{ value, unit }` | `{ value: 30, unit: 'day' }` | Maximum row age (at least 1 day) |
| `postCommit.use` | `boolean` | `false` | Install git `post-commit` hook for shell commits |

- `maxSize`: `value` is zero or more; `unit` is `byte`, `kilobyte`, `megabyte`, `gigabyte`, or `terabyte`. Strings such as `'50MB'` are refused.
- `maxAge`: `unit` is `millisecond`, `second`, `minute`, `hour`, or `day`.
- `postCommit.use`: not enforced by the schema, and `vulcan project sync` still installs the hook, but it logs nothing unless `hooks.use` is `true` (synced as `log` in the manifest). See [vulcan event commit-hook](/references/commands/event/commands#vulcan-event-commit-hook).

`vulcan event add` and `vulcan event tail` work regardless of `hooks.use`. The size and age limits apply when `hooks.use` is `true` or when you set either limit.

Past either limit, rows are pruned oldest first:

- First rows older than `maxAge`.
- Then oldest rows until the database fits within `maxSize`.

Every `flow-alias` row, the newest `queue` row per project, and for each flow the `flow` row that states where it is (a closing `done` or `dropped` statement stays forever) plus the newest `flow` row of each open flow are kept. "Newest" is ordered by the timestamp in the row (`ts` then `id`), and aliases are grouped under one flow ID. `vulcan project doctor` warns when live data minus kept rows exceeds twice `maxSize`.

`vulcan project sync` writes the block to the manifest only when `hooks.use` is `true` or a limit is set. The manifest stores `hooks.use` under its own `log` key; `log` is not valid in the config file.

Example `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  board: {
    events: {
      hooks: { use: true },
      maxSize: { value: 200, unit: 'megabyte' },
    },
  },
} satisfies VulcanConfigType;
```

### board.events.transports

A list of up to 8 destinations that also receive event log entries. Each entry is `{ name, type, use }`. When `use` is `false`, no other field is allowed.

An entry sends from a machine only when `.agents/local/profile.json` on that machine has an entry with the same `name` and `type` and `use: true`. Secrets and `parent` database paths live only in `.agents/local/profile.json`, never in the tracked config.

| `type` | Default | Sends to | Fields when `use` is `true` |
| --- | --- | --- | --- |
| `parent` | none | Another project's `vulz.db` | None |
| `http` | none | An `https://` URL | `url`; optional `tls`, `batch`, `timeout`, `allocate` |
| `tcp` | none | A TCP server | `host`, `port`; optional `tls`, `batch`, `timeout` |
| `udp` | none | A UDP server | `host`, `port`, `family` (`ip4` or `ip6`); optional `rotate`, `window` |

| Field | Default | Meaning |
| --- | --- | --- |
| `name` | required | Unique ID, 1 to 24 chars, `[a-z][a-z0-9-]*`, not `wake` or `all` |
| `url` | required (`http`) | `https://` URL with no user, password, or `#fragment` |
| `host` | required (`tcp`/`udp`) | Host name or IP, max 253 chars, no scheme, port, path, or brackets |
| `port` | required (`tcp`/`udp`) | Integer from `1` to `65535` |
| `family` | required (`udp`) | `'ip4'` or `'ip6'`; IP literal in `host` must match |
| `tls` | `{}` | Optional `ca.file` and `pins` |
| `batch` | `{ events: 200, bytes: 262144 }` | Maximum batch size per request |
| `timeout` | `{ value: 10, unit: 'second' }` | Request timeout, `1` to `120` seconds |
| `allocate` | `{ use: false }` | Flow number allocator on at most one `http` entry |
| `rotate` | `10` min or `100000` packets | `udp` session key renewal thresholds |
| `window` | `32` | `udp` batches in flight, integer `1` to `64` |

Validation details:

- `tls.ca.file` must be a relative path inside the project with no leading `/`, `..`, backslash, or empty segment.
- `tls.pins` takes 1 to 4 entries, each 64 lowercase hex characters (SHA-256 of the leaf certificate SPKI DER).
- `batch.events` is an integer from `1` to `1000`. `batch.bytes` is an integer from `1024` to `786432`.
- `rotate.interval` is a duration of at least 1 minute. `rotate.packets` is an integer from `1000` to `2147483648`.
- `udp` refuses `serverKey` in the tracked config; place it in `.agents/local/profile.json`.
- Duplicate destination check refuses two enabled entries of the same type pointing to the same destination (`http` by origin and path without trailing slash; `tcp` and `udp` by lowercased `host:port`).
- An `http` URL query string is part of the destination; do not put secrets in it.

[`vulcan project doctor`](/references/commands/doctor/runtime-checks#transports) validates the config against `.agents/local/profile.json`.

### Removed keys

These keys are refused when the config loads:

| Removed key | Replacement or action |
| --- | --- |
| `board.events.log` | Use `hooks: { use: <value> }` or run `vulcan config codemod events-use . --write` |
| `board.events.dir` | Delete key; database is `.agents/local/vulz.db` |
| `board.events.maxFiles` | Delete key or run `vulcan config codemod events-store . --write` |
| `board.events.maxAgeDays` | Use `maxAge: { value: <n>, unit: 'day' }` or codemod `quantities` |
| `timeoutMs` (on `http`/`tcp`) | Use `timeout: { value: <n>, unit: 'millisecond' }` or codemod `quantities` |
| `rotate.ms` (on `udp`) | Use `rotate.interval: { value: <n>, unit: 'millisecond' }` or codemod `quantities` |

- Before deleting `board.events.dir`, copy `<dir>/.flow-ids` (and any day files you want to archive) into `.agents/local/events/` so flow numbers continue.
- `vulcan config codemod events-store . --write` refuses to edit the file when `board.events.dir` is present or when `maxFiles` uses shorthand syntax.
