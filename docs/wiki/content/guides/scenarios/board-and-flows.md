---
title: "Track work with the board and flows"
description: See what each agent is doing and what waits for you, using vulcan flows and the board.
---

# Track work with the board and flows

Prerequisites: a VULCAN project with `project.key` in config (`init` writes one). For the board UI, install `@venizia/vulcan-board` at the exact version of `@venizia/vulcan`:

```bash
bun add -d --exact @venizia/vulcan-board@<version>
```

A flow has a title, numbered steps, and a state: `todo`, `doing`, `waiting`, `ask`, `done`, or `dropped`.

## Commands

```bash
# 1. Create a flow (prints its id, e.g. VULZ-ACME-1, and step numbers)
bun node_modules/.bin/vulcan flow add --title "Sign in with a token" --step "Token" --step "Tests"

# 2. Start and inspect it
bun node_modules/.bin/vulcan flow set VULZ-ACME-1 doing
bun node_modules/.bin/vulcan flow show VULZ-ACME-1

# 3. Mark step 1 done
bun node_modules/.bin/vulcan flow set VULZ-ACME-1 --done 1

# 4. Ask the owner for a decision (later resume with: flow set <id> doing --next "<answer>")
bun node_modules/.bin/vulcan flow set VULZ-ACME-1 ask --next "Keep the old cookie, yes or no?"

# 5. Finish (pass --done or --drop for each remaining open step)
bun node_modules/.bin/vulcan flow set VULZ-ACME-1 done --done 2

# 6. Open the board (live on 127.0.0.1 with a token, or static HTML in .agents/local/reports/board.html)
bun node_modules/.bin/vulcan board serve --open
bun node_modules/.bin/vulcan board show --open
```

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `V-P02-002: a commit with no flow: ...` | Set a flow to `doing`, or name the branch with its id |
| `board: cannot serve`, with `--port` | Port is busy; drop `--port` |
| `ask needs the question for the owner` | Pass `--next "<question>"` |
| `done is refused while N step(s) are open` | Pass `--done <number>` or `--drop <number>` in the same command |
| `board show` or `serve` exits 2 with a `bun add` line | Install `@venizia/vulcan-board` with that command |

## See also

- [Flow command reference](/references/commands/flow)
- [Board command reference](/references/commands/board)
