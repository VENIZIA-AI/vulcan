---
title: vulcan event
description: The agent event log of a project, the fields of a line, how long it is kept, and where its commands and hooks are described.
---

# vulcan event

The agent event log is an append-only record of what the coding agents of a project did: a session started, a message went out, an agent waits for the owner. A board or a coordinator reads it instead of asking each agent. It holds short labels, never message bodies.

```text
$ bun node_modules/.bin/vulcan event add --type commit --summary "fixed the lock age" --ref 28592dd
01a28ea0-cf81-739f-9c3e-8fdb1c8b468a
$ bun node_modules/.bin/vulcan event tail --since 2026-11-03
2026-11-03T09:30:12.431Z commit        pnt-vulcan-1 - fixed the lock age
```

| Page | Holds |
|---|---|
| This page | The log, the fields of a line, how much is kept, the old day files |
| [Event commands](/references/commands/event/commands) | `event add`, `flow set`, `event tail`, `event commit-hook`, `event ship`, and how a line finds its flow |
| [Event hooks](/references/commands/event/hooks) | What the hooks log, the prompt line, the Stop hook, token usage, the commit guard, what is never stored |

## Turn the hooks on

`vulcan event` needs a `project.key` ([Event commands](/references/commands/event/commands#vulcan-event-add) says how). Only the hooks need a switch. Add the key to `.configs/vulcan.config.mts`, then run `vulcan project sync`:

```ts
export default {
  board: {
    events: { hooks: { use: true } },
  },
};
```

Without the key nothing is installed and nothing is written by itself. `sync` installs the hooks for Claude Code, and for omp and Antigravity when you chose them. The [config reference](/references/configuration/board#board-events) lists every key.

## The log

One row per event, each row one JSON object, in the SQLite database `.agents/local/vulz.db` (WAL mode). The file is under `.agents/local/`, which git ignores. Older versions wrote one file per day in `.agents/local/events/`; nothing reads or writes those files now, and `vulcan project clean` never removes them (see [Old day files](#old-day-files)).

```json
{"id":"01a28ea0-cf81-739f-9c3e-8fdb1c8b468a","ts":"2026-11-03T09:30:12.431Z","project":"ACME","flowId":"VULZ-ACME-12","actor":"pnt-vulcan-1","type":"commit","summary":"fixed the lock age","ref":"28592dd","source":"cli"}
```

| Field | On | Holds |
|---|---|---|
| `id` | every line | A UUID (version 7, 36 characters): it sorts by time and does not repeat across sessions |
| `ts` | every line | ISO 8601, UTC |
| `project` | every line | The project key (`project.key`) |
| `flowId` | a line of a flow | `VULZ-<key>-<number>`, or the older `F-<number>`; absent otherwise |
| `actor` | every line | The session that wrote it, as other sessions address it (at most 80 characters) |
| `type` | every line | The kind of line, see [the types](#the-types) |
| `summary` | every line | One line, at most 200 characters; on a `flow` line the title |
| `ref` | optional | A commit, a PR, `to:<recipient>` or `from:<sender>`; at most 120 characters; no folders in an address |
| `source` | every line | `claude-hook`, `antigravity-hook`, `omp-hook`, `git-hook`, `cli`, `shipper` |
| `status` | a `decision` | `approve`, `park` or `reject` |
| `model` | a `session-start` of a hook | The model of the session |
| `notification` | a `needs-owner` of an earlier hook | `permission_prompt`, `idle_prompt` or `elicitation_dialog`; any other value is dropped on read |
| `usage`, `mark` | a `usage` line | The token counts, and where the transcript was read to: [Token usage](/references/commands/event/hooks#token-usage) |
| `queue` | a `queue` line | The flow ids in their work order; the newest line holds |

A line written by an omp or Antigravity hook before this change says `claude-hook`: the source did not tell the agents apart, and those lines keep it.

A `flow` line has more fields:

| Field | Holds |
|---|---|
| `why` | Why the flow exists; one line, at most 200 characters |
| `context` | What it is, what is done and what is left; one line, at most 600 characters |
| `next` | The next step and who does it; at most 200 characters |
| `steps`, `checks` | Lists of `{ "text", "done", "n" }`, at most 30 items of 200 characters each: what is to be done, and what must hold |
| `used` | The highest step or check number given |
| `apps` | The apps or modules it touches; at most 12 names of 40 characters |
| `due` | The day it is due, `YYYY-MM-DD` |
| `said` | The stated state, with who stated it and when; the newest `at` among the flow's lines holds |
| `removed` | The steps and checks this line removed |
| `session` | The id of the session that wrote it |
| `order` | Only a flow of an earlier release: its place in the work order, until the first `queue` line |

A line that carries `steps` restates the whole list. A line with none keeps the list of the newest line before it that has them, so a title-only line never empties it.

### The types

| Type | Written by |
|---|---|
| `session-start`, `subagent-start`, `subagent-stop`, `msg-sent`, `commit`, `pr` | The hooks, and `event add` |
| `usage` | The hooks; `event add` accepts it, but it carries no counts |
| `msg-received` | `event add` only: no hook writes it |
| `needs-owner`, `decision`, `deploy` | `event add` |
| `flow` | `flow add` and `flow set` |
| `queue` | `flow set` only |
| `flow-alias` | The store only, when a flow is given another id |
| `rules-shown`, `rules-read` | The hooks only; `event add` refuses them (see [Event hooks](/references/commands/event/hooks)) |
| `session-stop`, `tool-tick` | Nothing now; they stay valid so a log that holds them is read |

`event add` takes fourteen types: all but `queue`, `flow-alias`, `rules-shown` and `rules-read`.

A reader cleans the free text of every line it reads the way the writer does. That is `summary`, `why`, `context`, `next`, `ref`, `model`, `session`, the texts of the steps, checks and apps, and the names inside `usage`, `mark` and `said`. The cleaning is the same three rules:

- one line
- anything shaped like a secret replaced by `[redacted]`
- the same length caps

So a line written by hand, or by an older version, cannot put a huge string or a token on a board.

Each line is one write, so sessions that write at the same moment do not mix their lines.

### How much is kept

The log does not grow forever. Rows are removed, oldest first, once either limit is passed:

- `maxAge`: 30 days by default, as `{ value: 30, unit: 'day' }`.
- `maxSize`: `{ value: 50, unit: 'megabyte' }` for what the database holds by default (the pages in use, not the file's size on disk).

The removal runs when `board.events.hooks.use` is on, or when you set a limit.

Some rows are never removed:

- the `flow-alias` rows
- the newest `queue` row
- of each flow, the row that states where it is, and for an open flow its newest `flow` row too

The row that finished or dropped a flow stays for good, so a line that arrives late cannot make the flow open again. A flow counts under every id it had.

These rows do not count against `maxSize`: the limit bounds the rest, so the file can be larger than `maxSize` by what they hold, and [events-size](/references/commands/doctor/runtime-checks#events-size) says when they alone pass it. A size cut counts each row at its share of the file, indexes included, so one run can end a little over `maxSize` (more on a database of under a few MB), and later runs take the rest. Rows go in chunks of at most 500 rows or 2 MB, then the file is shrunk.

When the database holds more than twice `maxSize`, the cap is marked active and `vulcan project doctor` warns ([events-size](/references/commands/doctor/runtime-checks#events-size)); a damaged or newer file fails [events-store](/references/commands/doctor/runtime-checks#events-store). The `maxSize` of an [ingest server](/references/commands/board#run-an-ingest-server) is a different limit: it bounds the bytes of the lines it takes in.

The removal happens in the [automatic clean](/guides/core-concepts/the-agents-folder#the-automatic-clean) at session start, and in `vulcan project clean --events`.

### Old day files

The day files of an earlier version stay where they are, in `.agents/local/events/`. The board starts empty on the new database, so the flows and lines they held are not on it, and a flow that was open there is gone. To bring a line back, insert it by hand into the table `event`:

```sh
sqlite3 .agents/local/vulz.db "insert into event (line) values ('<one JSON line>')"
```

The line is the JSON text of the old line with these changes:

- add a `project` (your project key) and an `actor`
- use `type` in place of `kind`
- give an `id` of 8 to 64 characters of letters, digits and `-`; the pair (`project`, `id`) must be new

The database refuses a line that breaks these, or is over 64 KB. Do not insert `usage` lines: the usage cursor would count them twice.

The day files do double duty once. `vulcan project sync` reads them, and the claims in `.flow-ids/`, to make the flow counter in `vulz.db`, so a new flow never gets a number an old flow had. After `sync` has run on this version you may delete the day files (`*.jsonl`). Keep `.flow-ids/`: new flows still write their claim there. Deleting the day files before `sync` restarts the numbers at 1. A project that used `board.events.dir` copies `<dir>/.flow-ids` into `.agents/local/events/` before it removes that key.

The keys are in the [config reference](/references/configuration/board#board-events).

## See also

- [Event commands](/references/commands/event/commands) and [Event hooks](/references/commands/event/hooks)
- [vulcan board show](/references/commands/board): one HTML page of the flows in this log
- [Configuration](/references/configuration/board#board-events): the `events` key
- [The .agents folder](/guides/core-concepts/the-agents-folder): where the log sits and when it goes
- [vulcan project clean](/references/commands/clean): `--events` removes the log
- [vulcan project sync](/references/commands/sync#the-event-hooks): when the hooks are written
- [vulcan project doctor](/references/commands/doctor/runtime-checks#events-store): the database check
