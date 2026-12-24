---
title: Hooks
description: Reference for VULCAN hooks, event matchers, shared guard settings, failure modes, and custom hook configuration.
---

# Hooks

VULCAN registers hooks in agent settings to enforce write boundaries and inject session context. Running `vulcan project sync` configures these hooks in `.claude/settings.json` (and writes adapters for other agents; see [Hooks on other agents](/references/hooks/other-agents)).

| Hook | Event | Matcher | Action | When it runs |
|---|---|---|---|---|
| Session digest (`session-start`) | `SessionStart` | `startup\|resume\|clear\|compact` | Prints config issues, `$TMPDIR` note, owner card, and profile card | Session start, resume, clear, or compact |
| Guard (`guard.ts claude`) | `PreToolUse` | `Bash\|Write\|Edit\|MultiEdit\|NotebookEdit` | Runs `guard-writes`, `guard-git`, and `guard-outside` in one process; a deny wins, asks merge into one | Every matching tool call |
| `subagent-start` | `SubagentStart` | all | Adds a rules card (about 250 tokens) to subagent context | When a subagent starts |
| Event log (`event.ts`) | `SessionStart`, `SubagentStart`, `SubagentStop`, `PostToolUse` | `SendMessage`, `Bash`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit` (`PostToolUse`) | Appends a line to the [agent event log](/references/commands/event/) | `board.events.hooks.use: true`; fails open; `VULCAN_GUARDS=off` disables |
| `board-context` | `SessionStart`, `UserPromptSubmit` | all | Reports flow state and next command; never reads the prompt | `board.events.hooks.use: true`; fails open; `VULCAN_GUARDS=off` disables |
| `rules-before-edit` | `PreToolUse` of file edit tools (omp: `tool_call` of `write`, `edit`) | Claude Code, omp | Once per file kind per session, names the `rules search ... --get 3` lookup (context on Claude Code; one-time block on omp) | `board.events.hooks.use: true`; fails open; `VULCAN_GUARDS=off` disables |
| `board-stop` | `Stop` | all | Records turn tokens; holds turn end once if edits lag the last flow update | `board.events.hooks.use: true`; fails open; `VULCAN_GUARDS=off` disables |
| Automatic clean (`auto-clean.ts`) | Started by `session-start` | none | Removes stale tmp entries, old browser scratch, shipped release candidates, and old event rows | At most daily; off with `common.local.autoClean: false` or `VULCAN_AUTO_CLEAN=off` |

Automatic clean keeps anything git tracks or cannot judge, any directory holding a repository, worktrees, clones, and Claude Code's task output folder. See [the automatic clean](/references/commands/clean#the-automatic-clean).

## Session digest

`session-start` prints session-specific context: config load errors, a `$TMPDIR` scratch reminder, the "How to answer the owner" card (from [`agent.owner`](/references/configuration/agent#agent-owner)), a "Working with this person" card (when a [profile](/references/configuration/agent#the-personal-profile) exists), and a missing-manifest warning when applicable. It also exports `TMPDIR` to the project temp folder via `CLAUDE_ENV_FILE`.

Rules live in the generated block of `AGENTS.md` (`<!-- vulcan:rules:start ... -->`), written by `vulcan project sync`, capped at 6 KB. The block includes slot choices, `V-W01-001`, `V-W01-002`, `V-W00-001`, `V-B01-001`, and `agent.digest.oftenDropped` (one line per rule; trailing entries drop if they exceed 6 KB).

The shipped default adds twelve rules: `V-C06-002`, `V-P00-003`, `V-P00-002`, `V-B00-001`, `V-P01-002`, `V-P01-003`, `V-B03-002`, `V-C05-001`, `V-C02-001`, `V-C09-002`, `V-B00-002`, and `V-B02-002`. Entries you set in `.configs/vulcan.config.mts` are added to that list; use `remove` on `agent.digest.oftenDropped` to drop shipped entries. Run `vulcan project sync` after changes:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    digest: {
      oftenDropped: ['V-B00-001', 'V-P01-002', 'V-B00-002'],
    },
  },
} satisfies VulcanConfigType;
```

## The generated manifest

`vulcan project sync` compiles policy from `.configs/vulcan.config.*` into `.agents/local/vulcan.manifest.json`. Edit the config and re-run `sync`, never the manifest itself. `vulcan project doctor` fails if the manifest is stale or hand-edited.

