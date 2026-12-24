---
title: Hooks on other agents
description: How VULCAN guards and event hooks run on omp, pi, Antigravity, Codex, Cursor, and Copilot, how each handles an ask, and what is not verified.
---

# Hooks on other agents

Claude Code reads `.claude/settings.json` ([Hooks](/references/hooks/)). The six agents below load guards differently and handle `ask` decisions differently. Shared settings (`guard.asks`, `VULCAN_GUARD_ASKS`, `VULCAN_GUARDS=off`) and Tier 1/Tier 2 rules are documented once in [Hooks](/references/hooks/#settings-that-hold-for-every-guard).

## The guards on omp and pi

`vulcan project sync` writes `.omp/hooks/pre/vulcan-guards.ts` for omp and `.pi/extensions/vulcan-guards.ts` for pi. Before each `bash`, `write`, or `edit` call, the extension runs `guard.ts omp` with a Claude-shaped payload and a 30 s deadline (`VULCAN_GUARD_DEADLINE_MS` can only shorten it).

| Reply / condition | omp or pi behavior |
|---|---|
| `deny` | Blocks call with guard reason |
| `ask` | Prompts owner; in print mode (no UI), blocks and tells agent to hand over |
| `allow` | Allows call |
| Tier 1 (missing `bun`/package/`guard.ts`, crash, timeout, invalid output) | Blocks call, except repair lines (`bun install`, `vulcan project sync`) |
| Tier 2 (guard threw internally) | Shell call blocked; write/edit asks (blocked if asks are held) |
| Unreadable `bash`/`write`/`edit` command, path, or `cwd` | Asks (blocked if asks are held) |
| Other tools | `read`, `glob`, `grep`, `find`, `web_search`, `wait`, `todo`, `goal`, and exact atlas names (`mcp__atlas_search`, `mcp__atlas_get`, `mcp__atlas_symbol`, `mcp__atlas_version`, `mcp__atlas_changes`, `mcp__atlas_migrate`, `mcp__atlas_presets`) pass; every other tool and MCP tool (`task`, `eval`, `github`, `ast_edit`, `lsp`, etc.) asks (blocked without UI or when asks are held) |

- **Folder resolution:** `bash` calls with `cwd` are checked from that folder; relative `write`/`edit` paths resolve against the session folder (so `rm vulcan-guards.ts` with `cwd: .omp/hooks/pre` hits the protected file).
- **pi tool list:** pi uses the same file, but its tool list was not probed. Any pi tool outside the eight names above and atlas tools (such as `ls` or `powershell`) asks.
- **Network reads:** `web_search` and reading a URL pass, just like Claude Code's `WebSearch` and `WebFetch`; no guard covers network reads on any agent.
- **omp `--mode rpc` and TUI:** in `--mode rpc`, an RPC client that auto-confirms approves every ask (set `guard.asks: 'deny'` or `VULCAN_GUARD_ASKS=deny`). In the TUI, omp's `ask` tool is not allowlisted and triggers a guard prompt.
- **Discovery:** omp ignores gitignored extensions (including `.git/info/exclude`), so sync writes a hook under `.omp/hooks/pre/`. pi loads project extensions only after you trust the project.

**Not verified:** pi with a real model and its CLI project-trust prompt, interactive confirm dialogs in a real terminal, pi tools other than `bash`/`write`/`edit`, omp TUI-only tools (probed in print mode only), and Windows.

### The events on omp

When `board.events.hooks.use` is `true`, `vulcan project sync` writes `.omp/hooks/pre/vulcan-events.ts` (and removes it when turned off). It sends `session_start` and successful `bash`, `write`, and `edit` results (command or path only, never write contents) to `event.ts`. It never blocks or throws and waits up to 5 seconds at turn end/shutdown for spawned hooks (`VULCAN_EVENTS_WAIT_MS` can only shorten it).

**Rule-lookup tracking.** With event logging on, `rules-before-edit` logs `rules-shown` (summary: file kind), and shell calls running `vulcan rules get <id>` or `vulcan rules search "<words>" --get <n>` log `rules-read` (summary: `get` or `search-get`). The command is parsed for classification and never stored. A line that also commits or opens a PR logs both.

- Count distinct sessions, not lines.
- Antigravity has no `rules-shown` hook, so the board shows `n/a` for its ratio.
- Any non-failing call counts, including pipes, `|| true`, `; echo`, or unknown IDs that exit `0`.
- Reads via the atlas MCP server are not counted (no session).
- Sessions without a name log neither event.
- Older boards reject both event kinds as `bad_event`.

The board agents panel prints: `Rules looked up: claude 3/4 (75%) · omp 1/2 (50%) · antigravity n/a` (`read / shown` sessions in the active window).

**One-time block on omp.** Because omp attaches `tool_call`'s `additionalContext` to the tool result (after the write), `vulcan-events.ts` blocks the first `write`/`edit` of each file kind once with the `rules search ... --get 3` hint as the reason; the hook marks that kind so the retry passes.

**Not on omp:** session-start board line, Stop reminder, messages, subagents, token usage, and pi events (pi was not probed). A `bash` `cwd` is logged in that folder, bounded to the session's project.

**Not verified live:** shell, write, and edit event lines (tested from recorded payload shapes), subagent session starts, `write` to `xd://bash` sharing a call ID with the nested shell call, and pi.

## The guards on Antigravity

`vulcan project sync` adds `vulcan-guards` under `.agents/hooks.json` as a `PreToolUse` hook matching every tool (`.*`). Covered tools are `run_command`, `write_file`, `edit_file` (plus legacy `write_to_file`, `replace_file_content`, `multi_replace_file_content`). Safe read-only tools pass (`read_file`, `enter_plan_mode`, `exit_plan_mode`, `send_message`, `post_message`, `read_board`, `swarm_wait`, plus `invoke_subagent`/`swarm` when `Workspace` is unset or `'inherit'`). `run_workflow` is denied (below), and any other tool asks.

- **Supervisor and deadlines:** `antigravity-guards.ts` runs `guard.ts antigravity` with a 25 s cap (`VULCAN_GUARD_DEADLINE_MS` can only shorten it); the outer hook timeout in `.agents/hooks.json` is 60 s.
- **Paths and failure modes:** Antigravity runs hooks from `.agents/`, so the wrapper resolves `../node_modules`. Missing `bun`/package, timeout, or invalid output from `guard.ts` denies every call except a repair line (`bun install` or `bun node_modules/.bin/vulcan project sync` via `run_command`). If `antigravity-guards.ts` itself crashes (non-zero exit), the wrapper asks (or denies when asks are held). Unreadable events ask (or deny when held).
- **Permission flags:** `agy --dangerously-skip-permissions` auto-approves every ask, including `force_ask` (`deny` still blocks). Without it, headless `agy` denies any `run_command` without an allow rule, hiding asks.
- **`run_workflow`:** runs Python the guards cannot read, so it is denied (`V-W00-001`) even under `VULCAN_GUARDS=off`. Allow it with `guard.antigravity.runWorkflow: { use: true }` plus `vulcan project sync`; `VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny` overrides it, and `vulcan project doctor` warns (`run-workflow`). This is consistency, not a sandbox (`python3 -c` still runs via `run_command`).
- **Children:** subagent and swarm worker `write_file` calls fire the same hook and honor denials (observed with `Workspace: "inherit"` in print mode only).
- **Events entry (`vulcan-events`):** with `board.events.hooks.use: true`, `sync` adds a separate key (removed when off). `SessionStart` logs the start and prints the board line; `PostToolUse` logs messages, child starts, commits, and PRs (failed calls log nothing). `actor` is `antigravity:` plus the conversation ID prefix; session is the root conversation. `UserPromptSubmit`, `Stop`, and subagent events are not wired. Both hooks fail open; `vulcan project doctor` (`agent-hooks`) validates the file shape.

**Not verified:** interactive `ask` prompt; legacy file tools (`write_to_file`, etc., with `TargetFile`); whether `run_workflow` can write files (headless runs auto-denied it); child `run_command`/`edit_file` or non-`inherit` `Workspace`; `manage_task`, `schedule`, `define_subagent`, `manage_subagents`; events outside `SessionStart`, `PreToolUse`, `PostToolUse`, `Stop`; destructive shell commands via agy CLI; timeout/non-zero exit behavior in agy; IDE and App.

## The guards on Codex, Cursor and Copilot

**NOT VERIFIED: none of the three hosts below was run live. Behavior follows their documentation and unit tests only.**

- **Codex:** loads `.codex/hooks.json` after review and trust in `/hooks` (trust is bound to the hook hash). `sync` merges one `PreToolUse` entry matching `Bash|apply_patch` (60 s outer timeout; `codex-guards.ts` enforces a 25 s deadline). Patches are checked file by file (`*** Add File:` as write; `*** Update File:`, `*** Delete File:`, `*** Move to:` as edit). Codex cannot `ask` on tool calls, so asks render as denials noting human confirmation is required. Unreadable events and Tier 1 failures deny everything except repair lines. `--dangerously-bypass-hook-trust` skips review at the user's risk.
- **Cursor:** imports `.claude/settings.json` by default (Settings, Agents, Third-Party Imports), mapping `PreToolUse` -> `preToolUse`, `Bash` -> `Shell`, `Edit` -> `Write`, and setting `CLAUDE_PROJECT_DIR` and `CURSOR_PROJECT_DIR`. Guards normalize `Shell`/`shell`/`bash` to `Bash` and convert asks to denials whenever `CURSOR_PROJECT_DIR` is set. `sync` does not write `.cursor/hooks.json` to avoid running guards twice.
- **Copilot (CLI and VS Code harness):** reads `.claude/settings.json` and expects top-level `permissionDecision` and `permissionDecisionReason` on `preToolUse` replies. Guard output includes both nested (`hookSpecificOutput`) and top-level fields (Claude Code ignores the top-level pair). Non-zero exit denies the call. Copilot does not document `CLAUDE_PROJECT_DIR`, so wrappers fall back to `$PWD`.

**Not verified:** Codex entry acceptance and deny enforcement; Cursor stdin shape and `Shell` tool name; Copilot reading top-level fields from `.claude/settings.json` and running hooks from the project root; trust flows on all three hosts.
