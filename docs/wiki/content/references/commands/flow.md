---
title: vulcan flow
description: Create flows, update state and steps, order work, ask the owner, and diagnose commit refusals.
---

# vulcan flow

Tracks work items on [the board](/references/commands/board). Run commands as `bun node_modules/.bin/vulcan flow ...`.

## Flow states

Only `vulcan flow set <id> <state>` changes a flow's state. Commits, merges, and deploys show on the timeline without changing state. A new flow starts as `todo`.

| State | Meaning | A commit passes | The flow is over |
| --- | --- | --- | --- |
| `todo` | planned, not started | no | no |
| `doing` | being worked on now | yes | no |
| `waiting` | paused, or waiting for something else | no | no |
| `ask` | waiting for the owner to answer | yes | no |
| `done` | all of it is live | no | yes |
| `dropped` | will not be done | no | yes |

`done` is refused while any step is open.

## Common commands

Start and claim work:

```sh
vulcan flow add --title "Sign in with a token" --step "Token" --step "Refresh" --step "Tests"
vulcan flow set VULZ-ACME-1 doing
```

Order open flows. `todo` and `doing` are numbered, `waiting` and `ask` keep their place, `done` and `dropped` leave the order:

```sh
vulcan flow add --title "Docs for the token"
vulcan flow set VULZ-ACME-2 --top
vulcan flow set VULZ-ACME-2 --after VULZ-ACME-1
vulcan flow set VULZ-ACME-2 --end
```

Tick, reopen, add or drop steps. Steps and checks share one numbering; pass the number or `VULZ-ACME-1.2`:

```sh
vulcan flow set VULZ-ACME-1 --done 1
vulcan flow set VULZ-ACME-1 --open 1
vulcan flow set VULZ-ACME-1 --step "Logout"
vulcan flow set VULZ-ACME-1 --drop 4
vulcan flow set VULZ-ACME-1 --check "401 on an expired token"
```

Ask the owner (`ask` needs `--next`), record the answer, or pause:

```sh
vulcan flow set VULZ-ACME-1 ask --next "Keep the old cookie, yes or no?"
vulcan flow set VULZ-ACME-1 doing --next "No cookie: remove it"
vulcan flow set VULZ-ACME-1 waiting --next "Waiting for the new key"
vulcan flow set VULZ-ACME-1 doing
```

Log a partial deploy; the flow stays `doing` until all of it is live:

```sh
vulcan flow set VULZ-ACME-1 doing --done 2
vulcan event add --type deploy --flow VULZ-ACME-1 --summary "refresh is live"
```

Change fields (an empty string clears any field except `--title`):

```sh
vulcan flow set VULZ-ACME-1 --title "Sign in with a short token" --why "Cookies leak" --due 2026-12-01
vulcan flow set VULZ-ACME-1 --due ""
```

Read one flow. Without an id it takes the session's flow, else the branch flow, else the only `doing` flow:

```sh
vulcan flow show VULZ-ACME-1
vulcan flow show --json --events 20
```

Finish or drop:

```sh
vulcan flow set VULZ-ACME-1 done --done 1 --done 3 --done 5
vulcan flow set VULZ-ACME-1 dropped --next "Replaced by the vendor's sign-in"
```

- Adding an open step to a `done` flow requires setting a new state in the same command.
- Keep long evidence, hashes, and logs in reports, not on the board. Do not create a second flow for the same work.
- Concurrent moves retry automatically; an unsettled move fails and reports what it wrote. Moving a closed or aged-out flow is refused.
- `flow show` exits `1` when ambiguous or no log exists, and `2` on unknown flow or bad arguments. `--json` emits fixed keys with UTC times.

## Numbers from a server

With `allocate: { use: true }` on an active HTTP transport ([vulcan event](/references/commands/event/)), `flow add` requests IDs from the server. On failure, it assigns a temporary ID (`VULZ-<key>-T<8 chars>`) that is reassigned on reconnect (the old ID keeps working). It falls back to a local number if unsent local numbers cannot be registered first. A `tcp`/`udp` shipper waits up to 15 minutes for pending registrations.

## Commit refused: no flow

With event logging on, `git commit`, `gh pr create`, and `glab mr create` require one of:

- A branch name containing the flow ID (for example `feature/VULZ-ACME-1-sign-in`).
- A message/body line `Flow: VULZ-ACME-1`.
- A flow written by this session in the last 3 days in `doing` or `ask`.

See [commit/PR flow check](/references/commands/event/hooks#a-commit-or-a-pull-request-needs-a-flow).

## Limits, refusals, and concurrency

Refused commands exit `2` without writing. Exceptions that write and still exit `2`: concurrent write conflict, unsettled move, or a field change whose move was refused.

- **Limits:** `title`, `why`, `next`, `step`, `check` max 200 chars; `context` max 600; `--ref` max 120; max 12 apps x 40 chars; max 30 steps and 30 checks.
- **Refusals:** unknown step/check/state/flow, `ask` without `--next`, `done` with open steps, or setting `title` alone on a legacy `done` flow with an open step.
- **Concurrency:** concurrent edits warn and exit `2` (re-read and retry). State changes never revert.
- **Timestamps:** before 1970 or from 9999 onward are ignored for `doing`/`ask` and cannot open a commit.
- **Reminders (Claude Code with event logging on):** session/prompt start prints your flow line (last 3 days). Turn end reminds once after 30 minutes or on the first edit with no flow line. Other agents only see refused-commit and error messages.

## See also

- [vulcan event](/references/commands/event/)
- [vulcan board show](/references/commands/board)
