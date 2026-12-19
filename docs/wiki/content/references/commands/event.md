---
title: vulcan event
description: The agent event log of a project, the fields of a line, how long it is kept, and where its commands and hooks are described.
---

# vulcan event

The agent event log is an append-only record of what the coding agents of a project did: a session started, a message went out, an agent waits for the owner. A board or a coordinator reads it instead of asking each agent. It holds short labels, never message bodies.

```text
$ bun node_modules/.bin/vulcan event add --type commit --summary "fixed the lock age" --ref 28592dd
0y4k2m9xqa1b2c3d4
$ bun node_modules/.bin/vulcan event tail --since 2026-11-03
2026-11-03T09:30:12.431Z commit        pnt-vulcan-1 VULZ-ACME-12 fixed the lock age
```

| Page | Holds |
|---|---|
| This page | The log, the fields of a line, how much is kept, the old day files |
| [Event commands](/references/commands/event/commands) | `event add`, `flow set`, `event tail`, `event commit-hook`, `event ship`, and how a line finds its flow |
| [Event hooks](/references/commands/event/hooks) | What the Claude Code hooks log, the prompt line, the Stop hook, token usage, the commit guard, what is never stored |

## Turn the hooks on

`vulcan event` always works. Only the Claude Code hooks need a switch. Add the key to `.configs/vulcan.config.mts`, then run `vulcan project sync`:

```ts
export default {
  board: {
    events: { hooks: { use: true } },
  },
};
```

