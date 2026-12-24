---
title: vulcan event
description: The agent event log of a project, the fields of a line, how long it is kept, and where its commands and hooks are described.
---

# vulcan event

The agent event log is an append-only record of coding-agent activity: sessions, messages, commits, pull requests, and flows. A board or coordinator reads it for short labels, never message bodies.

| Page | Holds |
| --- | --- |
| This page | The log, fields, event types, retention, old day files |
| [Event commands](/references/commands/event/commands) | `event add`, `flow add`/`set`/`show`, `event tail`, `event commit-hook`, `event ship`, flow ID rules |
| [Event hooks](/references/commands/event/hooks) | Hook logging, prompt line, Stop reminder, token usage, commit guard, redaction |

## Turn the hooks on

`vulcan event` requires `project.key` (2 to 8 uppercase letters or digits; see [Event commands](/references/commands/event/commands#vulcan-event-add)). To install automatic hooks, enable them in `.configs/vulcan.config.mts` and run `vulcan project sync`:

```ts
export default {
  board: {
    events: { hooks: { use: true } },
  },
};
```

Without this setting, `sync` installs no event hooks and nothing writes automatically. See [board.events](/references/configuration/board#board-events) for all config keys.

## The log

Each event is one JSON object row in `.agents/local/vulz.db` (SQLite, WAL mode), which git ignores. Each line is a single write (max 64 KB), so concurrent sessions do not corrupt rows. Older day files in `.agents/local/events/` are no longer read or written at runtime, and `vulcan project clean` never removes them (see [Old day files](#old-day-files)).

```json
{"id":"01a28ea0-cf81-739f-9c3e-8fdb1c8b468a","ts":"2026-11-03T09:30:12.431Z","project":"ACME","flowId":"VULZ-ACME-12","actor":"pnt-vulcan-1","type":"commit","summary":"fixed the lock age","ref":"28592dd","source":"cli"}
```

| Field | On | Holds |
| --- | --- | --- |
| `id` | every line | UUIDv7 (36 chars), time-sortable |
| `ts` | every line | ISO 8601 UTC timestamp |
| `project` | every line | `project.key` |
| `flowId` | flow lines | `VULZ-<key>-<number>` (or legacy `F-<number>`) |
| `actor` | every line | Session name (max 80 chars) |
| `type` | every line | Event kind; see [The types](#the-types) |
| `summary` | every line | One line (max 200 chars); on `flow`, the title |
| `ref` | optional | Commit SHA, PR, `to:<recipient>`, or `from:<sender>` (max 120 chars; no folders) |
| `source` | every line | `claude-hook`, `antigravity-hook`, `omp-hook`, `git-hook`, `cli`, `shipper` |
| `status` | `decision` | `approve`, `park`, or `reject` |
| `model` | hook `session-start` | Session model name (max 80 chars) |
| `notification` | legacy `needs-owner` | `permission_prompt`, `idle_prompt`, or `elicitation_dialog` (others dropped on read) |
| `usage`, `mark` | `usage` | Token counts and transcript read position; see [Token usage](/references/commands/event/hooks#token-usage) |
| `queue` | `queue` | Ordered flow IDs; newest line wins |

Earlier omp and Antigravity hook lines record `source: "claude-hook"` and keep that value.

Additional fields on `flow` lines:

| Field | Holds |
| --- | --- |
| `why`, `next` | One line each, max 200 chars |
| `context` | What it is, what is done, what is left; max 600 chars |
| `steps`, `checks` | Lists of `{ text, done, n }`, max 30 items of 200 chars each |
| `used` | Highest step or check number assigned |
| `apps` | Module/app names, max 12 items of 40 chars each |
| `due` | `YYYY-MM-DD` |
| `said` | Stated state, `by`, and `at`; newest `at` wins |
| `removed` | Steps and checks removed by this line |
| `session` | Writer's session ID |
| `order` | Legacy flows only: work-order place until the first `queue` line |

A `flow` line carrying `steps` replaces the entire list. One without `steps` keeps the previous list, so title-only updates never erase it.

### The types

| Type | Written by |
| --- | --- |
| `session-start`, `subagent-start`, `subagent-stop`, `msg-sent`, `commit`, `pr` | Hooks and `event add` |
| `usage` | Hooks (`event add` accepts it with no counts) |
| `msg-received` | `event add` only (no hook writes it) |
| `needs-owner`, `decision`, `deploy` | `event add` |
| `flow` | `flow add` and `flow set` |
| `queue` | `flow set` only |
| `flow-alias` | Store only (when a flow is given another ID) |
| `rules-shown`, `rules-read` | Hooks only; `event add` refuses them |
| `session-stop`, `tool-tick` | Legacy read-only; no longer written |

`event add` accepts 14 types (all except `queue`, `flow-alias`, `rules-shown`, and `rules-read`).

Readers re-clean all free-text fields (`summary`, `why`, `context`, `next`, `ref`, `model`, `session`, item/app texts, and names inside `usage`, `mark`, `said`) with the same rules as writers: one line, secret-shaped tokens replaced with `[redacted]` ([What is never stored](/references/commands/event/hooks#what-is-never-stored)), and length caps applied.

### How much is kept

Retention runs during daily automatic cleanup at session start and on `vulcan project clean --events`, whenever `board.events.hooks.use` is on or a limit is set. Rows are removed oldest first past either limit:

- `maxAge`: `{ value: 30, unit: 'day' }` default.
- `maxSize`: `{ value: 50, unit: 'megabyte' }` default (live database pages in use, not disk file size). Unlike an ingest server's `maxSize` (which limits incoming line bytes), this bounds the local database.

Never removed: `flow-alias` rows, the newest `queue` row, each flow's state-bearing row (so late lines cannot reopen finished or dropped flows), and each open flow's newest `flow` row. These rows are excluded from the `maxSize` target, so the database can exceed `maxSize` by what they hold.

Deletes run in chunks of up to 500 rows or 2 MB, then shrink the file. Because size estimation includes index share per row, a single run may finish slightly above `maxSize`. When live data exceeds twice `maxSize`, retention enters capped mode (deleting unacknowledged rows past active transport cursors, recording `ship_loss`, and logging a `needs-owner` warning that `vulcan event ship <name> --backfill` cannot recover them) and `vulcan project doctor` warns ([events-size](/references/commands/doctor/runtime-checks#events-size)). A damaged or newer-format database fails [events-store](/references/commands/doctor/runtime-checks#events-store).

### Old day files

Legacy day files in `.agents/local/events/` are not imported automatically. To re-import a line into `vulz.db`:

```sh
sqlite3 .agents/local/vulz.db "insert into event (line) values ('<one JSON line>')"
```

Before inserting, ensure `ts` is present, add `project` and `actor`, rename `kind` to `type`, and set `id` to 8-64 chars of letters, digits, or `-` with a unique `(project, id)` pair. Rows over 64 KB or breaking these checks are refused. **Do not insert `usage` lines** or the usage cursor will double-count them.

`vulcan project sync` reads legacy `*.jsonl` day files and `.flow-ids/` once to seed the `vulz.db` flow counter. Delete `*.jsonl` only after `sync` has run, or flow numbering restarts at 1. **Keep `.flow-ids/`**: new flows still write claims there. Projects migrating from `board.events.dir` should copy `<dir>/.flow-ids` into `.agents/local/events/` before removing that key.

## See also

- [Event commands](/references/commands/event/commands)
- [Event hooks](/references/commands/event/hooks)
- [vulcan board show](/references/commands/board)
