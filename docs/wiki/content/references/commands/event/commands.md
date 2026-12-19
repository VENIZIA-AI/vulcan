---
title: Event commands
description: The commands that write and read the agent event log, how a line finds its flow, and how to name a flow.
---

# Event commands

These commands write a line to the [agent event log](/references/commands/event), change a flow, read the log back and send it on. `vulcan event add` is the way in for any coding agent: a hook of Claude Code is only one writer.

## vulcan event add

```text
vulcan event add --type <type> --summary <text> [--flow <flow id>] [--ref <ref>] [--status approve|park|reject] [--actor <name>]
vulcan flow add --title <text> [--why <text>] [--context <text>] [--next <text>] [--due <YYYY-MM-DD>] [--ref <tracker id>]
         [--step <text>]... [--check <text>]... [--app <name>]... [--actor <name>]
```

It prints the id of the line. For a `flow` line it prints the flow id instead. The steps and checks of a `flow` line are also listed on stderr. 

- `--type`: one of the types (`queue` is written only by `flow set`). `deploy` says something went live (`--summary "block 10" --flow <id>`); a board shows it as a milestone of its flow and, like a merge, counts a flow with no stated state as Done until later work reopens it. A `decision` or a `needs-owner` line must carry no flow: one that has a flow, from `--flow` or from the branch, is refused with exit `2`, and the refusal points to [`flow set`](#vulcan-flow-set).
- `--summary`: a short label (not on a `flow` line: it takes `--title`). It is cut to one line of 200 characters, and anything shaped like a secret is replaced by `[redacted]`.
- `--flow`: not for a `flow` line. The id of a flow that the log already has: `VULZ-<key>-<number>`, as the command printed it when the flow was made, or an older `F-<number>`. An id no line carries is refused, with the recent flows listed. Without it, a line that is not a `flow` line takes the flow its branch names. This needs a flow id segment in the branch name, such as `feature/VULZ-ACME-12-events-log`, and the log must have that flow. One the log does not have is not taken: the line carries no flow and the command says so. A `flow` line is always a new flow, whatever the branch; [`flow set`](#vulcan-flow-set) changes one that exists.
- `--ref`: a commit, a PR number, a recipient; on a `flow` line, the id of the flow in a tracker (`TICKET-12`). On a `pr` line, `merged:12` says pull request 12 was merged. At most 120 characters: it is cut on an ordinary line, and refused on a `flow` line.
- `--status`: `approve`, `park` or `reject`. Required on a `decision`, refused on any other type. The owner's answer to a flow, written by whoever relays it.
- `--title`: only for `--type flow`, where it is required: the title of the flow, in the language of the owner. At most 200 characters (longer is refused).
- `--why`: only for `--type flow`, optional: one line on why the flow exists. At most 200 characters (longer is refused), with the same secret removal.
- `--context`: only for `--type flow`, optional: two to four sentences, in the language of the owner, on what the flow is, what is done and what is left. At most 600 characters (longer is refused), with the same secret removal.
- `--next`: only for `--type flow`, optional: the next step and who does it. At most 200 characters (longer is refused), with the same secret removal.
- `--step`: only for `--type flow`, optional, repeatable: a step to do. The list is the flags in the order given. Each text is 1 to 200 characters (longer is refused, not cut), at most 30 steps.
- `--check`: as the steps, for the acceptance checks.
- `--app`: only for `--type flow`, optional, repeatable: an app or module the flow touches, 1 to 40 characters, at most 12.
- `--due`: only for `--type flow`, optional: the day it is due, `YYYY-MM-DD`, a day that exists.
- `--actor`: who. Without it, the name comes from, in order:
  - `VULCAN_ACTOR` in the environment
  - the name Claude Code gave the session, when a person or a peer gave it (a name Claude Code made up from the folder, a counter or a clash does not count; when several of its session files hold the session id, the one of a live process, then the newest)
  - `claude:` and the start of the session id
  - `unknown`

  A name that starts with `claude:` is reserved for unnamed sessions: the board shows no agent for it.
- `--dir`: gone. It exits 2 and says so; the log is the database `.agents/local/vulz.db` of the project.

Run from a subfolder, the command uses the project of that folder. That is the nearest folder above it with `.agents/local/vulcan.manifest.json` or `.git`. It reads the same `events` block there as at the top.

Exit codes:

- `0`: written.
- `1`: the log cannot be written or read.
- `2`: bad input. This covers:
  - an unknown type
  - a missing or empty `--summary`
  - a `--flow` that is not a flow id, or that no line of the log carries
  - a `decision` without a `--status`, or another kind with one
  - a `decision` or `needs-owner` line that has a flow
  - a `--status` value that is not one of the three
  - a `flow` line without a `--title`, or one that makes a new flow when the project has no `project.key`
  - a `flow` line with an empty or blank `--context` or `--next`
  - a `--summary`, a `--title`, `--why`, `--context` or `--next` on any other kind
  - `--step`, `--check`, `--app` or `--due` on a line that is not a `flow` line
  - a flow value that is too long, or too many values
  - a bad `--due`
  - an unknown flag
  - a flag given twice

## vulcan flow set

```text
vulcan flow set <flow id> [<state>] [--done <number>]... [--open <number>]... [--drop <number>]... [--step <text>]... [--check <text>]... [--app <name>]...
         [--title <text>] [--why <text>] [--context <text>] [--next <text>] [--due <YYYY-MM-DD>] [--ref <ref>] [--top | --after <flow id> | --end] [--actor <name>]
```

States where a flow is and changes it, as one `flow` line. The line copies the flow's last one and changes only what you give. The new state is kept in its `said` field (`state`, `by`, `at`), and the removed steps and checks in `removed`. Each step and check keeps its number (`n`), and the line the highest number given (`used`).

`--top`, `--after` and `--end` move the flow in the one work order. They write a `queue` line with the whole list, and make the move again when another list came in while it was written.

The states, one example for each task and the refusals are in [vulcan flow](/references/commands/flow).

Exit codes:

- `0`: done.
- `1`: the log cannot be written or read.
- `2`: refused with nothing written; or, when the message says so, written but another change may have met this one, or a move did not settle.

`flow step`, `event step`, `flow add --flow`, `--order`, `--step-done` and `--check-done` are gone: each is refused with the command that replaces it.

## vulcan event tail

```text
vulcan event tail [--since <time>] [--json]
```

It prints the events at or after `--since`, oldest first. `--since` takes anything `Date.parse` reads, such as `2026-11-03` or `2026-11-03T09:00:00Z`. The default is the last 24 hours. `--json` prints each event as JSON after reading it, so it can differ from the line stored in the database. A line that is not an event is skipped, and the count goes to stderr. With no database yet there is nothing to print.

## vulcan event commit-hook

```text
vulcan event commit-hook --repo <folder> --sha <sha> --branch <name>
```

The git `post-commit` hook runs it; you do not. `vulcan project sync` writes `.git/hooks/post-commit` when `board.events.postCommit` is `{ use: true }` (default `{ use: false }`) and takes it back when the key is off again. It needs `board.events.hooks.use` on, as the Claude Code hooks do: with the log off, nothing is written.

The hook itself decides which commits count, before it starts anything: only a commit whose reflog line is `commit:`, `commit (initial):` or `commit (merge):`. An amend, and what a rebase, a cherry-pick or a clean merge make on their own, have another line or run no `post-commit` hook, so they log nothing. (A conflicted merge, a conflicted revert, or a stopped rebase finished with a plain `git commit` is a commit and is logged.) It then reads the sha and the branch, starts the command in the background with every stream closed, and exits `0` at once, so a commit never waits for it and never fails by it. Because the hook passes the sha and the branch it saw, a later commit or a branch switch cannot take their place. With no `bun`, or no installed `@venizia/vulcan` from the project up to the repository, the hook does nothing and prints nothing.

The command logs a `commit` line (the first line of the commit message, at most 200 characters, never the body or the trailers) with that sha, on the flow the branch names, else the one flow whose stated state is `doing`. The writer is `VULCAN_ACTOR` when it is set in your shell, else `unknown`. It logs nothing when:

- the top level of the repository that committed (`--repo`) is not the top level of the repository the project's own folder is in, such as a commit in a nested repository (a project in a subfolder of a monorepo still logs: both top levels are the monorepo's);
- the commit was made in a Claude Code session (`CLAUDECODE` is set): the Claude Code hook logs it;
- that sha is already on a `commit` line;
- the flow is done or dropped, or no flow is found, or two flows are `doing` and the branch names none.

It prints nothing and exits `0` whatever happens. A project with `core.hooksPath` or a `post-commit` hook of its own is not touched: `vulcan project sync` and `vulcan project doctor` print the line to add to that hook, `(bun node_modules/.bin/vulcan event commit-hook --repo "$(git rev-parse --show-toplevel)" --sha "$(git rev-parse HEAD)" --branch "$(git symbolic-ref --short -q HEAD)" </dev/null >/dev/null 2>&1 &)`, run from the project folder. A hook of yours that only mentions `# vulcan:post-commit` is not ours: the marker needs the folder in brackets and the words `written by vulcan project sync`.

## vulcan event ship

```text
vulcan event ship <name> [--resume | --forget | --backfill <time>]
vulcan event ship --wake
```

Runs the shipper of one transport of `board.events.transports`: it sends the events past that name's cursor to its destination and leaves when it has been idle for a minute. The event hooks start it; `vulcan project doctor` and the `last_error` of the cursor say why a transport is behind. A halt (a refused token, a TLS pin that does not match) ends by itself when the entry or its secret changes.

| Flag | What it does | Default |
|---|---|---|
| `--resume` | Clears a halt and the wait, and starts the shipper | Off |
| `--backfill <time>` | Sends the events from that ISO 8601 time again | Off |
| `--forget` | Deletes the cursor, lock and dead letters of a name that is not active | Off |
| `--wake` | Starts the shippers of every active transport that has rows to send; a child project runs it in its parent after a relay | Off |

The owner runs the three flags, never an agent: the guards refuse them. The exit code is `0` when the transport is idle, done or not active, `1` when it is halted or another shipper holds the lock, and `2` for an unknown name, `--forget` on an active transport, or bad input.

## Name a flow

A board lists flows by their id (`VULZ-ACME-12`) and needs a heading for each. Without help it takes the first line it found, which is often a message label such as `status`. An agent that starts work on a flow makes the flow first, in the language of the owner. The command gives the flow its id and prints it (`VULZ-<project.key>-<next number>`); the agent never types or invents an id:

```text
$ bun node_modules/.bin/vulcan flow add --title "Bảng việc cho anh" --why "để anh thấy việc nào chờ anh"
VULZ-ACME-12
```

The number comes from a counter of the project in `vulz.db`, taken in one transaction, so two agents asking at the same moment never get the same id, even after the retention dropped the rows of the flow. A small file `.flow-ids/<key>-<number>` is still made in `.agents/local/events/` for each number, for a guard of an earlier release: keep that folder.

The project needs `project.key` in its config (and `vulcan project sync`). Without it the command refuses and says so. `flow add` always makes a new flow, whatever branch you are on. The branch id only places the other lines (a commit, a pull request) and is what the guards read.

Give what the pane shows when you make the flow, and what is to be done and must hold as lists. Then a board can show them as checklists with a count, not as prose:

```text
$ bun node_modules/.bin/vulcan flow add --title "Sign in with the shared hook" --why "Two apps sign in their own way" \
    --context "Neither app refreshes the token." --next "pnt-vulcan-1 writes the hook" \
    --step "The socket takes the token" --step "Refresh in the network service" \
    --check "Sign in, and the token renews on its own" --app shop --app admin --due 2026-11-08 --ref TICKET-12
VULZ-ACME-12
```

To change a flow that exists, give the id it printed to [`flow set`](#vulcan-flow-set): only what you give changes. A flow with no `flow` line keeps the old heading (the words of its pull request, else of its first line). The rule for agents, which applies only to a project that has `board.events.hooks.use` on, is `V-P02-002` in the [rules reference](/references/rules/base-rules#process-p).

## A flow id

A line carries `flowId` when a flow id is found, in this order:

1. `--flow`
2. `Flow: <id>` in the first line of a sent message
3. a flow id segment in the name of the checked-out branch (`feature/VULZ-ACME-12-events-log`)

The branch is read from `.git/HEAD` without starting git. For a pull request, name the branch with the flow id and pass `--flow <id>` to `event add --type pr`. Only `vulcan event add` checks that the flow exists. A branch that names an unknown one gives a line with no flow. The hooks log what they read and never block.

A flow id is `VULZ-<key>-<number>`: the key is the project's `project.key`, and VULCAN gives the number. Lines written before that, with `F-12`, are not rewritten. The board shows them as `VULZ-<key>-12`, and `--flow F-12` and `--flow VULZ-ACME-12` name the same flow.

## See also

- [vulcan event](/references/commands/event): the log and its fields
- [Event hooks](/references/commands/event/hooks): what the Claude Code hooks log
- [vulcan flow](/references/commands/flow): the states, one example for each task and the refusals
- [vulcan project sync](/references/commands/sync#the-event-hooks): when the hooks are written
