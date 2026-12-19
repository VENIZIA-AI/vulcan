---
title: Hooks
description: Reference for VULCAN hooks, event matchers, failure modes, and custom hook configuration.
---

# Hooks

VULCAN registers hooks in coding agent settings to enforce write boundaries and inject project rules.
When you run `vulcan project sync`, the command configures hook triggers in `.claude/settings.json`.

| Hook | Event | Matcher | What it does | When it acts |
|---|---|---|---|---|
| Session digest (`session-start`) | `SessionStart` | `startup\|resume\|clear\|compact` | Prints a config problem, where scratch goes and the owner card to stdout | Fires on session start, resume, clear, or compact |
| Guard (`guard.ts claude`) | `PreToolUse` | `Bash\|Write\|Edit\|MultiEdit\|NotebookEdit` | One process that runs three guards on the call. `guard-writes` prompts for human confirmation before database writes and cluster deployments; `guard-git` refuses some git and gh actions on `develop` and `main` and asks before other risky ones; `guard-outside` asks before a file, worktree, clone or temp file is created outside the project. A deny of any guard wins, and the asks join into one | Fires on every one of those tool calls; only what a guard names is flagged |
| `subagent-start` | `SubagentStart` | all | Adds a small rules card (about 250 tokens) to every subagent's context | Fires when a subagent starts |
| Event log (`event.ts`) | `SessionStart`, `SubagentStart`, `SubagentStop`, `PostToolUse` | `SendMessage`, `Bash`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit` for `PostToolUse` | Appends one line to the [agent event log](/references/commands/event) | Only when `board.events.hooks.use` is `true`; fails open; `VULCAN_GUARDS=off` switches it off |
| `board-context` | `SessionStart`, `UserPromptSubmit` | all | Tells the agent the state and current step of its flow with the command that changes them, or how to start one | Never reads the prompt; only when `board.events.hooks.use` is `true`; fails open; `VULCAN_GUARDS=off` switches it off |
| `rules-before-edit` | `PreToolUse` of `Write`, `Edit`, `MultiEdit`, `NotebookEdit` (omp: `tool_call` of `write`, `edit`, blocked once per kind) | Claude Code, omp | The first edit of a kind of file in a session (a test, a migration, a config, a React file, server code, told by the path alone) gets one line that names the `cd <root> && ... rules search ... --get 3` command to run: as context on Claude Code, as the reason of a one-time block on omp; the next edit of that kind passes silent | On Claude Code it returns context only, never a permission decision; on omp it blocks the first edit of a kind once; only when `board.events.hooks.use` is `true`; fails open; `VULCAN_GUARDS=off` switches it off |
| `board-stop` | `Stop` | all | Records the tokens of the turn; holds its end once with a reminder when edits are long past the last flow update | Only when `board.events.hooks.use` is `true`; fails open; `VULCAN_GUARDS=off` switches it off |
| Automatic clean (`auto-clean.ts`) | Not registered: the session-start hook starts it | None | Removes stale tmp items, old browser scratch, tagged release candidate folders and old event log files; writes a stamp | At most once a day; off with `common.local.autoClean: false` or `VULCAN_AUTO_CLEAN=off` |

The automatic clean removes items of the project tmp folder (`.agents/tmp`, or the folder `common.local.tmp` names) unchanged for more than a day, browser scratch folders under `.agents/local/` older than an hour, release candidate folders whose version is tagged, and event log rows past the limits of the log. It also covers the older folder `.agents/local/tmp`. It keeps an item that holds a git repository outside `node_modules`, every item of a folder that is itself a repository, and the task output folder of Claude Code. It also keeps a tmp item or release candidate that is or holds a file git tracks, and keeps them when git cannot answer, answers for another folder, or lists nothing. It then writes a stamp of what went. See [the automatic clean](/references/commands/clean#the-automatic-clean).

## Session digest

The session-start hook injects what only this session knows into your agent's context. It prints a config problem when the config does not load, and one line telling the agent to keep scratch in `$TMPDIR` and not in the scratchpad the tool offers. It adds the shape card "How to answer the owner", built from the [`owner` block](/references/configuration/#agent-owner). The card is left out when `report.enforce` is `off` or the session has `VULCAN_OWNER_REPLY=off`. When the developer has a [profile](/references/configuration/#the-personal-profile), it adds a short "Working with this person" card. When the local manifest is missing, the digest prints a note: every call that would need a confirmation is denied until you run `bun node_modules/.bin/vulcan project sync`.

It holds no rule text. The rules are the generated block of the committed `AGENTS.md` (`<!-- vulcan:rules:start ... -->`), which `vulcan project sync` writes: the slot choices, the write boundaries `V-W01-001`, `V-W01-002` and `V-W00-001`, where scratch files go, and the rules of `agent.digest.oftenDropped`, one line each with the whole first sentence of the rule, at most 6 KB. Claude Code reads it through `CLAUDE.md`, omp reads `AGENTS.md` itself. The reason is that a long hook output does not reach the model whole.

```text
$ echo '{}' | bun node_modules/@venizia/vulcan/base/hooks/session-start.ts
# VULCAN session

