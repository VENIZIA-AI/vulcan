---
title: vulcan flow
description: How to update the board - make a flow, state where it is, tick its steps, ask the owner, and find out why a commit was refused.
---

# vulcan flow

Use this page when your project tracks its work on the VULCAN board. It shows how to start a flow, keep its state up to date, tick off steps, ask the owner a question, and find out why a commit was refused.

Every command here starts with `bun node_modules/.bin/vulcan`. With atlas, search for this page with `source: vulcan`, or a page of another source can come first. To update the board, state what changed on your flow: `vulcan flow set <id> <state>`, with `--done <number>` for a finished step and `--next "<what comes next>"`.

A **flow** is one piece of work on [the board](/references/commands/board): a title, steps and a state. The board shows what you state and guesses nothing.

## Which flow state to set

To say where a flow is, run `vulcan flow set <id> <state>`. Only a newer statement changes the state. A commit, a merge or a deploy shows on the timeline and changes nothing.

| State | Meaning | A commit passes | The flow is over |
|---|---|---|---|
| `todo` | planned, not started | no | no |
| `doing` | being worked on now | yes | no |
| `waiting` | paused, or waiting for something else | no | no |
| `ask` | waiting for the owner to answer | yes | no |
| `done` | all of it is live | no | yes |
| `dropped` | will not be done | no | yes |

A new flow is `todo`. A flow with no stated state, made by an earlier release, is still read from its lines, and the page says its state is a guess.

## Who writes

- The session that works on a flow states it itself, also when another session made the flow: find its id on the board and run `vulcan flow set` on it.
- Do not make a second flow for the same work.
- A project may agree on its own way of working.

| What is true | Say it with |
|---|---|
| ready, and someone else checks next | `waiting` (or `doing`) with `--next "ready, X checks it next"` |
| blocked on someone | `waiting --next "blocked on X by Y"` |
| the owner has to decide | `ask --next "<question>"` |

Long evidence, hashes and logs belong in a report, not on the board.

## Tasks

Each example uses the id the first one printed.

### Start a piece of work

Make the flow with its steps, then state that you are working on it:

```sh
vulcan flow add --title "Sign in with a token" --step "Token" --step "Refresh" --step "Tests"
vulcan flow set VULZ-ACME-1 doing
```

### Change the order

To change where a flow sits in the list, move it:

```sh
vulcan flow add --title "Docs for the token"
vulcan flow set VULZ-ACME-2 --top
vulcan flow set VULZ-ACME-2 --after VULZ-ACME-1
vulcan flow set VULZ-ACME-2 --end
```

The board keeps one list of the open flows. `done` and `dropped` ones leave the list.

- Flows the list does not name come after those it names. They are ordered by the number in their id (then by the id). So a new flow of the project goes last.
- Before the first move, flows with an order number of an earlier release come first, by that number.
- Flows to do or being done are numbered. One that waits or asks keeps its place without a number.
- A flow that is done or dropped, or older than the board shows, has no place in the order. A move of it is refused.

A move writes the whole list. After the move, the command prints the flows that have a number (to do or being done), in order.

- A flow that was done or dropped and is stated open again takes its earlier place while the list still names it. Otherwise it takes the place its number gives it.
- The command reads no pull requests. A flow that only GitHub or GitLab shows as merged still has a number in the printed order and none on the page.

Two moves at once both stay in the order. A move that finds an order line it did not work with is made again on the newest one.

- When both asked for the same place, or moved the same flow, the one made again last takes it. This holds even if the other was written later.
- The order a command printed may have changed since. Read the list again if the place matters.
- If a move cannot settle it fails and says what it wrote.

### Finish a step

Every step and check has a number. One sequence runs over both, VULCAN gives it, and a number that was given is not given again. `flow add` prints all the numbers. `flow set` prints the numbers of the items it added, marked done, reopened or removed. The board and the reminder show them. Name an item by its number, or by the full id `VULZ-ACME-1.2`.

To mark a step done, or open again after a mistake:

```sh
vulcan flow set VULZ-ACME-1 --done 1
vulcan flow set VULZ-ACME-1 --open 1
```

### Add a step, or remove one that is no longer needed

`--step` and `--check` add an item with the next number. `--drop` removes one; the earlier lines of the log keep it. Do not mark a step done to get rid of it. A flow whose stated state is `done` takes an open step only with a new state, such as `doing`, in the same command.

