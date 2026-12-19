---
title: Hooks on other agents
description: How the guards and event hooks run on omp, pi, Antigravity, Codex, Cursor and Copilot, what each host does with an ask, and what was not verified.
---

# Hooks on other agents

Claude Code reads the hooks in `.claude/settings.json` ([Hooks](/references/hooks/)). The other agents load them another way, or not at all, and each can show a different answer to an ask. This page lists the six, one section each.

## The guards on omp and pi

omp and pi take extensions instead of hook commands, so `vulcan project sync` writes one file for each of the two you choose (`.omp/hooks/pre/vulcan-guards.ts`, `.pi/extensions/vulcan-guards.ts`; its first line is how `sync` knows the file is its own). Before each `bash`, `write` and `edit` call the file runs one guard process with a Claude-shaped event on stdin (the process runs the writes, git and outside guards for the call) and reads the `permissionDecision` of its reply:

| Reply | omp or pi |
|---|---|
| `deny` | the call is blocked with the guard's reason |
| `ask` | the owner is asked; with no UI (a print-mode run) the call is blocked and says to hand it to the owner |
| `allow` (`{"decision":"allow"}`) | the call runs |
| the process cannot run: bun is missing, the package or `guard.ts` is missing, it crashes, it times out (30 s) or it prints nothing or anything that is not a known reply | blocked, bar `bun install` or `bun node_modules/.bin/vulcan project sync`, the way to repair the install |
| a guard inside the process throws | a shell call is blocked; a write or an edit asks, blocked where every ask is held |
| a `bash`, `write` or `edit` call whose command, path or `cwd` cannot be read | asks, blocked where every ask is held |
| any other tool | `read`, `glob`, `grep`, `find`, `web_search`, `wait`, `todo` and `goal` pass, and so do VULCAN's own atlas tools by their exact names (`mcp__atlas_search`, `mcp__atlas_get`, `mcp__atlas_symbol`, `mcp__atlas_version`, `mcp__atlas_changes`, `mcp__atlas_migrate`, `mcp__atlas_presets`); every other tool, one the host adds later and every other MCP tool included (`task`, `eval`, `github`, `ast_edit`, `lsp` and the rest), asks, blocked where every ask is held and where there is no UI |

- Where every ask is held (`guard.asks`, `VULCAN_GUARD_ASKS`, a manifest that cannot be read), the call is blocked.
- A call is judged in the folder the host runs it in: a `bash` call that names a `cwd` is checked from that folder, and a relative `write` or `edit` path is resolved against the folder the session started in, so `rm vulcan-guards.ts` with `cwd: .omp/hooks/pre` is the protected file it is.
- The same file runs on pi, whose tool list was not probed: only the eight names above and the atlas tools pass there, and every other pi tool (`ls`, if pi has one, and `powershell`, which now asks) asks. This is a limit until a pi probe lists its read-only tools.
- `web_search` and a `read` of a URL pass, as Claude Code's `WebSearch` and `WebFetch` do: no guard covers a network read on any agent, and a query can carry text the agent read.
- In omp's `--mode rpc` the host has a UI and the RPC client responds to a confirm, so a client that approves every dialog approves every ask; set `guard.asks: 'deny'` or `VULCAN_GUARD_ASKS=deny` for such a caller. In the TUI, omp's own `ask` tool is not on the safe list and opens a guard confirm before the question: its tool list was read in print mode only.

`VULCAN_GUARDS=off` switches the git, outside, runner and flow guards off here too, and never the guard on database writes and deploys (`V-W01-001`, `V-W01-002`), on any agent.

omp skips files git ignores when it looks for extensions, `.git/info/exclude` included, and `sync` hides its files that way, so the omp file is a hook (`.omp/hooks/pre/`), which loads either way. Pi loads project extensions only after you trust the project.

