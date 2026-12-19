---
type: Architecture
title: How the hooks fail, in full
description: The complete text on the failure modes of the guard wrapper, why it denies, the pack smoke, the repair lines, and the two project roots, moved from the hooks wiki page, which keeps the table and what a user does.
tags: [architecture, hooks, failure, guards]
---

# How the hooks fail, in full

The hooks reference page holds what a user needs: the table of failure modes and the repair lines. This page holds the full text it was cut from, for a change to the wrapper or the roots.

### How the hooks fail

Several kinds of hook run in every session of every project, so each kind has a stated failure mode.

- **The guard** (`guard.ts claude`, which runs `guard-writes`, `guard-git` and `guard-outside`): there are two tiers. **Tier 1**, the process cannot start or cannot answer (missing package, missing `bun`, a `guard.ts` the installed release does not have, a crash, a kill, past 30 seconds, an answer that is not one JSON line): the wrapper denies every call, a file write included, bar the repair lines `bun install` and `bun node_modules/.bin/vulcan project sync` (with `agent.hooksFolder`, also `bun install --cwd <folder>`, accepted by the wrapper in tier 1 and not by `guard.ts` in tier 2). **Tier 2**, `guard.ts` itself caught a failure (a module that does not load, an input it cannot read): it answers by hand and exits 0. A shell call with a command is denied, a repair line passes, Antigravity's `run_workflow` is denied; a write, an edit or a call that cannot be read (not JSON, no command) asks, and the ask is a deny where asks are held (`guard.asks`, `VULCAN_GUARD_ASKS`, an unreadable or missing manifest, Codex and Cursor); the hand-written answer checks Codex only, so on Cursor it prints an ask (reported to the owner)

`subagent-start` never blocks. `VULCAN_GUARDS=off` switches the git and outside guards and the flow rule off, and never the writes guard; the hand-written answer of tier 2 does not read it.

**Where the project root comes from.** Claude Code sets `CLAUDE_PROJECT_DIR`, and every wrapper builds its path from `${CLAUDE_PROJECT_DIR:-$PWD}`, so a host that reads `.claude/settings.json` without setting the variable (Cursor and Copilot document that they read it) still finds the install when its hooks run from the project root. A set variable always wins, and a missing install still exits 2 for the guard. Without the fallback, an unset variable would point the wrapper at `/node_modules/...`, a missing install, and the guard, `session-start` and `subagent-start` would exit 2, which a host that treats a non-zero exit as a refusal would apply to every call.

**Why the wrapper denies.** A guard that refuses must not be switched off by the same input that breaks it: a line that overflows the stack or runs for minutes can crash the process, and a wrapper that let the call through would switch every guard off. The wrapper runs `guard.ts claude` in the background with a 30 second watcher (no `timeout(1)`: macOS has none), and accepts one answer only: exit 0 and either `{"decision":"allow"}` or a single `hookSpecificOutput` line. Anything else (a non-zero exit, a kill, no output, two lines) is a tier 1 failure and denies the call with exit 2, naming the repair. The cost is a locked-out session on a broken install until you run `bun install` (the repair lines pass, so the first `bun install` of a fresh clone is never blocked) or `bun node_modules/.bin/vulcan project sync`. With `agent.hooksFolder`, the entries `sync` writes depend on the pin alone: a pin that has `guard.ts` gets the one new entry; a pin that has none, or none installed, gets the three entries of release 0.5.0-18 (they work with that release, and fail closed until `bun install`, a repair line), and `sync` warns. The three are deleted in the round after the pin moves past this release.

The guard imports only the modules it needs, not the config loader, the rules reader or `zod`, so a defect in those cannot stop every tool call. The release pipeline's pack smoke runs every hook of the generated settings from the installed tarball (a benign call each, with every copy of `zod` made unresolvable, and with `src/hooks/common/constants.ts` removed, where the guard must deny a shell call, ask about a write and pass `bun install`) and refuses to publish if one fails.

