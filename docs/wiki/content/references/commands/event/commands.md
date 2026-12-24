---
title: Event commands
description: The commands that write and read the agent event log, how a line finds its flow, and how to name a flow.
---

# Event commands

These commands write to, update, read, and ship the [agent event log](/references/commands/event/). Any coding agent can call `vulcan event add` directly; hooks are only one writer. Run from a subfolder, commands resolve the project root by walking up to the nearest `.agents/local/vulcan.manifest.json` or `.git`.

## vulcan event add

```text
vulcan event add --type <type> --summary <text> [--flow <flow id>] [--ref <ref>] [--status approve|park|reject] [--actor <name>]
vulcan flow add --title <text> [--why <text>] [--context <text>] [--next <text>] [--due <YYYY-MM-DD>] [--ref <tracker id>]
         [--step <text>]... [--check <text>]... [--app <name>]... [--actor <name>]
```

Prints the new event UUID (or for `flow` lines, the flow ID on stdout and numbered steps/checks on stderr). Field length limits live in [The log](/references/commands/event/#the-log).

Both commands require `project.key` (2 to 8 uppercase letters or digits) followed by `vulcan project sync`. Without a key in the manifest, `event add` exits `1` (`the project has no flow key`), while `flow add` (and `event add --type flow`) exits `2` (`the project has no key for its flows`).

| Flag | Rule | Default | If too long |
| --- | --- | --- | --- |
| `--type` | One of the 14 addable [types](/references/commands/event/#the-types); `flow` creates a new flow | required | - |
| `--summary` | Short label; refused on `flow` (use `--title`) | required | Cut and redacted |
| `--flow` | Existing flow (`VULZ-<key>-<n>` or `F-<n>`); refused on `flow` | Branch flow | - |
| `--ref` | Commit, PR (`merged:12`), recipient, or tracker ID on `flow` | none | Cut (refused on `flow`) |
| `--status` | `approve`, `park`, or `reject`; required on `decision`, refused elsewhere | none | - |
| `--title` | `flow` only; never cleared | required on `flow` | Refused |
| `--why`, `--next` | `flow` only | none | Refused |
| `--context` | `flow` only | none | Refused |
| `--step`, `--check` | `flow` only, repeatable in order | none | Refused (also > 30 items) |
| `--app` | `flow` only, repeatable | none | Refused (also > 12 items) |
| `--due` | `flow` only: valid `YYYY-MM-DD` date | none | - |
| `--actor` | Writer identity (see below) | Resolved session name | Cut |

Behavioral notes:

- `deploy` marks a flow milestone and, like a merge, treats a flow with no stated state as done until later work reopens it.
- A `flow` line always creates a new flow regardless of the checked-out branch.
- `decision` and `needs-owner` refuse any flow (from `--flow` or the branch) with exit `2`, and print the replacement [`flow set`](#vulcan-flow-set) commands.
- `--dir` is removed and exits `2`. Duplicate scalar flags, empty `--context`/`--next` on `flow add`, and `flow`-only flags on other types also exit `2`.

Without `--actor`, identity resolves in order:

1. `VULCAN_ACTOR` env var.
2. Claude Code session name (from `<config dir>/sessions/<pid>.json` via `CLAUDE_CODE_SESSION_ID`), only if assigned by a person or peer (not auto-derived/collision names); live process wins, then newest file.
3. `claude:` plus the first 8 chars of the session ID (reserved for unnamed sessions; boards hide the agent label).
4. `unknown` (also used for an empty `--actor`).

Exit codes: `0` written; `1` log I/O failure or missing `project.key` on `event add`; `2` invalid input (nothing written).

## vulcan flow set

```text
vulcan flow set <flow id> [<state>] [--done <n>]... [--open <n>]... [--drop <n>]... [--step <text>]... [--check <text>]... [--app <name>]...
         [--title <text>] [--why <text>] [--context <text>] [--next <text>] [--due <YYYY-MM-DD>] [--ref <ref>] [--top | --after <flow id> | --end] [--actor <name>]
```

Appends one `flow` line copying the previous line and applying only the given changes. Sets `said` (`state`, `by`, `at`) and `removed`, preserving step/check numbers (`n`) and `used`. Prints change notes on stderr and the new line UUID (or flow ID after a move) on stdout. A no-op writes nothing and prints the last line ID.

- `--why`, `--context`, `--next`, `--ref`, `--due`, and `--app` accept an empty string to clear the field; empty `--title` is refused.
- `--done`, `--open`, and `--drop` take `<n>` or `<flow id>.<n>`.
- `--top`, `--after <flow id>`, and `--end` (mutually exclusive) write a full `queue` line and retry on concurrent updates.

Refused with exit `2` (nothing written): no state or change; invalid state (valid: `todo`, `doing`, `waiting`, `ask`, `done`, `dropped`); `ask` without `--next`; `done` with open steps; `--open`/`--step` on a `done` flow; unknown step/check number; unknown flow ID; or multiple move flags.

Exit codes: `0` done; `1` log I/O failure; `2` refused (nothing written), or a concurrent write race / unsettled move (the message says when the line was already written).

Removed forms (`flow step`, `event step`, `flow add --flow`, `--order`, `--step-done`, `--check-done`) exit `2` with their replacement. See [vulcan flow](/references/commands/flow) for states and task examples.

## vulcan flow show

```text
vulcan flow show [<flow id>] [--json] [--events <n>]
```

Prints one flow's metadata, work-order position, steps/checks, links, and newest events (`--events <n>`, default `10`). `--json` outputs JSON. Without `<flow id>`, picks the current Claude Code session's flow, then the branch's flow, then the sole `doing` flow. Exits `0` on success, `1` if `vulz.db` is missing or no flow can be chosen, and `2` for an unknown flow ID (listing nearest matches).

## vulcan event tail

```text
vulcan event tail [--since <time>] [--json]
```

Prints events at or after `--since` (any `Date.parse`-able value; default: last 24 hours), oldest first. Plain lines are `<time> <type> <actor> <flow id or -> <summary>`. `--json` emits re-cleaned JSON (which can differ from stored rows). Skipped invalid rows are counted on stderr. Missing database or empty results exit `0`; unparseable `--since` exits `2`.

## vulcan event commit-hook

```text
vulcan event commit-hook --repo <folder> --sha <sha> --branch <name>
```

Invoked automatically by `.git/hooks/post-commit`, never manually. `vulcan project sync` installs the hook whenever `board.events.postCommit` is `{ use: true }` (default `{ use: false }`); logging occurs only when `board.events.hooks.use` is also on.

- Before spawning, the hook checks the reflog for `commit:`, `commit (initial):`, or `commit (merge):`. Amends, clean merges, rebases, and cherry-picks log nothing; conflicted operations concluded with `git commit` do log.
- Runs detached with closed streams and exits `0` immediately; missing `bun` or `@venizia/vulcan` is silent.
- Logs the commit subject (max 200 chars, no body/trailers) and SHA under `VULCAN_ACTOR` or `unknown`.
- Places the line on the branch's flow, else the single `doing` flow.
- Silently skips if: `--repo` top level differs from the project's top level (nested repo); `CLAUDECODE` is set (Claude Code hook logs it); SHA is already logged; flow is closed; no flow matches; or multiple flows are `doing` with no branch match.

Exits `0` and prints nothing on any outcome. If `core.hooksPath` or a custom `post-commit` hook exists, `sync` leaves it alone and `sync`/`doctor` print the line to add:

```sh
(bun node_modules/.bin/vulcan event commit-hook --repo "$(git rev-parse --show-toplevel)" --sha "$(git rev-parse HEAD)" --branch "$(git symbolic-ref --short -q HEAD)" </dev/null >/dev/null 2>&1 &)
```

## vulcan event ship

```text
vulcan event ship <name> [--resume | --forget | --backfill <time>]
vulcan event ship --wake
```

Runs the shipper for one `board.events.transports` entry until idle for one minute. Hooks start shippers automatically; a halt (refused token or mismatched TLS pin) clears automatically when the entry or its secret changes.

| Flag | What it does | Default |
| --- | --- | --- |
| `--resume` | Clears a halt/backoff and starts the shipper | off |
| `--backfill <time>` | Rewinds and re-sends from an ISO 8601 date or date-time | off |
| `--forget` | Deletes cursor, lock, and dead letters for an inactive name | off |
| `--wake` | Starts shippers for all active transports with pending rows (silent) | off |

**Owner only:** agent guards refuse `--resume`, `--backfill`, and `--forget`.

Exit codes: `0` idle, done, or inactive; `1` halted or lock held by a running shipper; `2` missing/unknown transport name, `--forget` on an active transport, or bad flags.

## Name a flow

Create a flow with `vulcan flow add` before starting work on it, in the owner's language. `vulz.db` allocates `VULZ-<project.key>-<number>` atomically in one transaction (and still writes `.flow-ids/<key>-<number>` in `.agents/local/events/` for older guards; keep that folder). Pass `--why`, `--context`, `--next`, `--step`, `--check`, `--app`, `--due`, and `--ref` so boards render structured checklists. Update existing flows with [`flow set`](#vulcan-flow-set).

## A flow id

A line gets its `flowId` from the first match:

1. `--flow` flag.
2. `Flow: <id>` on the first line of a sent message.
3. Flow ID segment in the checked-out branch name (read from `.git/HEAD` without invoking git).
4. Hooks only: the flow the session last opened or updated ([Whose flow](/references/commands/event/hooks#whose-flow)).

Only `vulcan event add` verifies existence: an unknown `--flow` exits `2` (listing recent flows), while an unknown branch flow logs with no `flowId` and warns. Hooks never block. Legacy `F-12` IDs stay stored as written and alias to `VULZ-<key>-12`.

## See also

- [vulcan event](/references/commands/event/)
- [Event hooks](/references/commands/event/hooks)
- [vulcan flow](/references/commands/flow)