```sh
vulcan flow set VULZ-ACME-1 --step "Logout"
vulcan flow set VULZ-ACME-1 --drop 4
```

A line of an earlier release carries no numbers: its items are numbered by their place, steps first, and the first command of this release stores those numbers.

While projects that share one log run different releases, a line an earlier release writes drops the numbers. A number may then name another item. Once every line that used a higher number has been removed by a retention limit (age, number of files or size), that number can be given again. Upgrade them together.

### Ask the owner a question, then record the answer

To ask the owner a question on the board, state `ask` with the question in `--next` (it is refused without one). When the answer comes, state the flow again with the answer in `--next`.

```sh
vulcan flow set VULZ-ACME-1 ask --next "Keep the old cookie, yes or no?"
vulcan flow set VULZ-ACME-1 doing --next "No cookie: remove it"
```

### Pause the work

```sh
vulcan flow set VULZ-ACME-1 waiting --next "Waiting for the new key"
```

### Continue a flow after a compaction

After a compaction, or in a new session, go on with the same flow: do not make a second one.

In Claude Code with the event log on, a line at the session start shows the flow your branch names, else the open flow this session wrote last, with its state and current step, or the question it asks the owner. It reads the last three days only, and shows no done or dropped flow; other tools have no such line.

When your flow is not shown, find its id on the board (`vulcan board show`) or with `vulcan event tail --since <date>` (without `--since` it shows the last 24 hours).

Keep a flow in `ask` until the owner has answered, even if you go on meanwhile. For any other open flow, state `doing` only if you go on with it now:

```sh
vulcan flow set VULZ-ACME-1 doing
```

### A part is deployed

Nothing changes: the flow stays `doing` until all of it is live. Log the deploy for the timeline and tick the step.

```sh
vulcan flow set VULZ-ACME-1 doing --done 2
vulcan event add --type deploy --flow VULZ-ACME-1 --summary "refresh is live"
```

### Change the title or another field

Only what you give changes. An empty value clears a field (not the title).

```sh
vulcan flow set VULZ-ACME-1 --title "Sign in with a short token" --why "Cookies leak" --due 2026-12-01
vulcan flow set VULZ-ACME-1 --due ""
```

### Read one flow

`vulcan flow show` prints one flow as the board folds it: its state and since when, who stated it, why it exists, the steps with their numbers, its place in the work order, the pull requests of its lines and its last events. It reads the log and writes nothing.

```sh
vulcan flow show VULZ-ACME-1
vulcan flow show --json --events 20
```

With no id it takes the flow of this session (only Claude Code sets a session id the command can read; Antigravity and omp do not), else the flow the branch names, else the only flow being done. When none can be told it exits 1 and lists the flows being done. An unknown id, an id of another project and bad arguments exit 2 and name the nearest ids; no log yet exits 1. `--json` prints one object with fixed keys and UTC times. The pull requests are the numbers the log holds (`#12`): the log does not keep the repository.

### What writes a line it need not

A command that changes nothing normally writes no line. These are the cases where a line is written anyway, or where a change is refused.

| What you did | What happens |
|---|---|
| you set a `--title` or another field to the value it has, after the last step of a flow was removed | a line is written anyway |
| you changed the title of a `done` flow alone, and its newest line, from an earlier release, has an open step | the change is refused. State it `doing`, or finish the step, in the same command. |

### Finish or drop a flow

When the work is dropped, because it will not be done, state `dropped` and say why in `--next`. When all of it is live, state `done`: it is refused while a step is open, and lists the open ones.

```sh
vulcan flow set VULZ-ACME-1 done --done 1 --done 3
vulcan flow set VULZ-ACME-1 dropped --next "Replaced by the vendor's sign-in"
```

## Numbers from a server

With `allocate: { use: true }` on an [http transport](/references/commands/event/) that is on for you, `flow add` asks that server for the number. When it cannot, the command still makes the flow and says why:

| You see | Meaning |
|---|---|
| `VULZ-<key>-T<8 characters>` | A temporary id. Use it like any flow id, in a branch name too. It gets a number the next time the shipper reaches the server, and the old id keeps working. |
| `a local number` | The server did not take the numbers already given out here, so this one is counted locally and sent later. |

Before it asks, `flow add` sends the numbers the server does not hold: those counted here, and after the url changes those an earlier server gave. A number goes to one server until that server has taken it.

