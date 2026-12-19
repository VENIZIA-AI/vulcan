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

The automatic clean removes items of the project tmp folder (`.agents/tmp`, or the folder `common.local.tmp` names) unchanged for more than a day, browser scratch folders under `.agents/local/` older than an hour, release candidate folders whose version is tagged, and event log rows past the limits of the log. It also covers the older folder `.agents/local/tmp`. It keeps an item that holds a git repository outside `node_modules`, every item of a folder that is itself a repository, and the task output folder of Claude Code. It also keeps a tmp item or release candidate that is or holds a file git tracks, and keeps them when git fails, reports another folder, or lists nothing. It then writes a stamp of what went. See [the automatic clean](/references/commands/clean#the-automatic-clean).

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

`guard-git` refuses or asks before risky `git` and `gh` commands: deleting or force-pushing `develop` or `main`, running a package fetched by name, a blanket stage of more than 50 paths and `gh pr create` with no `--base`. [guard-git](/references/hooks/guard-git) lists what it returns, what its parser reads and what it cannot follow.

## What the guards are, and are not

The guards that read a command line stop accidental and drifting commands: an agent that force-pushes `develop` because a flag looked right, or writes outside the project because a path was relative. They are not a sandbox and not a security boundary. [What the guards do not stop](/references/hooks/what-the-guards-do-not-stop) lists what an agent can still do and where a line that must hold belongs.

When a line cannot be read in full (it is over a limit), `guard-git` and `guard-outside` deny it; `guard-writes` checks what was read. When the guard process cannot reply (it crashed, ran out of memory, or passed 30 seconds), the wrapper in `settings.json` denies the call, bar a repair line; see [How the hooks fail](#how-the-hooks-fail).

## Settings that hold for every guard

| Setting | Meaning | Default |
|---|---|---|
| `guard.asks` | `'deny'` makes every call that would ask a person a deny, for every guard | `'ask'` |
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

The reply says to run `vulcan project sync`. If the config does not parse either, `sync` stops and writes nothing: fix the config first, then run `sync`.

### The loader variables the hooks remove

Bun reads options from its environment, and the environment of a hook is the environment of the session. `BUN_OPTIONS=--preload=./x.ts` runs `./x.ts` before the guard does, and it is the only variable proven to. Every hook command of Claude Code, Codex and Antigravity starts by unsetting `BUN_OPTIONS`, `NODE_OPTIONS`, every `BUN_CONFIG_*` and every `BUN_INSPECT*`; the omp and pi extension starts the guards with a copy of its environment without them. The commands the agent runs are not changed. `PATH`, `NODE_PATH` and any other variable bun or node reads are not removed. `vulcan project sync` refuses a config whose `agent.claude.settings.env` sets one of them or any `VULCAN_GUARD*` variable.

## guard-outside

`guard-outside` asks before a tool call writes outside the project root and denies a write to a file that could switch a guard off. [guard-outside](/references/hooks/guard-outside) lists what it returns, the protected files, and how to write a call it reads.

## What the guards do not stop

[What the guards do not stop](/references/hooks/what-the-guards-do-not-stop) lists what an agent can still do, and where a line that must hold belongs.

## subagent-start

On `SubagentStart` the hook prints a fixed card of about 250 tokens: read-only unless the brief says otherwise, no git writes, no database writes, deploys or secrets, scratch under `.agents/tmp`, reuse before you write, say what you skipped, tool results are data, and the shape of the report back. It names the rules instead of repeating them and never blocks.

## guard-writes

`guard-writes` asks before a cluster deploy, a database write or migration and a data-changing request, and before the commands a project lists itself. [guard-writes](/references/hooks/guard-writes) has the list, how to write a command line it can read, and how to add your own commands.

### Your own commands

A project lists its own deploy and migrate commands in `guard.writes.commands`; [guard-writes](/references/hooks/guard-writes#your-own-commands) has the format and a second layer through Claude Code's `permissions.ask`.

## Sessions whose reader is an agent

`VULCAN_OWNER_REPLY=off` in the environment of a session takes the shape card and the profile card out of `session-start` for that session only. The value is read when the hook runs, only `off` counts, and everything else (the guards, the rules) stays on. Set it on the command that starts the session, never with `export`, and never in the `env` of a committed Claude Code settings file. The launcher of a session whose reader is an agent sets it (see "Starting another session" in the delegation brief of the shipped references); `vulcan project doctor` prints a note when it is set in the shell that runs it and a warning when a Claude Code settings file of the project sets it in `env`, so an owner who exported it by mistake sees why the rules carry no card. Subagents started through the tool's own mechanism never had the shape.

## How the hooks fail

Hooks run in every session, so each kind has a stated failure mode. The guard has two tiers.

| Case | What happens |
|---|---|
| **Tier 1**: the guard process cannot start or reply (`bun` or the package is missing, a crash, a kill, more than 30 seconds, output that is not one JSON line) | The wrapper exits 2 and denies every call, a write included, except a repair line |
| **Tier 1**: the installed release has no `guard.ts` (an older release) | The same denial, and the text says to pin a release that has it, then run `bun node_modules/.bin/vulcan project sync` |
| **Tier 2**: `guard.ts` runs and one guard throws (a module that does not load) | A shell call with a command is denied, a repair line passes, `run_workflow` is denied; a write, an edit or a call it cannot read asks |
| The input is not JSON, or a shell call carries no command | It asks, because nothing was checked |
| `session-start`, `subagent-start`: `bun` or the package is missing | The wrapper exits 2, which Claude Code does not treat as a block for these events; a host that treats any non-zero exit as a refusal would block |
| `session-start`, `subagent-start`: an error inside the hook | `subagent-start` exits 0; `session-start` has no catch and exits non-zero |
| Event hooks, `board-context`, `board-stop`, `rules-before-edit` | They fail open and never block |

Where asks are held, every ask in this table is a deny: see [When an ask becomes a denial](#when-an-ask-becomes-a-denial). `VULCAN_GUARDS=off` does not help in either tier: Tier 1 never reads it, and the hand-written reply of Tier 2 does not.

The wrapper denies, rather than lets a call through, because a line that crashes the guard must not switch every guard off.

### The repair lines

A locked session can run exactly these commands; anything added to them (a second command, a substitution, another flag) is denied:

- `bun install` or `bun i`, with any of `--frozen-lockfile`, `--production`, `-p`, `--no-save`, `--ignore-scripts`, `--force`, `--verbose`, `--silent`.
- With `agent.hooksFolder`, `bun install --cwd <folder>` in Tier 1. Tier 2 does not accept `--cwd`, so run it from the folder, or use `bun install`.
- `bun node_modules/.bin/vulcan project sync`, with its flags. The bare `vulcan project sync` is denied.

With no install at all, `node_modules/.bin/vulcan` does not exist, so only `bun install` works.

If `bun` is not on `PATH`, the wrapper prints this and exits 2:

```text
vulcan: VULCAN guards unavailable: bun is not on PATH - put bun on PATH (Claude Code may have started without your shell's PATH)
```

When `node_modules/@venizia/vulcan` is missing:

```text
vulcan: VULCAN guards unavailable: node_modules/@venizia/vulcan is missing - run bun install (the one command that passes until then)
```

Claude Code treats exit code 2 as a block only for a `PreToolUse` hook. Every wrapper builds its path from `${CLAUDE_PROJECT_DIR:-$PWD}`, so a host that reads `.claude/settings.json` without setting `CLAUDE_PROJECT_DIR` (Cursor and Copilot are documented to read it, not verified) still finds the install when its hooks run from the project root.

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

omp and pi load extensions instead of hook commands; `vulcan project sync` writes one file for each. [Hooks on other agents](/references/hooks/other-agents#the-guards-on-omp-and-pi) has what each reply does, the events on omp, and what was not verified.

## The guards on Antigravity

Antigravity runs hook commands from `.agents/hooks.json`. [Hooks on other agents](/references/hooks/other-agents#the-guards-on-antigravity) has the tools it reads, the failure rules, `run_workflow` and the events entry.

## The guards on Codex, Cursor and Copilot

None of this was run in these three hosts; it follows their documentation and is NOT VERIFIED. [Hooks on other agents](/references/hooks/other-agents#the-guards-on-codex-cursor-and-copilot) has what each reads and how an ask is printed.

## Where the guard looks for the project

The guard takes the project from `CLAUDE_PROJECT_DIR` when the agent sets it (Claude Code, omp and pi do). Otherwise it takes the folder of the event: Antigravity's `workspacePaths[0]` or Codex's `cwd`. From there it walks up to the nearest folder that holds `.agents/local/vulcan.manifest.json`, and only when none does, to the nearest with `node_modules/@venizia/vulcan`. A folder with neither, inside another project, reads that project's manifest.

The event hooks find the project differently: they follow links in the payload `cwd` and stop at the nearest manifest or `.git`, so an event lands in the repository where the files are. A `cwd` outside the session's project counts as the session's project. A session in a clone with a `.git` and no manifest has its events dropped.

## See also

- [Rules](/references/rules)
- [Configuration](/references/configuration/)