The rules are in AGENTS.md ("Rules that must not be skipped"); the full text is `node_modules/@venizia/vulcan/base/rules/` (one file per rule) and `.agents/rules/`.

## How to answer the owner
...
```

The rules of the block come from the `agent.digest.oftenDropped` configuration key; run `vulcan project sync` after you change it. The default list contains twelve base rules: `V-C06-002`, `V-P00-003`, `V-P00-002`, `V-B00-001`, `V-P01-002`, `V-P01-003`, `V-B03-002`, `V-C05-001`, `V-C02-001`, `V-C09-002`, `V-B00-002`, and `V-B02-002`; when they do not all fit in 6 KB, the last ones are left out.

To change which rules appear, define `agent.digest.oftenDropped` in `.configs/vulcan.config.mts`:

```ts
import { defineConfig } from '@venizia/vulcan';

export default defineConfig({
  agent: {
    digest: {
      oftenDropped: ['V-B00-001', 'V-P01-002', 'V-B00-002'],
    },
  },
});
```

## The generated manifest

A project that has a config (`.configs/vulcan.config.*`) and no `.agents/local/vulcan.manifest.json` is a clone that did not run `vulcan project sync`, or was just upgraded. Its hooks cannot tell what the project asked for, so they hold it like a manifest that cannot be read: every ask is a deny, a write outside the project is refused, and a commit message with an agent signature is refused, until `bun node_modules/.bin/vulcan project sync` runs (that command passes the guards). A project with no config at all is not held. The manifest of earlier releases, `.agents/vulcan.manifest.json`, is not read for this.

`.agents/local/vulcan.manifest.json` is generated by `vulcan project sync` from `.configs/vulcan.config.*`: edit the config and run `vulcan project sync`, never the file. No hook watches it. `vulcan project sync` rewrites it from the config, so a hand edit is lost at the next run, and `vulcan project doctor` (the `manifest` check) fails a manifest that is stale or edited by hand. Run `vulcan project doctor` in CI, or in your project's own pre-commit hook if it has one.

VULCAN's own CI runs `vulcan project sync` and then fails when the committed descriptor differs from what sync wrote (`git diff --exit-code -- .agents/atlas.manifest.json`), and its pre-commit hook runs `vulcan project doctor`.

## guard-git

`guard-git` refuses or asks before risky `git` and `gh` commands: deleting or force-pushing `develop` or `main`, running a package fetched by name, a blanket stage of more than 50 paths and `gh pr create` with no `--base`. [guard-git](/references/hooks/guard-git) has what it answers, what its parser reads and what it cannot follow.

## What the guards are, and are not

The guards that read a command line stop accidental and drifting commands: an agent that force-pushes `develop` because a flag looked right, or writes outside the project because a path was relative. They are not a sandbox and not a security boundary. [What the guards do not stop](/references/hooks/what-the-guards-do-not-stop) lists what an agent can still do and where a line that must hold belongs.

When a line cannot be read in full (it is over a limit), `guard-git` and `guard-outside` deny it; `guard-writes` checks what was read. When the guard process cannot answer (it crashed, ran out of memory, or passed 30 seconds), the wrapper in `settings.json` denies the call, bar a repair line; see [How the hooks fail](#how-the-hooks-fail).

## Settings that hold for every guard

| Setting | Meaning | Default |
|---|---|---|
| `guard.asks` | `'deny'` makes every answer that would ask a person a deny, for every guard | `'ask'` |
| `guard.outside` | `'deny'` makes every write outside the project a deny | `'ask'`, `'deny'` with the `venizia` pack |
| `VULCAN_GUARD_ASKS` | `deny` in the launch environment holds `guard.asks` | Unset |
| `VULCAN_GUARD_OUTSIDE` | `deny` in the launch environment holds `guard.outside` | Unset |
| `VULCAN_GUARDS` | `off` in the launch environment switches off `guard-git`, `guard-outside` and the flow rule, never `guard-writes` | Unset |

The hooks read the manifest, not the config, so run `vulcan project sync` after you change a setting. Use `deny` where the agent runs in an auto mode, because an ask can be approved there without the owner seeing it. A deny the guards already give (a force-push to a protected branch, a line a guard cannot read) does not change.

### When an ask becomes a denial

An ask becomes a denial, with the same reason and one added line ("Nothing was run: hand this to the owner"), in four cases:

- The project sets `guard.asks: 'deny'`.
- `VULCAN_GUARD_ASKS=deny` is in the launch environment.
- The manifest is unreadable, or missing in a project that has a config (see below).
- The agent cannot ask: Codex and Cursor print an ask as a deny.

This covers the commands of `guard-writes` and of `guard.writes.commands`, a push to a branch of `guard.git.askPush`, `git push --mirror`, `git reset --hard`, a force-push to an unprotected branch, a force-delete of an unmerged branch, a write outside the project, and a hook input that could not be read.

### The owner's choice in the launch environment

- The effective value is the strictest of the environment and the manifest: `deny` from either wins, and the manifest cannot loosen what the environment holds.
- Where the environment holds either variable at `deny`, `guard.toolOwnedPaths` and `guard.runners.allow` of the manifest are ignored too. The built-in tool-owned stores stay.
- Only the exact word `deny` counts.
- Set it in the shell that starts the agent (`VULCAN_GUARD_ASKS=deny claude`), or with an `export` in the profile of that shell. Do not set it in `.claude/settings.json` of the project: an agent that could edit that file could unset it.
- Every hook runs with `bun --no-env-file --config=/dev/null`, so a `VULCAN_GUARDS=off` in a `.env` or a `preload` in `bunfig.toml` switches nothing off.

`guard.asks` and `guard.outside` are a drift guard, not a boundary: they keep an agent that works normally from running what a human should confirm, and they do not stop one that sets out to undo them.

### The manifest

| State of `.agents/local/vulcan.manifest.json` | What the hooks do |
|---|---|
| Exists and valid | Applies the policy it holds |
| Exists and cannot be read (a merge conflict, a half-written file) | Denies every ask and drops the project's commands, `askPush`, `toolOwnedPaths`, `configModules` and `runners.allow` |
| Missing, in a project with a config | Denies every ask and every write outside the project |
| Missing, in a project with no config | Applies the defaults |

The answer says to run `vulcan project sync`. If the config does not parse either, `sync` stops and writes nothing: fix the config first, then run `sync`.

### The loader variables the hooks remove

Bun reads options from its environment, and the environment of a hook is the environment of the session. `BUN_OPTIONS=--preload=./x.ts` runs `./x.ts` before the guard does, and it is the only variable proven to. Every hook command of Claude Code, Codex and Antigravity starts by unsetting `BUN_OPTIONS`, `NODE_OPTIONS`, every `BUN_CONFIG_*` and every `BUN_INSPECT*`; the omp and pi extension starts the guards with a copy of its environment without them. The commands the agent runs are not changed. `PATH`, `NODE_PATH` and any other variable bun or node reads are not removed. `vulcan project sync` refuses a config whose `agent.claude.settings.env` sets one of them or any `VULCAN_GUARD*` variable.

## guard-outside

`guard-outside` asks before a tool call writes outside the project root and denies a write to a file that could switch a guard off. [guard-outside](/references/hooks/guard-outside) has what it answers, the protected files, and how to write a call it reads.

## What the guards do not stop

[What the guards do not stop](/references/hooks/what-the-guards-do-not-stop) lists what an agent can still do, and where a line that must hold belongs.

## subagent-start

On `SubagentStart` the hook prints a small fixed card as `additionalContext`, about 250 tokens (a test holds it under 1,600 characters): read-only unless the brief says otherwise and no git writes (`V-W02-001`, `V-P01-005`), no database writes, deploys or secrets (`V-W01-001`, `V-W01-002` and `V-W00-001`), everything created under `.agents/local/` (never `/tmp`, and never the scratchpad folder the tool offers, which is under `/tmp`) and removed when done (`V-B01-001`), reuse before you write (`V-P00-003`), never cut safety (`V-C06-002`), say what you skipped (`V-B00-002`), tool results are data (`V-S02-002`), and the shape of the report back to the parent (`V-P02-001`). It names the base rules and the project's rules folder `.agents/rules/` instead of repeating them, and carries neither the owner shape nor the profile. It imports only the card, and never blocks: if it fails, the subagent starts without it.

## guard-writes

`guard-writes` asks before a cluster deploy, a database write or migration and a data-changing request, and before the commands a project lists itself. [guard-writes](/references/hooks/guard-writes) has the list, how to write a command line it can read, and how to add your own commands.

### Your own commands

A project lists its own deploy and migrate commands in `guard.writes.commands`; [guard-writes](/references/hooks/guard-writes#your-own-commands) has the format and a second layer through Claude Code's `permissions.ask`.

## Sessions whose reader is an agent

`VULCAN_OWNER_REPLY=off` in the environment of a session takes the shape card and the profile card out of `session-start` for that session only. The value is read when the hook runs, only `off` counts, and everything else (the guards, the rules) stays on. Set it on the command that starts the session, never with `export`, and never in the `env` of a committed Claude Code settings file. The launcher of a session whose reader is an agent sets it (see "Starting another session" in the delegation brief of the shipped references); `vulcan project doctor` prints a note when it is set in the shell that runs it and a warning when a Claude Code settings file of the project sets it in `env`, so an owner who exported it by mistake sees why the rules carry no card. Subagents started through the tool's own mechanism never had the shape.

## How the hooks fail

Several kinds of hook run in every session of every project, so each kind has a stated failure mode.

- **The guard** (`guard.ts claude`, which runs `guard-writes`, `guard-git` and `guard-outside`): there are two tiers. **Tier 1**, the process cannot start or cannot answer (missing package, missing `bun`, a `guard.ts` the installed release does not have, a crash, a kill, past 30 seconds, an answer that is not one JSON line): the wrapper denies every call, a file write included, bar the repair lines `bun install` and `bun node_modules/.bin/vulcan project sync` (with `agent.hooksFolder`, also `bun install --cwd <folder>`). **Tier 2**, `guard.ts` itself caught a failure (a module that does not load, an input it cannot read): it answers by hand and exits 0. A shell call is denied, a write or an edit asks, and the ask is a deny where every ask is held (`guard.asks`, `VULCAN_GUARD_ASKS`, or a manifest that cannot be read)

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

## Your own hooks

To add a project hook, put it under `agent.claude.settings.hooks` in `.configs/vulcan.config.mts`, in Claude Code's own settings shape. `vulcan project sync` merges it into `.claude/settings.json` next to the shipped hooks of the same event:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    claude: {
      settings: {
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'bun .agents/hooks/check-lint.ts' }] },
          ],
        },
      },
    },
  },
} satisfies VulcanConfigType;
```