The wrapper exits 2 when `node_modules/@venizia/vulcan` is absent, `bun` is missing from `PATH`, the installed release has no `base/hooks/guard.ts`, or the process fails as above. Claude Code treats exit code 2 as a blocking failure only for a `PreToolUse` hook (the call is blocked); `session-start` also exits 2 but cannot block a session.

If `bun` is missing from `PATH`, the wrapper prints:

```text
vulcan: VULCAN guards unavailable: bun is not on PATH - put bun on PATH (Claude Code may have started without your shell's PATH)
```

When `node_modules` or `bun` is missing, or the process fails, the guard lets `bun install` or `bun i` through, and `bun node_modules/.bin/vulcan project sync`; the agent can then repair the install. The `bun install` forms accept the usual flags: `--frozen-lockfile`, `--production`, `-p`, `--no-save`, `--ignore-scripts`, `--force`, `--verbose`, or `--silent`.

When `node_modules` is missing, the wrapper exits 2 on other commands, while `bun install` exits 0:

```text
$ CLAUDE_PROJECT_DIR=/nonexistent sh -c "<the PreToolUse command from .claude/settings.json>"
vulcan: VULCAN guards unavailable: node_modules/@venizia/vulcan is missing - run bun install (the one command that passes until then)

$ same, with the input {"tool_name":"Bash","tool_input":{"command":"bun install"}}
```

On input that is not JSON, or that carries no command, the guard asks ("A VULCAN guard failed (the input is not JSON), so this call was not checked"), because nothing was checked, or denies with `guard.asks: 'deny'`.

### Where the guard looks for the project

The one guard process finds the project from `CLAUDE_PROJECT_DIR` when the agent sets it (Claude Code and the omp and pi file do; the Antigravity and Codex supervisors drop an inherited one, so another agent's variable is not used). Otherwise it takes the folder of the event: Antigravity's `workspacePaths[0]` (never the `Cwd` of a call, which the model chooses; with none, the folder above the hooks file), Codex's `cwd`. From that folder it walks up to the nearest folder that holds `.agents/local/vulcan.manifest.json`. Only when no folder up the tree holds one does it take the nearest that has `node_modules/@venizia/vulcan` installed (never the package of the `agent.hooksFolder` folder `.agents/guard`). So a package installed in a sub-folder never moves the project off the folder whose manifest is the policy. **Known behaviour:** a folder with neither, inside another project, is that project: the guards read the outer manifest.

**Two roots, on purpose.** The guards and the event hooks do not find the project the same way, and one rule must not replace the other. The guards walk the path **as written** first, then the path with its links followed (`GuardRoot`), looking for the manifest, so the project the session sits in governs and a link out of it can never loosen its policy; a git repository with no manifest inside a project reads the outer project's policy. The event hooks (`event.ts`, `board-context.ts`, `board-stop.ts`) take the payload `cwd` with its links followed and stop at the nearest manifest **or** `.git` (`EventSettings.rootOf`, the rule `vulcan flow` uses), so an event lands in the repository where the files really are: a session opened in a parent folder that works in a child project logs the tool events of that work in the child's log, while its session-level events stay with the folder it was opened in. A `.git` under `.agents/local/worktrees/` or `.agents/local/clones/` is the project's own, so a commit in a worktree of the project still reaches the project's log. With no usable `cwd` in the payload the hooks use the project the agent named (`CLAUDE_PROJECT_DIR`; for Antigravity the folder above the hooks file, and its own events carry a `cwd` only when a command names a `Cwd`). The event root is bounded: a `cwd` counts only when it is the session's project or a folder below it, by its real path; any other `cwd` (another project, a folder above, a link that leads out) is the session's project, so a hook never writes to the log of a project the session was not opened in, and on Antigravity a `Cwd` the model chooses cannot move it. A consequence, said plainly: a session that works in a clone of a dependency (a `.git`, no manifest) has those events dropped, because that folder has no events block. A test pins both answers for one `cwd` (`src/__tests__/events/event-root.test.ts`).