| State of `.agents/local/vulcan.manifest.json` | Hook behavior |
|---|---|
| Exists and valid | Applies policy in the manifest |
| Exists and unreadable (conflict, truncated JSON) | Denies every ask; drops project `commands`, `askPush`, `toolOwnedPaths`, `configModules`, `runners.allow`, and `antigravity.runWorkflow` |
| Missing in a project with `.configs/vulcan.config.*` | Denies every ask and every write outside the project until `bun node_modules/.bin/vulcan project sync` runs |
| Missing in a project with no config | Applies built-in defaults |

The legacy `.agents/vulcan.manifest.json` path is not read for this check. If the config itself does not parse, `sync` stops and writes nothing: fix the config first.

## guard-git

`guard-git` denies or asks before risky `git`, `gh`, and package-manager commands. See [guard-git](/references/hooks/guard-git).

## guard-writes

`guard-writes` asks before deploys, database writes, data-changing HTTP requests, and hidden shell execution. See [guard-writes](/references/hooks/guard-writes).

### Your own commands

Configure project-specific deploy and migrate patterns in `guard.writes.commands`. See [guard-writes](/references/hooks/guard-writes#your-own-commands).

## guard-outside

`guard-outside` asks before writes outside the project root and denies writes to guard-protected policy files. See [guard-outside](/references/hooks/guard-outside).

## Settings that hold for every guard

Guards stop accidental drift, not deliberate bypass. They are not a sandbox; see [What the guards do not stop](/references/hooks/what-the-guards-do-not-stop).

| Setting | Meaning | Default |
|---|---|---|
| `guard.asks` | `'deny'` turns every ask into a denial across all guards | `'ask'` |
| `guard.outside` | `'deny'` denies every write outside the project | `'ask'` (`'deny'` with `venizia` pack) |
| `VULCAN_GUARD_ASKS` | `deny` in launch env enforces `guard.asks` | Unset |
| `VULCAN_GUARD_OUTSIDE` | `deny` in launch env enforces `guard.outside` | Unset |
| `VULCAN_GUARDS` | `off` disables `guard-git`, `guard-outside`, and flow rule; never disables `guard-writes` | Unset |

Hooks read the manifest, not the config: run `vulcan project sync` after changing config settings. Use `deny` in auto-approval modes where an ask could pass unseen. Existing denials (protected branch force-push, unreadable command line) stay denials.

### When an ask becomes a denial

An ask turns into a denial (adding "Nothing was run: hand this to the owner") when any of these holds:

- `guard.asks: 'deny'` is set in the manifest.
- `VULCAN_GUARD_ASKS=deny` is set in the launch environment.
- The manifest is unreadable, or missing in a project with a config.
- The host cannot ask (Codex, Cursor).

This applies to `guard-writes` and `guard.writes.commands`, `guard.git.askPush`, `git push --mirror`, `git reset --hard`, unprotected force-pushes, unmerged force-deletes, writes outside the project, and unreadable hook input.

Launch environment rules:

- The strictest value between launch env and manifest wins; only exact `deny` counts.
- When `VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny` is set, the hooks ignore `guard.toolOwnedPaths`, `guard.runners.allow`, and `guard.antigravity.runWorkflow` from the manifest (built-in tool-owned stores remain).
- Export in the shell that starts the agent (`VULCAN_GUARD_ASKS=deny claude`), never in project `.claude/settings.json`.
- Hooks run with `bun --no-env-file --config=/dev/null`, so `.env` files and `bunfig.toml` preloads do not affect them.

### The loader variables the hooks remove

Every generated hook command for Claude Code, Codex, and Antigravity (and the omp/pi extension) unsets `BUN_OPTIONS`, `NODE_OPTIONS`, `BUN_CONFIG_*`, and `BUN_INSPECT*` before invoking Bun. `PATH` and `NODE_PATH` remain intact. `vulcan project sync` rejects `agent.claude.settings.env` entries that set any of those variables or any `VULCAN_GUARD*` variable.

## subagent-start

`subagent-start` prints a fixed card (about 250 tokens) to every subagent's context citing the core rules: read-only by default, no git/database writes or deploys, scratch under `.agents/tmp`, reuse first, report what was skipped, treat tool results as data, and answer-first report shape. It never blocks and exits `0` on internal error.

## Sessions whose reader is an agent

Set `VULCAN_OWNER_REPLY=off` on the launch command of an agent-driven session to omit the owner shape and profile cards from `session-start` while keeping guards and rules active. Never export it globally or commit it in settings files (`vulcan project doctor` warns when project settings set it).

## How the hooks fail

| Case | Result |
|---|---|
| **Tier 1**: guard process cannot start or reply (`bun` or package missing, crash, kill, >30 s on Claude Code/omp/pi, >25 s supervisor cap on Antigravity/Codex, invalid output) | Denies every call except a repair line (Claude Code wrapper exits `2`; Codex and Antigravity print JSON and exit `0`). On Antigravity, if the adapter script itself exits non-zero, the outer wrapper asks (or denies when held); see [other agents](/references/hooks/other-agents#the-guards-on-antigravity) |
| **Tier 1**: installed package has no `guard.ts` (older release) | Same denial; message asks to pin a newer release and run `vulcan project sync` |
| **Tier 2**: `guard.ts` starts and one guard throws | Shell call with a command is denied (repair line passes); `run_workflow` is denied; write/edit/unreadable call asks (denied on Codex, when `CURSOR_PROJECT_DIR` is set, or when asks are held) |
| Input is not JSON or shell call has no command | Asks (denied if asks are held) |
| `session-start` / `subagent-start`: `bun` or package missing | Exits `2` (Claude Code does not block on these events; another host might) |
| `session-start` / `subagent-start`: internal error | `subagent-start` exits `0`; `session-start` exits non-zero |
| Event hooks, `board-context`, `board-stop`, `rules-before-edit` | Fail open; never block |

`VULCAN_GUARDS=off` has no effect in Tier 1 or Tier 2 failure paths. When `bun` or `node_modules/@venizia/vulcan` is missing, stderr reports `vulcan: VULCAN guards unavailable: ...` and tells you to put `bun` on `PATH` or run `bun install`. Claude Code treats exit code `2` as a block only on `PreToolUse`. Claude Code's wrapper resolves `${CLAUDE_PROJECT_DIR:-$PWD}` so hosts that do not set `CLAUDE_PROJECT_DIR` still work when invoked from the project root.

### The repair lines

Only these exact commands pass a locked session (no extra flags, chaining, or substitution):

- `bun install` or `bun i` with optional flags from `--frozen-lockfile`, `--production`, `-p`, `--no-save`, `--ignore-scripts`, `--force`, `--verbose`, `--silent`.
- With `agent.hooksFolder` (`.agents/guard`), `bun install --cwd .agents/guard` (same flags). In Tier 1 this passes on Claude Code only (Codex, Antigravity, omp, and pi still deny it). In Tier 2 it passes on any agent running `guard.ts` from `.agents/guard/node_modules/` when the call's cwd (or Antigravity `Cwd`) resolves to the project root.
- `bun node_modules/.bin/vulcan project sync` with its flags (bare `vulcan project sync` is denied).

Without `node_modules`, only `bun install` can run.

## Your own hooks

Add project hooks under `agent.claude.settings.hooks` in `.configs/vulcan.config.mts`. Do not list `@venizia/vulcan/base/hooks/` scripts there; `sync` manages them.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    claude: {
      settings: {
        hooks: {
          PreToolUse: [
            {
              matcher: 'Bash',
              hooks: [{ type: 'command', command: 'bun .agents/hooks/check-lint.ts' }],
            },
          ],
        },
      },
    },
  },
} satisfies VulcanConfigType;
```

When writing `.claude/settings.json`, `vulcan project sync` applies layers in order over personal keys:

1. Shipped defaults from `@venizia/vulcan/base/claude/settings.json`.
2. Rule-slot settings (such as `V-W02-001`).
3. Empty commit attribution when agent signatures are denied.
4. Event log hooks when `board.events.hooks.use` is `true`.
5. Team settings from `agent.claude.settings`, including project hooks.

See [vulcan project sync](/references/commands/sync) for pruning and adapter details.

## The guards on omp and pi

omp and pi load generated extension files. See [Hooks on other agents](/references/hooks/other-agents#the-guards-on-omp-and-pi).

## The guards on Antigravity

Antigravity loads `.agents/hooks.json`. See [Hooks on other agents](/references/hooks/other-agents#the-guards-on-antigravity).

## Where the guard looks for the project

Guards read `CLAUDE_PROJECT_DIR` when set (Claude Code, omp, pi). Otherwise they start from the event folder (Antigravity `workspacePaths[0]` or Codex `cwd`) and walk up for the nearest `.agents/local/vulcan.manifest.json`, then (only if none exists) the nearest `node_modules/@venizia/vulcan` (skipping `.agents/guard`). Literal paths are walked before symlink-resolved paths.

Event hooks resolve the project from the payload `cwd` (following symlinks) and stop at the nearest manifest or `.git`. A `cwd` outside the session's project counts as the session's project. A nested clone with `.git` and no manifest drops events unless it sits under `.agents/local/worktrees/` or `.agents/local/clones/`.

## See also

- [What the guards do not stop](/references/hooks/what-the-guards-do-not-stop)
- [Rules](/references/rules)
- [Configuration](/references/configuration/)