Without the key nothing is installed and nothing is written by itself. The [config reference](/references/configuration/#board-events) lists every key.

## The log

One row per event, each row one JSON object, in the SQLite database `.agents/local/vulz.db` (WAL mode). The file is under `.agents/local/`, which git ignores. Older versions wrote one file per day in `.agents/local/events/`; nothing reads or writes those files now, and `vulcan project clean` never removes them (see [Old day files](#old-day-files)).

```json
{"id":"0y4k2m9xqa1b2c3d4","ts":"2026-11-03T09:30:12.431Z","flowId":"VULZ-ACME-12","actor":"pnt-vulcan-1","type":"commit","summary":"fixed the lock age","ref":"28592dd","source":"cli"}
```

- `id`: 17 characters; sorts by time and does not repeat across sessions.
- `ts`: ISO 8601, UTC.
- `flowId`: `VULZ-<key>-<number>` (or the older `F-<number>`), when the line belongs to a flow; absent otherwise.
- `actor`: the session that wrote it, as other sessions address it.
- `session`: only on a `flow`: the id of the session that wrote it.
- `type`: one of `session-start`, `session-stop`, `msg-sent`, `msg-received`, `needs-owner`, `subagent-start`, `subagent-stop`, `commit`, `pr`, `decision`, `flow`, `queue`, `deploy`, `tool-tick`, `usage`, `rules-shown`, `rules-read`. Only `flow set` writes `queue`. The hooks write `rules-shown` and `rules-read` (see [Event hooks](/references/commands/event/hooks)); `event add` refuses them. The hooks do not write `session-stop` and `tool-tick`; they stay valid so a log that holds them is read.
- `status`: only on a `decision`: `approve`, `park` or `reject`.
- `summary`: one line, at most 200 characters. On a `flow` line it is the flow's title.
- `notification`: only on a `needs-owner` the Claude Code hook wrote: the notification type that raised it (`permission_prompt`, `idle_prompt` or `elicitation_dialog`). A board uses it to tell the harness waiting from a question someone wrote, whatever the `summary` says; anything else is not written and is dropped on read.
- `why`: only on a `flow`: one line, at most 200 characters, why the flow exists.
- `context`: only on a `flow`: what the flow is, what is done and what is left, a few sentences on one line, at most 600 characters.
- `next`: only on a `flow`: the next step and who does it, one line, at most 200 characters.
- `steps`, `checks`: only on a `flow`: a list of `{ "text": ..., "done": true|false }`, at most 30 items of 200 characters: what is to be done, and what must hold (acceptance). A line that carries steps restates the whole list; a line with none (the field is left out) keeps the list of the newest line before it that has them, so a title-only line never empties it.
- `used`: only on a `flow`: the highest step or check number given.
- `apps`: only on a `flow`: the apps or modules it touches, at most 12 names of 40 characters.
- `due`: only on a `flow`: the day it is due, `YYYY-MM-DD`.
- `said`: only on a `flow`: the stated state, with who stated it and when. The newest `at` among the flow's lines holds.
- `removed`: only on a `flow`: the steps and checks this line removed.
- `order`: only on a `flow` of an earlier release: its place in the work order. It orders the flows until the first `queue` line.
- `queue`: only on a `queue` line: the flow ids in their work order. The newest one holds.
- `model`: only on a `session-start` the Claude Code hook wrote: the model of the session.
- `usage`, `mark`: only on a `usage` line the Claude Code hooks wrote: the tokens (`model`, `input`, `output`, `cacheRead`, `cacheWrite`, and `agent` for a subagent), and where the transcript was read to. See [Token usage](/references/commands/event/hooks#token-usage).
- `ref`: a commit, a PR, `to:<recipient>` for a message sent or `from:<sender>` for one received; absent when there is none. A recipient that is an address keeps its scheme and the last part of its path (`to:uds:3326301.sock`), never the folders.
- `source`: `claude-hook` or `cli`.

A reader cleans the free text of every line it reads the way the writer does. The fields are `summary`, `why`, `context`, `next` and `ref`. The cleaning is the same three rules:

- one line
- anything shaped like a secret replaced by `[redacted]`
- the same length caps

So a line written by hand, or by an older version, cannot put a huge string or a token on a board.

Each line is one write, so sessions that write at the same moment do not mix their lines.

### How much is kept

The log does not grow for ever. Rows are removed, oldest first, once either limit is passed:

- `maxAge`: 30 days by default, as `{ value: 30, unit: 'day' }`.
- `maxSize`: `{ value: 50, unit: 'megabyte' }` for what the database holds by default (the pages in use, not the file's size on disk).

The removal runs when `board.events.hooks.use` is on, or when you set a limit.

Some rows are never removed: the `flow-alias` rows, the newest `queue` row, and of each flow the row that states where it is. An open flow keeps its newest `flow` row too. The row that finished or dropped a flow stays for good, so a line that arrives late cannot make the flow open again. A flow counts under every id it had. These rows do not count against `maxSize`: the limit bounds the rest, so the file can be larger than `maxSize` by what they hold, and [events-size](/references/commands/doctor#events-size) says when they alone pass it. A size cut counts each row at its share of the file, indexes included, so one run can end a little over `maxSize`, more on a database of under a few MB, and later runs take the rest. This is not what the `maxBytes` of an [ingest server](/references/commands/board#run-an-ingest-server) means: that one bounds the bytes of the lines themselves. Rows go in chunks of at most 500 rows or 2 MB, then the file is shrunk. When the database holds more than twice `maxSize`, the cap is marked active and `vulcan project doctor` warns ([events-size](/references/commands/doctor#events-size)); a damaged or newer file fails [events-store](/references/commands/doctor#events-store).

The removal happens in the [automatic clean](/guides/core-concepts/the-agents-folder#the-automatic-clean) at session start, and in `vulcan project clean --events`.

### Old day files

The day files of an earlier version stay where they are, in `.agents/local/events/`. The board starts empty on the new database, so the flows and lines they held are not on it, and a flow that was open there is gone. To bring a line back, insert it by hand into the table `event`:

```sh
sqlite3 .agents/local/vulz.db "insert into event (line) values ('<one JSON line>')"
```

The line is the JSON text of the old line with a `project` (your project key) and an `actor` added, and `type` in place of `kind`; its `id` is 8 to 64 characters of letters, digits and `-`, and the pair (`project`, `id`) must be new. The database refuses a line that breaks these, or is over 64 KB. Do not insert `usage` lines: the usage cursor would count them twice. The day files do double duty once: `vulcan project sync` reads them, and the claims in `.flow-ids/`, to make the flow counter in `vulz.db`, so a new flow never gets a number an old flow had. After `sync` has run on this version you may delete the day files (`*.jsonl`). Keep `.flow-ids/`: new flows still write their claim there. Deleting the day files before `sync` restarts the numbers at 1. A project that used `board.events.dir` copies `<dir>/.flow-ids` into `.agents/local/events/` before it removes that key.

The keys are in the [config reference](/references/configuration/#board-events).

## See also

- [Event commands](/references/commands/event/commands) and [Event hooks](/references/commands/event/hooks)
- [vulcan board show](/references/commands/board): one HTML page of the flows in this log
- [Configuration](/references/configuration/#board-events): the `events` key
- [The .agents folder](/guides/core-concepts/the-agents-folder): where `events/` sits and when it goes
- [vulcan project clean](/references/commands/clean): `--events` removes the log
- [vulcan project sync](/references/commands/sync#the-event-hooks): when the hooks are written
- [vulcan project doctor](/references/commands/doctor#events-store): the database check
