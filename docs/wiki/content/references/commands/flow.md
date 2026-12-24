---
title: vulcan flow
description: How to update the board - make a flow, state where it is, tick its steps, ask the owner, and find out why a commit was refused.
---

# vulcan flow

`vulcan flow` tracks work items on [the board](/references/commands/board). A **flow** holds a title, steps, and a stated state.

To update the board, run `vulcan flow set <id> <state>`, with `--done <number>` for a finished step and `--next "<what comes next>"`.

Every command starts with `bun node_modules/.bin/vulcan`. With atlas, search with `source: vulcan`.

## Which flow state to set

Only a newer `vulcan flow set <id> <state>` changes the state. Commits, merges, and deploys show on the timeline and change nothing.

| State | Meaning | A commit passes | The flow is over |
|---|---|---|---|
| `todo` | planned, not started | no | no |
| `doing` | being worked on now | yes | no |
| `waiting` | paused, or waiting for something else | no | no |
| `ask` | waiting for the owner to answer | yes | no |
| `done` | all of it is live | no | yes |
| `dropped` | will not be done | no | yes |

A new flow starts as `todo`.

## Who writes

- The session working on a flow updates it directly. Do not create a second flow for the same work.
- Keep long evidence, hashes, and logs in reports, not on the board.

| Situation | Use |
| --- | --- |
| Ready for another session to check | `waiting` or `doing` with `--next "ready, X checks it next"` |
| Blocked on someone | `waiting --next "blocked on X by Y"` |
| Owner must decide | `ask --next "<question>"` |

## Tasks

### Start a piece of work

```sh
vulcan flow add --title "Sign in with a token" --step "Token" --step "Refresh" --step "Tests"
vulcan flow set VULZ-ACME-1 doing
```

### Change the order

```sh
vulcan flow add --title "Docs for the token"
vulcan flow set VULZ-ACME-2 --top
vulcan flow set VULZ-ACME-2 --after VULZ-ACME-1
vulcan flow set VULZ-ACME-2 --end
```

Open flows share one work order. `done` and `dropped` leave the order.

- Unlisted flows follow listed ones by ID number.
- `todo` and `doing` are numbered; `waiting` and `ask` keep their place unnumbered.
- Moving a closed or aged-out flow is refused.
- Concurrent moves retry automatically. If a move cannot settle, it fails and reports what it wrote.

### Finish a step

Steps and checks share one numbering sequence. Pass the number or `VULZ-ACME-1.2`:

```sh
vulcan flow set VULZ-ACME-1 --done 1
vulcan flow set VULZ-ACME-1 --open 1
```

### Add a step, or remove one that is no longer needed

`--step` and `--check` add items. `--drop` removes one while history keeps it. Adding an open step to a `done` flow requires setting a new state in the same command:

```sh
vulcan flow set VULZ-ACME-1 --step "Logout"
vulcan flow set VULZ-ACME-1 --drop 4
```

### Ask the owner a question, then record the answer

To ask the owner a question on the board, state `ask` with the question in `--next` (refused without one). Record the reply in `--next` when resuming:

```sh
vulcan flow set VULZ-ACME-1 ask --next "Keep the old cookie, yes or no?"
vulcan flow set VULZ-ACME-1 doing --next "No cookie: remove it"
```

### Pause the work

```sh
vulcan flow set VULZ-ACME-1 waiting --next "Waiting for the new key"
```

### Continue a flow after a compaction

After a compaction or in a new session, go on with the same flow.

- In Claude Code with event logging on, session start prints the branch flow or your last open flow from the last 3 days.
- Otherwise run `vulcan board show` or `vulcan event tail --since <date>`.
- Keep `ask` until the owner answers; otherwise set `doing` when resuming.

```sh
vulcan flow set VULZ-ACME-1 doing
```

### A part is deployed

Nothing changes: the flow stays `doing` until all of it is live. Tick the step and log the deploy:

```sh
vulcan flow set VULZ-ACME-1 doing --done 2
vulcan event add --type deploy --flow VULZ-ACME-1 --summary "refresh is live"
```

### Change the title or another field

Only given fields change. An empty string clears a field except `--title`:

```sh
vulcan flow set VULZ-ACME-1 --title "Sign in with a short token" --why "Cookies leak" --due 2026-12-01
vulcan flow set VULZ-ACME-1 --due ""
```

### Read one flow

`vulcan flow show` is read-only. It defaults to the current session flow, else branch flow, else the sole `doing` flow.

- Exits `1` if ambiguous or if there is no log.
- Exits `2` on unknown flow or bad arguments.
- `--json` emits fixed keys with UTC times.

```sh
vulcan flow show VULZ-ACME-1
vulcan flow show --json --events 20
```

### Finish or drop a flow

`done` is refused while any step is open. When work is cancelled, state `dropped` with the reason in `--next`:

```sh
vulcan flow set VULZ-ACME-1 done --done 1 --done 3
vulcan flow set VULZ-ACME-1 dropped --next "Replaced by the vendor's sign-in"
```

## Numbers from a server

With `allocate: { use: true }` on an active [http transport](/references/commands/event/), `flow add` requests IDs from the server.

- On failure, it falls back to a temporary ID (`VULZ-<key>-T<8 chars>`) that is reassigned when the shipper reconnects. The old ID keeps working.
- It falls back to a local number if unsent local numbers could not be registered first.
- A `tcp` or `udp` shipper waits up to 15 minutes for pending registrations before sending.

## A commit was refused: no flow

A commit is refused when no flow that allows it is found. With event logging on, `git commit`, `gh pr create`, and `glab mr create` require one of:

- A branch name containing the ID, such as `feature/VULZ-ACME-1-sign-in`.
- A message or body line `Flow: VULZ-ACME-1`.
- A flow written by this session in the last 3 days in `doing` or `ask`.

If continuing the work, run `vulcan flow set <id> doing`. See [A commit or a pull request needs a flow](/references/commands/event/hooks#a-commit-or-a-pull-request-needs-a-flow).

## Refusals

Refused commands exit `2` without writing. Exceptions that write and still exit `2`: concurrent write conflict, unsettled move, or a field change whose move was refused.

- Limits: title, why, next, step, and check max 200 chars; context max 600; `--ref` max 120; max 12 apps x 40 chars; max 30 steps or 30 checks.
- Unknown step number, check number, state, or flow.
- `ask` without `--next`, or `done` with open steps.
- Setting title alone on a legacy `done` flow with an open step. Pass `doing` or finish the step too.

## Concurrency and reminders

- Concurrent edits to the same flow warn and exit `2` on conflict. Re-read and retry.
- State changes never revert.
- Bad timestamps (before 1970 or from 9999 onward) are ignored for `doing` and `ask` and cannot open a commit.
- In Claude Code with event logging on, session and prompt start prints your flow line.
- Turn end reminds once after 30 minutes since your last flow line or reminder, or on the first edit with no flow line.
- Commits are refused until a flow is found.
- Other agents receive only the refused commit and error messages.

## See also

- [vulcan event](/references/commands/event/)
- [vulcan board show](/references/commands/board)