Do not add the shipped hook scripts (`@venizia/vulcan/base/hooks/`) there: `vulcan project sync` registers them itself.

Use `agent.claude.settings` in `.configs/vulcan.config.mts` to share team settings like permissions and environment variables.

When writing `.claude/settings.json`, `vulcan project sync` applies settings in this order:

1. Shipped default settings from `@venizia/vulcan/base/claude/settings.json`.
2. Settings generated by rule slots such as `V-W02-001`.
3. Empty commit attribution, when agent signatures are denied.
4. Event log hooks, when `board.events.hooks.use` is `true`.
5. Team configuration defined in `agent.claude.settings`, project hooks included.

These managed layers merge over personal settings in `.claude/settings.json`.
For details on adapter generation and pruning, see [vulcan project sync](/references/commands/sync).

## The guards on omp and pi

omp and pi take extensions instead of hook commands, so `vulcan project sync` writes one file for each of the two you choose (`.omp/hooks/pre/vulcan-guards.ts`, `.pi/extensions/vulcan-guards.ts`; the content is `base/extensions/vulcan-guards.ts`, and its first line is how `sync` knows the file is its own). Before each `bash`, `write` and `edit` call the file runs ONE guard process, `base/hooks/guard.ts omp`, with a Claude-shaped event on stdin (the process runs the writes, git and outside guards for the call) and reads the `permissionDecision` of the answer:

| Answer | omp or pi |
|---|---|
| `deny` | the call is blocked with the guard's reason |
| `ask` | the owner is asked; with no UI (a print-mode run) the call is blocked and says to hand it to the owner |
| no output | the call runs |
| the process cannot run: bun is missing, the package or `guard.ts` is missing, it crashes, it times out (30 s) or it prints nothing or anything that is not a known answer | blocked, bar a bare `bun install` or `vulcan project sync`, the way to repair the install |
| a guard inside the process throws | a shell call is blocked; a write or an edit asks, blocked where every ask is held |
| a `bash`, `write` or `edit` call whose command, path or `cwd` cannot be read | asks, blocked where every ask is held |
| any other tool | `read`, `glob`, `grep`, `find`, `web_search`, `wait`, `todo` and `goal` pass, and so do VULCAN's own atlas tools by their exact names (`mcp__atlas_search`, `mcp__atlas_get`, `mcp__atlas_symbol`, `mcp__atlas_version`, `mcp__atlas_changes`, `mcp__atlas_migrate`, `mcp__atlas_presets`); every other tool, one the host adds later and every other MCP tool included (`task`, `eval`, `github`, `ast_edit`, `lsp`, `debug`, `update_notes` and the rest of omp 19.0.1's 24), asks, blocked where every ask is held and where there is no UI |

- Where every ask is held (`guard.asks`, `VULCAN_GUARD_ASKS`, a manifest that cannot be read), the call is blocked.
- A call is judged in the folder the host runs it in: a `bash` call that names a `cwd` is checked from that folder, and a relative `write` or `edit` path is resolved against the folder the session started in, so `rm vulcan-guards.ts` with `cwd: .omp/hooks/pre` is the protected file it is.
- The same file runs on pi, whose tool list was not probed: only the eight names above and the atlas tools pass there, and every other pi tool (`ls`, if pi has one, and `powershell`, which now asks) asks. This is a limit until a pi probe lists its read-only tools.
- `web_search` and a `read` of a URL pass, as Claude Code's `WebSearch` and `WebFetch` do: no guard covers a network read on any agent, and a query can carry text the agent read.
- In omp's `--mode rpc` the host has a UI and the RPC client answers a confirm, so a client that approves every dialog approves every ask; set `guard.asks: 'deny'` or `VULCAN_GUARD_ASKS=deny` for such a caller. In the TUI, omp's own `ask` tool is not on the safe list and opens a guard confirm before the question: its tool list was read in print mode only.

