---
title: Doctor runtime checks
description: Reference for runtime and machine-local checks in vulcan project doctor covering agents, hooks, MCP, events, transports, profile, and local state.
difficulty: intermediate
---

# Doctor runtime checks

These checks verify machine-local files, agent hooks, MCP setup, the event database, transports, and clone settings.
Back to the [vulcan project doctor overview](../doctor).

### agents

Error and note.
`.agents/local/profile.json` stores your chosen agents on this machine.
It must be valid JSON and name only known agents; a broken file fails instead of falling back to a default.

```text
$ bun node_modules/.bin/vulcan project doctor
  [agents] .agents/local/profile.json: .agents/local/profile.json is not valid JSON - fix it (or move it aside), then run: vulcan project sync --agents <list>
vulcan project doctor: 1 violation(s)
```

Fix the named key in `.agents/local/profile.json`, then run `vulcan project sync --agents <list>`.
The file also holds your profile, so do not delete it just to fix agents.

Note: a missing or out-of-date Atlas, rules, or skills block in `AGENTS.md` prints `info [agents] AGENTS.md: ...`.
It never changes the exit code.

### agent-hooks

Error.
Runs only when an agent using `hooks-json` guards (Antigravity) is chosen and `.agents/hooks.json` is valid JSON containing `vulcan-guards` or `vulcan-events`.
Non-JSON files or files without either key return no findings.

Doctor checks **every** entry in `.agents/hooks.json`, including VULCAN's own entries.
Antigravity ignores the whole file on a single malformed entry, which silently disables all guards.

| Event group | Events | Required shape |
| --- | --- | --- |
| Flat events | `SessionStart`, `Stop`, `PreInvocation`, `PostInvocation` | Each item is an object with a non-empty string `command` (no matcher group) |
| Grouped events | `PreToolUse`, `PostToolUse` | Each item has a string `matcher` and a `hooks` array of flat command hooks |

Every error starts with `Antigravity ignores this whole file, so the VULCAN guards do not run: `, followed by one of:

- `invalid hook "<name>": <event>[<i>]: command hook must specify 'command' (<event> is a flat list of command hooks, not a matcher group)`
- `invalid hook "<name>": <event>[<i>]: a matcher group needs a 'matcher' and a 'hooks' list of command hooks (<event> is grouped)`

### guards-pin

Warning.
Checks whether the pinned package at `<agent.hooksFolder>/node_modules/@venizia/vulcan` contains `base/hooks/guard.ts`.

The check is skipped when:

- `agent.hooksFolder` is unset;
- `guard.ts` is present in the pinned package;
- the pin is not installed and `.claude/settings.json` does not hold the `guard.ts` entry.

File reported: `<hooksFolder>/node_modules/@venizia/vulcan/package.json`.

Two warning messages exist:

- **`.claude/settings.json` holds the `guard.ts` entry:** ``<hooksFolder> has no base/hooks/guard.ts, but .claude/settings.json holds the entry that runs it: it cannot run, and every call bar a repair line is denied. Run `bun node_modules/.bin/vulcan project sync` to write the guard entries of the earlier release, or pin a release that has guard.ts``.
- **Otherwise:** `` <hooksFolder> has no base/hooks/guard.ts: the guard entries of the earlier release are the ones in use. Pin a release that has it, then run `bun node_modules/.bin/vulcan project sync` ``.

### run-workflow

Warning.
Runs only when Antigravity (`hooks-json` guards) is chosen and either `config.guard.antigravity.runWorkflow.use` or the synced manifest's `runWorkflow` is `true`.

File reported: `.configs/vulcan.config.mts`.
`run_workflow` is unguarded: its Python can change any file, including the guard policy.

Doctor reports all three states:

- Both config and manifest on: warns that `run_workflow` is unguarded.
- Manifest on, config off: warns that the guards obey the manifest and tells you to run `vulcan project sync`.
- Config on, manifest off: warns that it is not yet in the manifest and tells you to run `vulcan project sync`.

### mcp