| Case | What happens |
|---|---|
| The server has a number from another copy of the project | The flow here gets a new id; the old id keeps working. |
| That new id is already a flow here | The flow keeps its number, and it is sent again. |
| The answer to a send is lost | The next send looks like another copy's, so the flows sent get new ids. |
| A `flow add` runs while another sends the numbers | It gets a local number, and that send does not count; the next one sends what is left. Under steady parallel use this can take several rounds. |
| A `flow add` is killed just as the server's number is saved | The number is later sent as one of this copy's own, and you may be told it is now another id. No two flows share a number. |
| An answer that is not what the server should say, or a number outside 1 to 999,999,999 | It counts as no answer: nothing is marked. |

Once the numbers are sent, a server that cannot be asked (a token that cannot be read, a halt, a config not yet synced) gives you a temporary id, not a local number.

The server knows this copy of the project by an id kept in `.agents/local/origin`, so a database made again is the same copy. Sending follows the numbers:

| When | What a transport does |
|---|---|
| A flow here was moved from one number to another | It sends the new one, to a parent project too. The stored events keep the old one. |
| Before the allocating entry's shipper sends | It registers the numbers the server does not hold. |
| A `tcp` or `udp` shipper, before those are registered | It waits, 15 minutes at most, and not while the allocating entry is halted. Then it sends anyway. |

## A commit was refused: no flow

A commit is refused when no flow that allows it is found. In a project that logs events, `git commit`, `gh pr create` and `glab mr create` need one:

- the branch names it, such as `feature/VULZ-ACME-1-sign-in`, or
- the message or the body carries `Flow: VULZ-ACME-1`, or
- a flow this session wrote in the last three days is in `doing` or `ask`.

If you really go on with the work, state it: `vulcan flow set <id> doing`. Do not state it only to get a commit through. See [A commit or a pull request needs a flow](/references/commands/event/hooks#a-commit-or-a-pull-request-needs-a-flow).

## Refusals

A refused command exits `2` and writes nothing. It says what to run. Three cases write and still exit `2` (the message says which):

- a change that may have met another one,
- a move that did not settle,
- a command that changes the flow and also moves it when the move is refused: the change stays written.

A command is refused when:

- a text is over its limit: title, why and next 200 characters, context 600, a step or check 200, `--ref` 120 characters, and at most 12 apps of 40 characters each,
- it would leave more than 30 steps or 30 checks,
- a number names no step or check,
- `ask` comes without `--next`,
- `done` comes with open steps,
- the state or the flow is unknown.

## Rare cases

Two commands can change one flow at once:

- Each command writes the whole line from what it read. So if two commands change the same flow at the same time, one change can be lost.
- While a command ran, another line of the same flow may have been written. A command that sees such a line after it wrote says so and exits with an error. Then read the flow again and run what is missing. The command does not repeat the change itself.
- That report can be false, because the other writer may already have seen this line. Also, the command cannot see a line that was written after it looked.
- A change of steps does not undo a state stated in the meantime. The newest statement holds.

A statement carries the time it was made:

- A time before 1970 is bad. A time in or after the year 9999 is bad. Any other time is good. A statement with a bad time can refuse a commit and never open one.
- A `todo`, `waiting`, `done` or `dropped` with a bad time holds only when the flow has no statement with a good time. Of two such statements, the later line holds. The page shows no age for such a flow.
- A `doing` or `ask` with a bad time is ignored. The flow is then read from its other lines, and a question stated that way is not shown. State the question again with `vulcan flow set`.
- An `ask` with a good time stays until a newer statement with a good time answers it.

## What reminds you

In Claude Code, with the event log on:

- **A line at each prompt and session start**, also after a compaction: your flow, its state, its current step and the command. With no open flow it says how to start one. A flow in `ask` says to record the answer.
- **One reminder at the end of a turn**, at most once per turn: it comes when you edited files with a tool more than 30 minutes after both your last flow line and your last reminder. A session that has written no flow line and has had no reminder gets it at its first edit.
- **A refused commit** until a flow is found (above).

Nothing checks that what you state is true, notices a question asked only in chat, or sees files changed by shell commands. Other tools have the refused commit and the error messages only.

## See also

- [vulcan event](/references/commands/event/) - the log under the board
- [vulcan board show](/references/commands/board) - the page