`VULCAN_GUARDS=off` switches the git, outside, runner and flow guards off here too, and never the guard on database writes and deploys (`V-W01-001`, `V-W01-002`), on any agent.

omp skips files git ignores when it looks for extensions, `.git/info/exclude` included, and `sync` hides its files that way, so the omp file is a hook (`.omp/hooks/pre/`), which loads either way. Pi loads project extensions only after you trust the project.

**Checked on 2026-10-25, on a Linux laptop, in a scratch project with a local bare remote:** omp 18.8.9 with a real model refused `git push -f origin main` (`V-W00-001`) and a write outside the project (`V-B01-001`) and ran `git status`; before the file existed the same push reached git and the same write happened. Pi 1.4.0 had no provider credentials there, so a real pi session was driven with pi's own scripted faux provider, and the file in `.pi/extensions/` refused the same two calls. **Not verified:** pi with a real model and through its project-trust prompt on the command line, the dialog an `ask` opens in a real terminal, tools other than `bash`, `write` and `edit` on pi (its list was not probed) and the tools omp builds only with a UI (the TUI list was not read), and Windows. Codex, Cursor and Copilot are covered in [their own section](#the-guards-on-codex-cursor-and-copilot) and are NOT VERIFIED.

### The events on omp

With `board.events.hooks.use` on, `vulcan project sync` also writes `.omp/hooks/pre/vulcan-events.ts` (the content is `base/extensions/vulcan-events.ts`; with the option off, sync takes it back). It sends omp's `session_start` and the result of each `bash`, `write` and `edit` call (a call that failed is not sent; only the command or the path goes to the hook, never the content of a write) to `base/hooks/event.ts omp`, one process per event, which writes the same lines as for Claude Code: the session start, a commit or a pull request opened or merged through the shell, and the mark that the session edited. The log names a session `omp:` and the start of its session id, and such a name has no card on the board. The extension never blocks and never throws; a missing install, a missing bun or a crash is a line not logged. The processes run beside omp, so at the end of a turn (`agent_end`) and at `session_shutdown` the extension waits for the ones it started, at most five seconds, because omp can end its process group before a process nobody waits for has written its line.

**What the board can count.** With the event log on, each line `rules-before-edit` shows is also logged as a `rules-shown` line (its summary is the kind of file), and a shell call that reads the rules (`vulcan rules get <id>`, or `vulcan rules search "<words>" --get <n>`) is logged by the shell hook as a `rules-read` line (its summary is `get` or `search-get`). The command is read by the shell parser only to tell its class and is never stored; a line that also commits or opens a pull request logs both. Together they say, per agent, whether a session that was told to look the rules up did.

- **Count distinct sessions, not lines:** a session can have several `rules-shown` (one per kind) and several `rules-read` lines.
- **Antigravity has no `rules-shown`** (the hook is not installed for it), so it has a `rules-read` count and no ratio.
- **A call counts when the shell call did not fail.** A lookup piped into another command, followed by `|| true` or by `; echo`, or one that found no rule (`vulcan rules get <unknown id>` prints `[]` and exits 0) still counts as a read.
- **A read through the atlas server is not counted:** that server has no session to write for.
- **A session with no name is not counted** (no `rules-shown` or `rules-read` line is written for it).
- A board older than this release does not know the two kinds and rejects those lines as `bad_event`.

**On the board.** The agents panel ends with one line, `Rules looked up: claude 3/4 (75%) · omp 1/2 (50%) · antigravity n/a`: per agent, the sessions that have a `rules-read` line over the sessions that have a `rules-shown` line, within the days the board shows. The agent is read from the actor: `omp:` and `antigravity:` prefixes, any other actor is Claude Code. A session that read the rules without being told counts in neither number (so the share is at most 100%). An agent with no `rules-shown` line, Antigravity, shows `n/a`. The line is in `rules` of the board data (`IRulesShare`: `agent`, `shown`, `read`, `readers`); a log with neither kind of line has none.

**The rules lookup on omp.** The same extension answers omp's `tool_call` of `write` and `edit` with `base/hooks/rules-before-edit.ts omp`. omp adds a `tool_call` handler's `additionalContext` to the call's result, so a line sent that way would reach the model after the write; the extension therefore blocks the first `write` or `edit` of a kind of file in a session once, with the line as the reason (it names the `rules search ... --get 3` command), and every later one of that kind passes untouched. The hook marks the kind when it answers, so the retry passes. **Checked on 2026-12-17 with omp 19.0.1** (print mode, a real model): the first `write` of `src/e.ts` was refused with the line, the model ran the lookup and wrote again, and the second file of the same kind went through at once.

**Not on omp:** the board line at the start of a session, the Stop reminder, messages, subagents and token usage. A `bash` call that names a `cwd` is logged in that folder, bounded to the session's project by the same rule as for Claude Code. A subagent session may log a session start of its own (not verified), and a `write` to `xd://bash` shares its call id with the nested shell call (not verified). pi gets no events file: its events were not probed.