Warning.
Checks root `.mcp.json` when a chosen agent reads it (Claude Code, omp, or Copilot CLI).
A missing `.mcp.json` is reported by [`adapters`](./project-checks#adapters) instead.

Doctor expects:

- `.mcp.json` is valid JSON containing server `atlas` running `bun node_modules/.bin/vulcan atlas mcp --root .`.
- Git does not list `.mcp.json` as untracked and unignored (otherwise a clean-tree check fails). Add `/.mcp.json` to `.gitignore`, or run `vulcan project sync` at the repo root so it is added to `.git/info/exclude`.
- When `.claude/settings.json` exists, `enabledMcpjsonServers` includes `atlas` so Claude enables the server without prompting.

```text
  warning [mcp] .mcp.json: the atlas entry is { "command": "bun", "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "../ignis"] }, expected "atlas": { "command": "bun", "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."] }
  warning [mcp] .claude/settings.json: enabledMcpjsonServers does not include atlas (has: ignis-knowledge): Claude asks before using the server - run vulcan project sync
```

To serve another project's knowledge, add it under `knowledge.atlas.sources` in `.configs/vulcan.config.mts` and keep `--root .`.

Other `.mcp.json` warnings emitted by `mcp`:

- Invalid JSON: `not valid JSON - it must hold <expected entry> under mcpServers`.
- Missing `atlas` server: `no server named atlas (found: <names|none>): a differently named server is not enabled automatically - use <expected entry>`.
- Previous `x atlas` args: ``the atlas entry is out of date: it starts the server with the old `x atlas` form, which is `atlas` now (the old name still works in this release) - run 'bun node_modules/.bin/vulcan project sync' to rewrite it as <expected entry>``.
- Legacy `bunx` args: `the atlas entry is out of date: it starts the server through bunx, which can run a copy it cached when the bin is not linked there - run 'bun node_modules/.bin/vulcan project sync' to rewrite it as <expected entry>`.

### local

Error, warning, and note.
Seven checks share the `local` name (1 error, 5 warnings, 1 note):

1. **tmp too deep (warning):** when `common.local.tmp` is unset, checks the default `.agents/tmp` path. Chrome and Chromium create `org.chromium.Chromium.XXXXXX/SingletonSocket` under the temp folder. Unix socket paths allow at most 107 characters on Linux (104 on macOS, not counted by this check). Set `common.local.tmp` to a short folder and run `vulcan project sync`, or use a shorter checkout path.
2. **tmp invalid or still too deep (error):** validates `common.local.tmp`. The reported file is `.agents/local/profile.json` when set in the profile, or the config file when set there. Fails if the folder is or overlaps a layout folder, contains git-tracked files, or still produces a browser socket path over 107 characters.
3. **layout (warning):** checks `LocalPlan.planWorkspace`: `.agents/local/`, `/.claude/settings.json`, and the configured `tmp` folder are gitignored (when `.gitignore` exists), required non-`onDemand` subfolders (excluding `tmp`) exist under `.agents/local/`, the effective `tmp` folder exists, no legacy `.agents/vulcan.local.json` remains unmigrated, and no old `claude.launch.settings.json` remains (which `sync` removes only when untracked).
4. **leftovers (warning):** warns once for entries that `vulcan project clean` removes in `STALE`, `MERGED`, `ORPHAN`, or `SHIPPED` state across all clean scopes (`GONE` is excluded):
   - `tmp/` files older than 1 day;
   - non-repository folders under `clones/` older than 14 days (git clones are kept);
   - worktrees;
   - release candidates whose version is already tagged;
   - browser `com.google.Chrome.*` and `org.chromium.Chromium.*` folders (with optional leading dot) older than 1 hour.
5. **stray entries (warning):** entries directly under `.agents/local/` that are not part of [the layout](/guides/core-concepts/the-agents-folder), files written by VULCAN, or browser scratch folders. Reports count, total size, and the first ten names. Nothing removes them automatically; move scratch to `tmp/`, kept files to `reports/`, agent state to `agents/<name>/`, and shared scripts to tracked `scripts/`.
6. **owner reply off in settings (warning):** `.claude/settings.json` or `.claude/settings.local.json` sets `VULCAN_OWNER_REPLY=off` in `env`. Every session loses its owner shape and profile cards. Remove it from `env`.
7. **owner reply off in shell (note):** `VULCAN_OWNER_REPLY=off` is set in the shell running doctor. Sessions started from that shell lose their owner shape and profile cards. Unset it in an owner shell.

Run `bun node_modules/.bin/vulcan project sync` for layout issues and the `vulcan project clean` command printed in the warning for leftovers (omit `--yes` to preview).

### profile

Warning.
Checks `.agents/local/profile.json` with up to three independent warnings:

- **Unreadable or invalid file:** if the error contains `removed: it is`, doctor prints it directly. Otherwise it appends advice to fix the named key and notes that `vulcan profile reset --yes` keeps valid `agent`, `board`, and `common` keys while dropping a broken one. Legacy keys (`agents`, `events`, `local`, `board.agents`) are refused until `vulcan project sync` moves them.
- **Not gitignored:** warns to add `.agents/local/` to `.gitignore` (`vulcan project sync` does this).
- **Tracked by git:** warns to run `git rm --cached .agents/local/profile.json` while keeping `.agents/local/` in `.gitignore`.

### commit-hook

Warning.
Hooks belong to one clone, so missing or stale hooks never fail doctor.
Checks `commit-msg` when `check.commit.message` enables a check ([vulcan check commit](/references/commands/commit-check)), and checks `post-commit` when `board.events.postCommit.use` is `true`.

```text
  warning [commit-hook] .git/hooks/commit-msg: the commit-msg hook is not installed, so commit messages are not checked - run 'bun node_modules/.bin/vulcan project sync' (make vulcan-sync)
```

For `post-commit`, the missing-hook message says `your own commits are not logged` and calls the feature `commit log`.

| Message | Cause | Fix |
| --- | --- | --- |
| `is not installed` | Hook file is missing in this clone | Run `vulcan project sync` |
| `is out of date` | Old template or missing execute bit | Run `vulcan project sync` |
| `does not run the commit check` / `commit log` | Custom hook or `core.hooksPath` hook lacks command | Add `bun node_modules/.bin/vulcan check commit "$1"` or event hook |
| `this project's commit check is not installed: ...` / `this project's commit log is not installed: ...` | Shared hook belongs to another project | Keep the owner or remove it and run `vulcan project sync` |

### events-size

Warning.
Runs when the event log or a size limit is active and `.agents/local/vulz.db` exists.
Triggers when any of these holds:

- Live data minus kept rows exceeds twice `board.events.maxSize`. Run `vulcan project clean --events --yes` or raise `maxSize`.
- Kept rows alone (what retention never removes: where each flow is, the work order, moved ids) exceed `board.events.maxSize`. Raise `maxSize`.
- `board.events.maxSize` is smaller than an empty database (`180.0 KB`, `184,320` bytes) and the event database has live data (`liveBytes > 0`). Raise `maxSize`.
- The `-wal` log file exceeds 128 MB. Close processes holding the database open so the log checkpoints.

```text
  warning [events-size] .configs/vulcan.config.mts: .agents/local/vulz.db holds 121.4 MB, more than twice board.events.maxSize (50.0 MB): run vulcan project clean --events --yes, or raise maxSize
```

### events-store

Error.
Triggers when `.agents/local/vulz.db` is not a valid SQLite file, fails `PRAGMA quick_check`, or was written by a newer VULCAN version.

- **Damaged database:** close every session of the project, then move `vulz.db`, `vulz.db-wal`, and `vulz.db-shm` aside together (a leftover log replays into a new file). The next event creates a new database; events in the old one are not read again.
- **Newer VULCAN format:** the file is healthy. Upgrade `@venizia/vulcan` and do not move the file.

Other checks that read the database (`events-size`, `project clean`, automatic clean) treat an unreadable database as empty and defer reporting here.

### transports

Error, warning, and note.
Joins `board.events.transports` from the config with `board.events.transports` in `.agents/local/profile.json` using `Object.hasOwn` lookup.
An entry ships only when both sides set `use: true` and share the same `name` and `type`.

Profile entries use strict object schemas (no unknown keys):

- `parent`: requires absolute `path` (starting with `/` or `[A-Za-z]:[\\/]`).
- `http` and `tcp`: `token` and `mtls` default to `{ use: false }`. When `use: true`, `token` requires `secret` and `sendTo`, and `mtls` requires `certificate`, `key`, and `sendTo`. `mtls.certificate` accepts `{ file }` only and is exempt from `.agents/local/secrets/` and `chmod 600` (it still must be a regular file, not a symlink).
- `udp`: requires `token`, `sendTo`, and `serverKey` (32 raw bytes of the server Ed25519 public key in base64; small-order keys are refused).

Secret permission checks (`chmod 600`) are skipped on `win32`.

```text
  [transports] transports.central: the profile entry's type is not http but tcp: it is off, so nothing is sent to a destination of another kind
```

| Level | Condition | Effect / fix |
| --- | --- | --- |
| error | Profile `type` does not match config `type` | Entry stays off; align `type` values |
| error | Profile entry fails schema validation | Entry stays off; fix the reported field |
| error | More than 8 entries in profile (`MAX_ENTRIES = 8`) | Remove extra profile transport entries |
| error | Secret `sendTo` host differs from entry host | Entry stays off until `sendTo` matches |
| error | Parent path does not end in `vulz.db` | Point `path` at parent's `vulz.db` |
| error | Parent path is not a regular file | Replace with regular `vulz.db` file |
| error | Parent path points to this project's own DB | Remove self-reference |
| error | Two active parent entries reach the same file | Keep one entry (checked by path and inode) |
| warning | Profile entry name missing from config | Remove typo or deleted config entry |
| warning | Parent path is inside this project | Point to another project's database |
| warning | Parent project also ships events back here | Remove one of the two parent entries |
| warning | Secret or cert file missing, symlink, outside allowed path, or readable by others | Use regular file; `chmod 600` secrets |
| warning | Shipper lock process is alive but stalled | Stop the stalled process to restart shipping |
| warning | The transports list of the manifest cannot be read | Run `vulcan project sync` to rewrite it |
| note | Config entry has no profile entry | Expected on fresh clones and CI |

### project-key

Warning.
Runs when `board.events.hooks.use` is `true` and `project` is unset in the config.
New flows cannot be created without a key (`VULZ-<key>-<number>`), though existing flows still accept event lines.

```text
  warning [project-key] .configs/vulcan.config.mts: the event log is on and project.key is not set, so no flow can be created: add project: { key: 'KEY' } (uppercase letters and digits, 2 to 8 of them), then run vulcan project sync
```

### atlas-source

Warning.
Reads `<cacheBase>/atlas/status.json` (default `.agents/local/cache/atlas/status.json`, or the custom cache base remembered in `.agents/local/atlas-cache-base`) from the last atlas server run.
Warns when a declared source is `failed`, failed its last refresh (serving an older index), or has been `building` for over ten minutes in a live server.

Not warnings:

- A build left behind by a closed session.
- A record for a source the config no longer declares.

Run `vulcan atlas status` to inspect every source; it exits `1` for any source never served or hung.

### prepare

Note.
Runs when root `package.json` exists and neither `prepare` nor `postinstall` runs `vulcan project sync`.
`bun install` executes those scripts, and `.claude/settings.json` is never committed, so a fresh clone has no hooks until sync runs.

Doctor follows `bun run`, `npm run`, `pnpm run`, and `yarn [run]` script chains without executing them.
For `make <target>` calls, it scans `GNUmakefile`, `makefile`, and `Makefile` up to depth 4 for includes, prerequisites, and nested `make` or `$(MAKE)` recipes.

The guarded script to add to `package.json` `scripts`:

```json
{
  "scripts": {
    "prepare": "if [ -f node_modules/.bin/vulcan ]; then bun node_modules/.bin/vulcan project sync --quiet < /dev/null || echo 'vulcan: sync did not finish: if the config is in the flat shape run bun node_modules/.bin/vulcan config codemod config-groups . --write, if it still has board.events.log run bun node_modules/.bin/vulcan config codemod events-use . --write, else run bun node_modules/.bin/vulcan project sync'; else echo 'vulcan: not installed yet: run bun install'; fi; exit 0"
  }
}
```

Distinct note cases:

- The old `sync` form without `project`: prints ``the install script still uses the old `sync` name (no `project` before it), which still works in this release and goes in the next: set "prepare": "..." in scripts``.
- `make <target>` reaches no sync recipe: tells you to add `bun node_modules/.bin/vulcan project sync` to one of those recipes and keep the rest of the script.
- No install script runs sync: tells you to add the guarded `prepare` script.

The script uses POSIX `sh`; it is not tested on Windows.

### claude-settings

Warning.
Triggers when git tracks `.claude/settings.json`.
`vulcan project sync` generates `.claude/settings.json` in every clone, so a committed copy drifts and produces diffs.

Run `git rm --cached .claude/settings.json`.
`vulcan project sync` adds `/.claude/settings.json` to a committed `.gitignore` that does not already ignore `.claude/`.

### board-autostart

Note.
Triggers when `board.serve.autoStart` is `true` in `.agents/local/profile.json`, but session start cannot launch the board.
One note is printed per cause:

- Event log is off: set `board.events.hooks` to `{ use: true }`.
- Missing or mismatched `@venizia/vulcan-board`: run the `bun add` command shown in the note.

Alternatively, turn `board.serve.autoStart` off in your profile.
