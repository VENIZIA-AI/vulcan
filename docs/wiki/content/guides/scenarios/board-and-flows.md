---
title: "Track work with the board and flows"
description: "See what each agent is doing and what waits for you, using vulcan flows and the board."
---

# Track work with the board and flows

Goal: see what each agent is doing and what waits for you.

## What you need

- A VULCAN project with a `project.key` in its config (`init` writes one). It names the flow ids.
- To open the board, the board package at the same version as VULCAN:

```bash
bun add -d --exact @venizia/vulcan-board@<the version of @venizia/vulcan>
```

> [!NOTE]
> The output shown comes from the source code and the reference pages, not from a fresh run.

A flow is one piece of work: a title, steps and a state. The states are `todo`, `doing`, `waiting`, `ask`, `done` and `dropped`.

## Commands

### 1. Add a flow

```bash
bun node_modules/.bin/vulcan flow add --title "Sign in with a token" --step "Token" --step "Tests"
```

It prints the flow id, such as `VULZ-ACME-1`, and a `steps and checks:` line with the step numbers. Use your own id below.

### 2. Start the work

```bash
bun node_modules/.bin/vulcan flow set VULZ-ACME-1 doing
```

It prints an id. To read the flow back, run `flow show`:

```bash
bun node_modules/.bin/vulcan flow show VULZ-ACME-1
```

The output holds lines such as these:

```text
VULZ-ACME-1  Sign in with a token
state: doing since ...
[ ] 1 Token
[ ] 2 Tests
```

### 3. Mark a step done

```bash
bun node_modules/.bin/vulcan flow set VULZ-ACME-1 --done 1
```

`flow show` now prints `[x] 1 Token`.

### 4. Ask the owner a question

```bash
bun node_modules/.bin/vulcan flow set VULZ-ACME-1 ask --next "Keep the old cookie, yes or no?"
```

The board lists the flow as waiting for the owner. When the answer comes, set `doing` again with the answer in `--next`.

### 5. Finish the flow

```bash
bun node_modules/.bin/vulcan flow set VULZ-ACME-1 done --done 2
```

A finished flow leaves the list of open flows.

### 6. Look at the board

Serve a live board on 127.0.0.1:

```bash
bun node_modules/.bin/vulcan board serve --open
```

This prints an address with a token.

Or build one HTML file:

```bash
bun node_modules/.bin/vulcan board show --open
```

This writes the file to `.agents/local/reports/board.html`.

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `V-P-13: a commit with no flow: ...` | Make or find the flow and state it doing, or name the branch with its id. |
| `board: cannot serve`, with `--port` | The port is busy and a board may already run there. Drop `--port`. |
| `ask` without `--next` is refused | Pass `--next` with your question. |
| `done` with open steps is refused | Mark the steps with `--done` in the same command. |
| `board show` or `serve` exits 2 and prints a `bun add` line | Install the board package with that command. |

## See also

- [Flow command reference](/references/commands/flow)
- [Board command reference](/references/commands/board)
