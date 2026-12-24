---
title: "When a guard blocks a command"
description: Know why a guard stopped a command and what to do next.
---

# When a guard blocks a command

A guard reads a command before it runs and either refuses it or asks a human to confirm.

## Steps

1. **Read the rule id and message.**
   - If the refusal says `Write it again: ...`, apply that exact fix (for example, `gh pr create --base <branch>` for `V-W00-001`).
   - If it says to hand the command to the owner, give the owner the exact command. Do not reword or split it to get past the guard.
2. **Confirm asks carefully.** Approve an ask only when you asked for that exact command. Agents that cannot ask (such as Codex and Cursor) turn asks into denials.
3. **Resync if the local manifest is missing or unreadable.** In a project with `.configs/vulcan.config.*`, a missing `.agents/local/vulcan.manifest.json` denies every ask and every write outside the project. An unreadable manifest denies every ask and drops the project patterns. Run:

```bash
bun node_modules/.bin/vulcan project sync
```

4. **Repair a failing guard.** While a guard cannot run, shell calls are refused (other calls ask, or deny if held); `bun install`, `bun i`, and `bun node_modules/.bin/vulcan project sync` are allowed through:

```bash
bun install
```

## Common errors and fixes

| Cause | Next step |
| --- | --- |
| Force-push or delete of `develop` or `main` (`V-W00-001`) | Use a new branch and a pull request |
| Commit with no flow (`V-P02-002`) | Set a flow `doing` or add one ([flows](/guides/scenarios/board-and-flows)) |
| Deploy, DB write, or mutating `curl` (`V-W01-001`, `V-W01-002`) | The guard asks (unless asks are held as denials). Write the script or manifest and hand it over |
| Write outside the project (`V-B01-001`) | Write under `.agents/tmp` |
| Unclosed quote, substitution, heredoc, or unsupported shell syntax | Rewrite with literal program names and paths |
| Missing or unreadable local manifest | Run `bun node_modules/.bin/vulcan project sync` |
| Guard failed to run | Run `bun install` |

Guards catch accidents. They are not a sandbox, so keep branch protection enabled on the remote.

## See also

- [Hooks and guards](/guides/core-concepts/hooks-and-guards)
- [Hooks reference](/references/hooks/)