**Not verified:** pi with a real model and through its project-trust prompt on the command line, the dialog an `ask` opens in a real terminal, tools other than `bash`, `write` and `edit` on pi (its list was not probed) and the tools omp builds only with a UI (the TUI list was not read), and Windows. Codex, Cursor and Copilot are covered [below](#the-guards-on-codex-cursor-and-copilot) and are NOT VERIFIED.

### The events on omp

With `board.events.hooks.use` on, `vulcan project sync` also writes `.omp/hooks/pre/vulcan-events.ts` (with the option off, `sync` takes it back). It sends omp's `session_start` and the result of each `bash`, `write` and `edit` call that did not fail (the command or the path only, never the content of a write) to the event hook, which writes the same lines as for Claude Code: the session start, a commit or pull request opened or merged through the shell, and the mark that the session edited. The extension never blocks and never throws, and it waits at most five seconds at the end of a turn for its processes.

**What the board can count.** With the event log on, each line `rules-before-edit` shows is also logged as a `rules-shown` line (its summary is the kind of file), and a shell call that reads the rules (`vulcan rules get <id>`, or `vulcan rules search "<words>" --get <n>`) is logged by the shell hook as a `rules-read` line (its summary is `get` or `search-get`). The command is read by the shell parser only to tell its class and is never stored; a line that also commits or opens a pull request logs both. Together they say, per agent, whether a session that was told to look the rules up did.

- **Count distinct sessions, not lines:** a session can have several `rules-shown` (one per kind) and several `rules-read` lines.
- **Antigravity has no `rules-shown`** (the hook is not installed for it), so it has a `rules-read` count and no ratio.
- **A call counts when the shell call did not fail.** A lookup piped into another command, followed by `|| true` or by `; echo`, or one that found no rule (`vulcan rules get <unknown id>` prints `[]` and exits 0) still counts as a read.
- **A read through the atlas server is not counted:** that server has no session to write for.
- **A session with no name is not counted** (no `rules-shown` or `rules-read` line is written for it).
- A board older than this release does not know the two kinds and rejects those lines as `bad_event`.

**On the board.** The agents panel ends with one line, `Rules looked up: claude 3/4 (75%) · omp 1/2 (50%) · antigravity n/a`: per agent, the sessions with a `rules-read` line over the sessions with a `rules-shown` line, within the days the board shows. A session that read the rules without being told counts in neither number. Antigravity has no `rules-shown` line and shows `n/a`.

**The rules lookup on omp.** The same extension passes omp's `tool_call` of `write` and `edit` to the `rules-before-edit` hook. omp adds a `tool_call` handler's `additionalContext` to the call's result, so a line sent that way would reach the model after the write; the extension therefore blocks the first `write` or `edit` of a kind of file in a session once, with the line as the reason (it names the `rules search ... --get 3` command), and every later one of that kind passes untouched. The hook marks the kind when it replies, so the retry passes.

**Not on omp:** the board line at the start of a session, the Stop reminder, messages, subagents and token usage. A `bash` call that names a `cwd` is logged in that folder, bounded to the session's project by the same rule as for Claude Code. A subagent session may log a session start of its own (not verified), and a `write` to `xd://bash` shares its call id with the nested shell call (not verified). pi gets no events file: its events were not probed.

**Not verified live:** the lines of a shell, write or edit call (they are tested from the recorded payload shapes), and pi.

## The guards on Antigravity

Antigravity runs hook commands from `.agents/hooks.json` (read by the CLI, the IDE and the App). `vulcan project sync` adds one entry under the key `vulcan-guards`, a `PreToolUse` hook on every tool. The shell tool `run_command` and the file tools (`write_file`, `edit_file` and, in older builds, `write_to_file`, `replace_file_content`, `multi_replace_file_content`) are read by the guards, `run_workflow` is denied (below), tools that write nothing pass, and any other tool asks, so a tool agy renames or adds is never silently open. The hook runs the writes, git and outside guards through a supervisor with a 25 second deadline (`VULCAN_GUARD_DEADLINE_MS`, a positive integer, can only shorten it).

Antigravity runs the command from the folder of the hooks file, so the wrapper looks for the install at `../node_modules`. A missing package or `bun`, or a process that cannot reply, denies every call except a repair line (`bun install` or `bun node_modules/.bin/vulcan project sync` through `run_command`), and the denial says what to do: install (`bun install --cwd .agents/guard` with `agent.hooksFolder`), put `bun` on `PATH`, or remove the `vulcan-guards` entry by hand. An event it cannot read asks, and is denied where asks are held. `VULCAN_GUARDS=off` silences the git and outside guards, not the one on database writes and deploys.

**An `ask` is only as strong as the session.** With `agy --dangerously-skip-permissions` every permission request is auto-approved, `force_ask` included, so a guard that asks (a write outside the project, `git reset --hard`) does not stop the call; a `deny` still does. Without that flag a headless `agy` denies every `run_command` that has no allow rule, which hides the `ask`.

**`run_workflow`** runs a Python script the guards cannot read, so the guards deny it (`V-W00-001`, whatever the project's other settings), as a verdict of the one guard process that `VULCAN_GUARDS=off` does not silence. The owner allows it with `guard.antigravity.runWorkflow: { use: true }` in the [project config](/references/configuration/guard#guard-antigravity-runworkflow), then `vulcan project sync`; a launch environment that holds deny (`VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny`) ignores the switch, and `vulcan project doctor` warns while it is on (`run-workflow`). This is consistency, not a boundary: a shell interpreter such as `python3 -c` reaches the disk through `run_command` and is not read either (see [what the guards do not stop](/references/hooks/what-the-guards-do-not-stop)). **Children:** a subagent's and a swarm worker's own `write_file` fire the same hook (with the child's `conversationId` and the parent's `rootConversationId`), and a deny held inside a child; seen with `Workspace: "inherit"` only, for `write_file`, in print mode.

**The events entry (`vulcan-events`).** With `board.events.hooks.use` on, `sync` writes a second key into the same file and never touches the guard entry; with it off, the key is taken out. `SessionStart` logs the session start and prints the board line to agy. `PostToolUse` logs a message sent, a child agent started, and a commit or pull request through the shell; a call agy reports as failed logs nothing.

The session is the root conversation and the actor is `antigravity:` plus the start of the conversation id. agy has no `UserPromptSubmit`, and its `Stop` and subagent events were not reliable, so none is wired. Both hooks fail open, and `vulcan project doctor` (`agent-hooks`) checks the file for a shape agy would refuse.

**Not verified:** the confirmation prompt of an `ask` in an interactive session; the events of the older file tools (`write_to_file` and the others, with `TargetFile`), which were never recorded in a real run; whether `run_workflow` can write a file at all (the headless run auto-denied it before the Python ran); a child's `run_command` or `edit_file`, or a `Workspace` other than `inherit`; `manage_task`, `schedule`, `define_subagent` and `manage_subagents`, which ask until a probe shows what they do; the events other than `SessionStart`, `PreToolUse`, `PostToolUse` and `Stop`; a destructive shell command through the agy CLI (not run: that needs a permission the probe did not take); Antigravity's behaviour when a hook times out or exits non-zero; the IDE and the App.

## The guards on Codex, Cursor and Copilot

**None of this was run in Codex, Cursor or Copilot: it follows their documentation and the unit tests, and is NOT VERIFIED.**

**Codex** loads hooks from `.codex/hooks.json` once you have reviewed and trusted them in `/hooks`; the trust is tied to the hook's hash, so a release that changes the command asks again. `vulcan project sync` merges one `PreToolUse` entry with the matcher `Bash|apply_patch`. A patch is read file by file: `*** Add File:` counts as a write, and `*** Update File:`, `*** Delete File:` and `*** Move to:` as edits, so `guard-outside` sees the paths.

Codex does not support `ask` for a tool call, so an ask is printed as a deny that says a human must confirm. An event it cannot read, and a process that cannot reply, are a deny of every call except a repair line (`bun install` or `bun node_modules/.bin/vulcan project sync` through `Bash`). `--dangerously-bypass-hook-trust` runs unreviewed hooks, which is the user's call.

**Cursor** loads the Claude hooks of `.claude/settings.json` by default (Settings, Agents, Third-Party Imports turns it off), maps `PreToolUse` to `preToolUse`, `Bash` to `Shell` and `Edit` to `Write`, honors `hookSpecificOutput.permissionDecision` and exit code 2, and sets `CLAUDE_PROJECT_DIR` and `CURSOR_PROJECT_DIR`. What the guards do about it: the hook input reader reads `Shell` (and `shell`, `bash`) as `Bash`; where `CURSOR_PROJECT_DIR` is set an `ask` is printed as a `deny`, because Cursor accepts but does not enforce an `ask` on a tool call. `sync` writes no `.cursor/hooks.json`: a second set could run the guards twice.

**Copilot** (the CLI and the Copilot harness of VS Code) reads `.claude/settings.json` hooks as well, and documents `permissionDecision` and `permissionDecisionReason` at the top level of a `preToolUse` reply, where a Claude hook puts them under `hookSpecificOutput`. Every decision of the guards carries both; Claude Code ignores the top-level pair (checked with a real run). A non-zero exit of a Copilot `preToolUse` hook denies the call, and Copilot does not document `CLAUDE_PROJECT_DIR`, which is why every wrapper falls back to the working directory.

**Not verified:** that Codex accepts the entry and honours the deny; what Cursor puts on stdin of an imported Claude hook and whether its tool name is `Shell`; whether Copilot reads the top-level fields from a Claude settings file and runs those hooks from the project root; the trust steps of Codex, Cursor and Copilot.
