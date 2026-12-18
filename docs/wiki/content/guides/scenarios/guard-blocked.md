---
title: "When a guard blocks a command"
description: "Know why a guard stopped a command and what to do next."
---

# When a guard blocks a command

Goal: know why it stopped and what to do next.

A guard reads a command before the agent runs it. It refuses the command, or asks you. Nothing has run yet. You need the rule id and the message it printed.

> [!NOTE]
> The messages shown come from the guard source code, not from a fresh run.

## Steps

### 1. Read the rule id and message

The refusal looks like this:

```text
This command is refused by the base rules:
  - V-W00-001: 'gh pr create' names no --base, so the pull request targets the default branch

Nothing was run. Write it again: pass --base <branch>, the branch the project takes its changes on.
```

If it says "Write it again", do that exact fix. For the example above, pass the base branch:

```bash
gh pr create --base <branch>
```

When a message says to hand the command to the owner, give the owner the exact command. Do not reword or split it to get past the guard.

### 2. Handle a command that needs a human

The ask looks like this:

```text
This command needs a human to confirm:
  - V-W00-001: a force-push rewrites history others may have pulled

Confirm only if the owner asked for exactly this.
```

Confirm only what you asked for. An agent that cannot ask, such as Codex, shows an ask as a refusal.

### 3. Sync the local manifest when it is missing

```bash
bun node_modules/.bin/vulcan project sync
```

Without this file, every command that would ask is refused. This command is let through.

### 4. Reinstall dependencies when a guard failed

```bash
bun install
```

While a guard cannot run, shell calls are refused. `bun install` is one of the repair lines that passes.

## Common errors and fixes

| Cause | Next step |
| --- | --- |
| Force-push or delete of develop or main (V-W00-001) | Use a new branch and a pull request |
| This stages N changed paths at once (more than 50) | Use `git add` on the files you mean |
| A commit with no flow (V-P02-002) | State your flow `doing`, or add one ([flows](/guides/scenarios/board-and-flows)) |
| Deploy, database write, curl that sends data (V-W01-001, V-W01-002) | The guard asks. Write the script or manifest and hand it over |
| Write outside the project (V-B01-001) | Write under `.agents/tmp` |
| A quote, substitution or heredoc that does not close, or a form the guard does not follow | Write the line with literal program names and paths |
| The local manifest is missing | Run `bun node_modules/.bin/vulcan project sync` |
| A VULCAN guard failed | Run `bun install` |

Guards catch accidents. They are not a sandbox, so keep branch protection on the remote.

## See also

- [Hooks and guards](/guides/core-concepts/hooks-and-guards)
- [Hooks reference](/references/hooks/)