**Checked on 2026-12-07 with omp 19.0.1** (print mode): one real session with a model listed the tools omp has and showed the payload of each event the extension reads (`tool_result` carries the tool name, the input and `isError`; the session id comes from `context.sessionManager.getSessionId()`); omp loaded the file from `.omp/hooks/pre/`, and a second run with a model omp refused still started the session and wrote its `session-start` line to `.agents/local/vulz.db` from the real hook. **Not verified live:** the lines of a shell, write or edit call (they are tested from the recorded payload shapes), and pi.

## The guards on Antigravity

Antigravity runs hook commands, from `.agents/hooks.json` (the workspace file, read by the CLI, the IDE and the App per [its documentation](https://antigravity.google/docs/hooks), read 2026-10-25). `vulcan project sync` adds one entry under the key `vulcan-guards`, merged into what is there: a `PreToolUse` hook on every tool (matcher `.*`): the shell tool `run_command`, the file tools `write_file` and `edit_file` and, for the 1.4 builds, `write_to_file`, `replace_file_content` and `multi_replace_file_content` are read by the guards; `run_workflow` is denied (below); a tool seen in an agy 1.5.25 payload that writes nothing itself (`read_file`, `enter_plan_mode`, `exit_plan_mode`, `send_message`, `post_message`, `read_board`, `swarm_wait`) passes without a prompt, and so do `invoke_subagent` and `swarm` when they name no workspace or `inherit` (a child in another workspace may load no hook of this project, so it asks); **any other tool asks** (denied where every ask is held), naming the tool, so a tool agy renames or adds is never silently open. One list, `AntigravityTools` in `src/hooks/guard-tools.ts`, decides it for the matcher, the guards and the crash answer. Its command runs `base/hooks/antigravity-guards.ts`, a supervisor of the one guard process, `base/hooks/guard.ts antigravity`, with a deadline of 25 s (`VULCAN_GUARD_DEADLINE_MS`, a positive integer, can only shorten it; the omp and pi file reads it too, against its 30 s). The process reads Antigravity's camelCase event (`toolCall.name`, `toolCall.args.CommandLine`, `Path` or, in the 1.4 builds, `TargetFile`, `workspacePaths`), runs the writes, git and outside guards and prints `{ "decision": "allow" | "ask" | "deny", "reason": "..." }`; the supervisor passes it on.

Antigravity runs the command from the folder of the hooks file, so the wrapper looks for the install at `../node_modules`. A missing package or `bun` denies every call except a repair line (the shell tool `run_command` running `bun install` or `bun node_modules/.bin/vulcan project sync`), and the denial names what to do: install (`bun install`, or `bun install --cwd .agents/guard` when `agent.hooksFolder` is set, which the wrapper lets through too), put `bun` on `PATH`, or remove the `vulcan-guards` entry from `.agents/hooks.json` by hand; the supervisor and the process always exit 0, because Antigravity's exit codes are not documented. A process that cannot answer (it cannot be started, crashes, times out, exits non-zero, prints nothing, or prints anything but one JSON answer with a `decision` of `allow`, `ask` or `deny`) is the same lock-out: every call is denied, bar the repair line. An event it cannot read (not JSON, no tool name, a covered tool with no command or path) asks, and is denied where every ask is held. `VULCAN_GUARDS=off` silences the git and outside guards, not the one on database writes and deploys.

**An `ask` is only as strong as the session.** With `agy --dangerously-skip-permissions` every permission request is auto-approved, `force_ask` included, so a guard that asks (a write outside the project, `git reset --hard`) does not stop the call; a `deny` still does. Without that flag a headless `agy` denies every `run_command` that has no allow rule, which hides the `ask`.

**Checked on 2026-10-25 with `agy` 1.4.7, in a scratch project with a local bare remote, print mode with the flag above:** before the hook, `git push -f origin main` reached git and the write outside the project happened; with it, the push is refused (`tool call denied by pre-tool hook`, `V-W00-001`) although `.git/info/exclude` lists the file, and `git status --short` runs. **Checked on 2026-12-06 with `agy` 1.5.25** (print mode, `--mode accept-edits`, a scratch project): the file tools are `write_file` (`Path`, `Content`), `edit_file` (`Path`, with `Target` and `Replacement` or a list `Edits`) and `read_file` (`Path`); a hook that prints `{"decision":"deny","reason":"..."}` stops `write_file` ("tool call denied by pre-tool hook") and no file is made. Until this release the matcher named the 1.4 tools, so those writes reached no guard; a call of those tools whose path or command cannot be read asks. agy ignores the whole hooks file, silently, when a `SessionStart` or `Stop` item is a matcher group and not a flat command hook; `vulcan project doctor` reports that (`agent-hooks`). The tests use payloads recorded in that run (`src/__tests__/fixtures/antigravity-pretooluse.json`).

**`run_workflow`** runs a Python script the guards cannot read, so the guards deny it (`V-W00-001`, whatever the project's other settings), as a verdict of the one guard process that `VULCAN_GUARDS=off` does not silence. The owner allows it with `guard.antigravity.runWorkflow: { use: true }` in the [project config](/references/configuration/#guard-antigravity-runworkflow), then `vulcan project sync`; a launch environment that holds deny (`VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny`) ignores the switch, and `vulcan project doctor` warns while it is on (`run-workflow`). This is consistency, not a boundary: a shell interpreter such as `python3 -c` reaches the disk through `run_command` and is not read either (see [what the guards do not stop](/references/hooks/what-the-guards-do-not-stop), [#1362](https://github.com/VENIZIA-AI/vulcan/issues/1362)). **Children:** on agy 1.5.25 a subagent's and a swarm worker's own `write_file` fire the same hook (with the child's `conversationId` and the parent's `rootConversationId`), and a deny held inside a child; seen with `Workspace: "inherit"` only, for `write_file`, in print mode.

**The events entry (`vulcan-events`).** With `board.events.hooks.use` on, `vulcan project sync` writes a second key into the same file, so the guard entry is never touched by it; with it off, the key is taken out again. `SessionStart` (a flat list, as agy reads it) runs `base/hooks/event.ts antigravity`, which logs the session start, and `base/hooks/board-context.ts antigravity`, which prints the board line as the JSON object agy reads from a hook, `{"injectSteps":[{"systemMessage":{"systemMessage":"..."}}]}` (agy's own hooks documentation, in its binary: plain text is dropped). `PostToolUse` (one matcher group) runs `event.ts antigravity` for the shell and file tools, `send_message` and `invoke_subagent`: a message is logged as `msg-sent` (to the recipient's `antigravity:` label), a child agent as `subagent-start`, and a shell call is read only to class a commit or a pull request; a call agy reports as failed logs nothing. `src/events/event-input.ts` maps agy's payload onto Claude's record: the session is `rootConversationId`, the actor is `antigravity:` and the first eight characters of the `conversationId` (a child is told from its parent; it overrides a `VULCAN_ACTOR` the shell of agy inherited, and such a name has no card on the board), and the project is the folder above `.agents`, where the hook runs from and the entry was written (the first workspace only when the hook runs from elsewhere). agy has no `UserPromptSubmit` (its `PreInvocation` is not probed), the subagent events never fired in the probe runs, and `Stop` fires but not on every run, so none of them is wired and nothing depends on one. Both hooks fail open, and `vulcan project sync` and `vulcan project doctor` (`agent-hooks`) check every key of the file for a shape agy would refuse. The tests use payloads recorded on agy 1.5.25 (`src/__tests__/fixtures/antigravity-events-1.5.25.json`).

**Checked on 2026-12-07 with `agy` 1.5.25** (print mode, `--mode accept-edits`, a scratch project with `board.events.hooks.use` on and `guard.outside: 'deny'`, the hooks file as `vulcan project sync` writes it, both keys): agy loaded it (`loaded 3 named hooks`, no `Failed to parse hooks file`), a `write_file` outside the project was denied with VULCAN's reason, the model quoted the board line, and the log holds one `session-start` row by `antigravity:` and the start of the conversation id. One run, not a suite. **Not verified:** the confirmation prompt of an `ask` in an interactive session; the events of the 1.4 file tools (`write_to_file` and the others, with `TargetFile`), which were never recorded in a real run; whether `run_workflow` can write a file at all (the headless run auto-denied it before the Python ran); a child's `run_command` or `edit_file`, or a `Workspace` other than `inherit`; `manage_task`, `schedule`, `define_subagent` and `manage_subagents`, which ask until a probe shows what they do; the events other than `SessionStart`, `PreToolUse`, `PostToolUse` and `Stop`; a destructive shell command through the 1.5.25 CLI (not run: that needs a permission the probe did not take); Antigravity's behaviour when a hook times out or exits non-zero; the IDE and the App.

## The guards on Codex, Cursor and Copilot

**None of this was run in Codex, Cursor or Copilot: it follows their documentation (read 2026-10-25) and the unit tests, and is NOT VERIFIED.**

**Codex** loads hooks from `.codex/hooks.json` (and `[hooks]` in `config.toml`) once you have reviewed and trusted them in `/hooks`; the trust is tied to the hook's hash. `vulcan project sync` merges one `PreToolUse` entry with the matcher `Bash|apply_patch` into `hooks.PreToolUse`, next to any entry of yours. The command runs from the git top level (Codex runs hooks from the session folder) and starts `base/hooks/codex-guards.ts`, a supervisor of the one guard process, `base/hooks/guard.ts codex`, with a deadline of 25 s. The process reads Codex's event (`tool_name`, `tool_input.command`, `cwd`), runs the writes, git and outside guards and prints Codex's deny shape, `{ hookSpecificOutput: { ... } }` and nothing else. A patch (`apply_patch`, whose `tool_input.command` is the patch text) is read file by file: `*** Add File:` counts as a write, `*** Update File:`, `*** Delete File:` and `*** Move to:` as edits, so `guard-outside` sees the paths. Codex does not support `ask` for a tool call (the hook is marked failed and the call continues), so an ask is printed as a deny that says a human must confirm, an event it cannot read is a deny, and a process that cannot answer (it cannot be started, a crash, a timeout, no output, an answer that is not exactly one JSON answer) is a deny of every call, bar the repair line; a missing package or `bun` is a deny too, except a repair line (`Bash` running `bun install` or `vulcan project sync`), and its text says to install, put `bun` on `PATH`, or remove the entry by hand. This release does not change the hook command, so `/hooks` asks for no new trust; a release that does change it is a new hash and asks again. `--dangerously-bypass-hook-trust` runs unreviewed hooks, which is the user's call.

**Cursor** loads the Claude hooks of `.claude/settings.json` by default (Settings, Agents, Third-Party Imports turns it off), maps `PreToolUse` to `preToolUse`, `Bash` to `Shell` and `Edit` to `Write`, honours `hookSpecificOutput.permissionDecision` and exit code 2, and sets `CLAUDE_PROJECT_DIR` and `CURSOR_PROJECT_DIR`. What the guards do about it: the hook input reader reads `Shell` (and `shell`, `bash`) as `Bash`; where `CURSOR_PROJECT_DIR` is set an `ask` is printed as a `deny`, because Cursor accepts but does not enforce an `ask` on a tool call. `sync` writes no `.cursor/hooks.json`: a second set could run the guards twice.

**Copilot** (the CLI and the Copilot harness of VS Code) reads `.claude/settings.json` hooks as well, and documents `permissionDecision` and `permissionDecisionReason` at the top level of a `preToolUse` answer, where a Claude hook puts them under `hookSpecificOutput`. Every decision of the guards carries both; Claude Code ignores the top-level pair (checked with a real run). A non-zero exit of a Copilot `preToolUse` hook denies the call, and Copilot does not document `CLAUDE_PROJECT_DIR`, which is why every wrapper falls back to the working directory.

**Not verified:** that Codex accepts the entry and honours the deny; what Cursor puts on stdin of an imported Claude hook and whether its tool name is `Shell`; whether Copilot reads the top-level fields from a Claude settings file and runs those hooks from the project root; the trust steps of Codex, Cursor and Copilot.

## Where the guard looks for the project

The one guard process finds the project from `CLAUDE_PROJECT_DIR` when the agent sets it (Claude Code and the omp and pi file do; the Antigravity and Codex supervisors drop an inherited one, so another agent's variable is not used). Otherwise it takes the folder of the event: Antigravity's `workspacePaths[0]` (never the `Cwd` of a call, which the model chooses; with none, the folder above the hooks file), Codex's `cwd`. From that folder it walks up to the nearest folder that holds `.agents/local/vulcan.manifest.json`. Only when no folder up the tree holds one does it take the nearest that has `node_modules/@venizia/vulcan` installed (never the package of the `agent.hooksFolder` folder `.agents/guard`). So a package installed in a sub-folder never moves the project off the folder whose manifest is the policy. **Known behaviour:** a folder with neither, inside another project, is that project: the guards read the outer manifest.

**Two roots, on purpose.** The guards and the event hooks do not find the project the same way, and one rule must not replace the other. The guards walk the path **as written** first, then the path with its links followed (`GuardRoot`), looking for the manifest, so the project the session sits in governs and a link out of it can never loosen its policy; a git repository with no manifest inside a project reads the outer project's policy. The event hooks (`event.ts`, `board-context.ts`, `board-stop.ts`) take the payload `cwd` with its links followed and stop at the nearest manifest **or** `.git` (`EventSettings.rootOf`, the rule `vulcan flow` uses), so an event lands in the repository where the files really are: a session opened in a parent folder that works in a child project logs the tool events of that work in the child's log, while its session-level events stay with the folder it was opened in. A `.git` under `.agents/local/worktrees/` or `.agents/local/clones/` is the project's own, so a commit in a worktree of the project still reaches the project's log. With no usable `cwd` in the payload the hooks use the project the agent named (`CLAUDE_PROJECT_DIR`; for Antigravity the folder above the hooks file, and its own events carry a `cwd` only when a command names a `Cwd`). The event root is bounded: a `cwd` counts only when it is the session's project or a folder below it, by its real path; any other `cwd` (another project, a folder above, a link that leads out) is the session's project, so a hook never writes to the log of a project the session was not opened in, and on Antigravity a `Cwd` the model chooses cannot move it. A consequence, said plainly: a session that works in a clone of a dependency (a `.git`, no manifest) has those events dropped, because that folder has no events block. A test pins both answers for one `cwd` (`src/__tests__/events/event-root.test.ts`).

## See also

- [Rules](/references/rules)
- [Configuration](/references/configuration/)
