---
title: Doctor runtime checks
description: Reference for runtime and machine-local checks in vulcan project doctor covering agents, hooks, MCP, events, transports, profile, and local state.
difficulty: intermediate
---

# Doctor runtime checks

Runtime checks inspect machine-local files, agent hooks, MCP setup, the event database, transports, and clone settings. See [vulcan project doctor](../doctor) for CLI usage, exit codes, and run order.

### agents

Error and note. `.agents/local/profile.json` must be valid JSON naming only known agents; broken files fail instead of falling back to defaults. Fix the named key and run `vulcan project sync --agents <list>` (do not delete the file, as it also holds your profile). Outdated Atlas, rules, or skills blocks in `AGENTS.md` emit `info [agents]`.

### agent-hooks

Error. Runs when an agent using `hooks-json` guards (Antigravity) is chosen and `.agents/hooks.json` is valid JSON containing `vulcan-guards` or `vulcan-events`. Checks **every** entry, because Antigravity silently ignores the entire file on a single malformed entry, disabling all guards.

| Event group | Events | Required shape |
| --- | --- | --- |
| Flat | `SessionStart`, `Stop`, `PreInvocation`, `PostInvocation` | Object with non-empty string `command` (no matcher group) |
| Grouped | `PreToolUse`, `PostToolUse` | Object with string `matcher` and `hooks` array of flat command hooks |

### guards-pin

Warning. Checks that `<agent.hooksFolder>/node_modules/@venizia/vulcan` contains `base/hooks/guard.ts`. Skipped if `hooksFolder` is unset, `guard.ts` exists, or the pin is uninstalled and `.claude/settings.json` has no `guard.ts` entry.

- If `.claude/settings.json` holds the `guard.ts` entry: warns that it cannot run and **every call except a repair line is denied**. Run `vulcan project sync` or pin a release with `guard.ts`.
- Otherwise: warns that legacy guard entries are in use.

### run-workflow

Warning. Runs when Antigravity is chosen and `guard.antigravity.runWorkflow.use` is `true` in config or in the synced manifest. `run_workflow` is unguarded: its Python can modify any file, including the guard policy. Reports all three states (both on, manifest on / config off, config on / manifest off) and prompts `vulcan project sync` when out of sync.

### mcp

Warning. Checks root `.mcp.json` when a chosen agent reads it (Claude Code, omp, or Copilot CLI). Missing `.mcp.json` is reported by [`adapters`](./project-checks#adapters).

- Expects valid JSON with server `atlas` running `bun node_modules/.bin/vulcan atlas mcp --root .` (warns on missing `atlas`, legacy `x atlas`, or `bunx` forms). To serve another project's knowledge, use `knowledge.atlas.sources` and keep `--root .`.
- Warns if git lists `.mcp.json` as untracked and unignored (breaks clean-tree checks). Add `/.mcp.json` to `.gitignore` or run `vulcan project sync` at repo root.
- If `.claude/settings.json` exists, warns when `enabledMcpjsonServers` omits `atlas`.

### local

Error, warning, and note. Seven checks share the `local` name:

1. **tmp too deep (warning):** default `.agents/tmp` yields a Chromium `SingletonSocket` path over 107 chars (Linux; macOS allows 104, not checked). Set short `common.local.tmp` and run `sync`, or use a shorter checkout path.
2. **tmp invalid or still too deep (error):** fails if `common.local.tmp` overlaps a layout folder, contains git-tracked files, or still exceeds 107 chars.
3. **layout (warning):** `.agents/local/`, `/.claude/settings.json`, and `tmp` must be gitignored; required subfolders and `tmp` must exist; no legacy `.agents/vulcan.local.json` or untracked `claude.launch.settings.json`.
4. **leftovers (warning):** entries `vulcan project clean` removes (`STALE`, `MERGED`, `ORPHAN`, `SHIPPED`, excluding `GONE`): `tmp/` > 1 day, non-repo `clones/` > 14 days, worktrees, tagged release candidates, browser scratch folders > 1 hour.
5. **stray entries (warning):** unknown entries directly under `.agents/local/` (count, total size, first 10 names). Nothing removes them automatically.
6. **owner reply off in settings (warning):** `VULCAN_OWNER_REPLY=off` in `.claude/settings.json` or `.claude/settings.local.json` `env` strips owner shape/profile cards from every session.
7. **owner reply off in shell (note):** `VULCAN_OWNER_REPLY=off` in the current shell environment.

### profile

Warning. Up to three checks on `.agents/local/profile.json`:

- **Unreadable or invalid:** legacy keys (`agents`, `events`, `local`, `board.agents`) fail until `vulcan project sync` migrates them. `vulcan profile reset --yes` keeps valid `agent`, `board`, and `common` keys while dropping broken ones.
- **Not gitignored:** add `.agents/local/` to `.gitignore`.
- **Tracked by git:** run `git rm --cached .agents/local/profile.json`.

### commit-hook

Warning. Checks `commit-msg` (when `check.commit.message` enables checks) and `post-commit` (when `board.events.postCommit.use` is `true`). Never fails doctor because hooks are per-clone.

| State | Fix |
| --- | --- |
| Missing or out of date / non-executable | Run `vulcan project sync` |
| Custom hook or `core.hooksPath` unwired | Add `bun node_modules/.bin/vulcan check commit "$1"` or the [event commit-hook](/references/commands/event/commands#vulcan-event-commit-hook) snippet |
| Owned by another project | Keep the owner or remove it and run `vulcan project sync` |

### events-size

Warning. Runs when the event log or a size limit is active and `.agents/local/vulz.db` exists. Triggers when:

- Live data minus kept rows exceeds twice `board.events.maxSize` (run `vulcan project clean --events --yes` or raise `maxSize`).
- Kept rows alone exceed `board.events.maxSize` (raise `maxSize`).
- `board.events.maxSize` is under an empty database (`180.0 KB` / `184,320` bytes) with live data (raise `maxSize`).
- `-wal` exceeds `128 MB` (close processes holding the DB open so it checkpoints).

### events-store

Error. Fails when `.agents/local/vulz.db` is invalid SQLite, fails `PRAGMA quick_check`, or was written by a newer VULCAN version.

- **Damaged database:** close every project session, then move `vulz.db`, `vulz.db-wal`, and `vulz.db-shm` aside **together** (a leftover WAL replays into a new DB). The next event creates an empty database; old events are not read again.
- **Newer VULCAN format:** the file is healthy. Upgrade `@venizia/vulcan`; do not move the file.

Other DB readers (`events-size`, `project clean`, automatic clean) treat an unreadable DB as empty and defer reporting here.

### transports

Error, warning, and note. Joins `board.events.transports` in config and `.agents/local/profile.json`. An entry ships only when both sides set `use: true` with matching `name` and `type`.

Strict profile schemas (no unknown keys):

- `parent`: absolute `path` ending in `vulz.db`.
- `http` / `tcp`: `token` and `mtls` default to `{ use: false }`. When enabled, `token` needs `secret` + `sendTo`; `mtls` needs `certificate` (`{ file }` only, exempt from `.agents/local/secrets/` and `chmod 600`, still must be a regular file), `key`, and `sendTo`.
- `udp`: requires `token`, `sendTo`, and `serverKey` (32 raw bytes Ed25519 public key in base64; small-order keys refused).

`chmod 600` checks are skipped on `win32`.

| Level | Condition | Effect / fix |
| --- | --- | --- |
| error | Profile `type` mismatches config, schema invalid, or `sendTo` host mismatch | Entry stays off; fix field |
| error | More than 8 profile entries (`MAX_ENTRIES = 8`) | Remove extra entries |
| error | Parent path invalid, non-regular, self-ref, or duplicate (path/inode) | Point to one parent `vulz.db` |
| warning | Profile name missing from config | Remove stale entry |
| warning | Parent path inside project or reciprocal parent loop | Break cycle / fix path |
| warning | Secret/cert missing, symlink, outside allowed path, or group/world-readable | Use regular file; `chmod 600` |
| warning | Shipper lock PID alive but stalled | Stop stalled process |
| warning | Manifest transports list unreadable | Run `vulcan project sync` |
| note | Config entry has no profile entry | Expected on fresh clones/CI |

### project-key

Warning. Fires when `board.events.hooks.use` is `true` and `project` is unset. New flows cannot be created without `project.key` (2 to 8 uppercase letters/digits).

### atlas-source

Warning. Reads `<cacheBase>/atlas/status.json` (default `.agents/local/cache/atlas/status.json`, or path recorded in `.agents/local/atlas-cache-base`). Warns if a declared source is `failed`, failed its last refresh, or stayed `building` over 10 minutes in a live server. Ignores closed-session builds and removed sources. Inspect with `vulcan atlas status`.

### prepare

Note. Fires when root `package.json` exists and neither `prepare` nor `postinstall` runs `vulcan project sync` (follows `bun`/`npm`/`pnpm`/`yarn` script chains and `make <target>` up to depth 4 across `GNUmakefile`, `makefile`, `Makefile`). Also notes legacy `sync` without `project`.

Recommended POSIX `sh` script (not tested on Windows):

```json
{
  "scripts": {
    "prepare": "if [ -f node_modules/.bin/vulcan ]; then bun node_modules/.bin/vulcan project sync --quiet < /dev/null || echo 'vulcan: sync did not finish: if the config is in the flat shape run bun node_modules/.bin/vulcan config codemod config-groups . --write, if it still has board.events.log run bun node_modules/.bin/vulcan config codemod events-use . --write, else run bun node_modules/.bin/vulcan project sync'; else echo 'vulcan: not installed yet: run bun install'; fi; exit 0"
  }
}
```

### claude-settings

Warning. Fires when git tracks `.claude/settings.json` (generated per clone by `vulcan project sync`). Run `git rm --cached .claude/settings.json`; `sync` adds `/.claude/settings.json` to `.gitignore` if `.claude/` is not already ignored.

### board-autostart

Note. Fires when `board.serve.autoStart` is `true` in `.agents/local/profile.json` but session start cannot launch the board: either `board.events.hooks.use` is off, or `@venizia/vulcan-board` is missing/mismatched (run the printed `bun add` command, or disable `autoStart`).

## See also

- [vulcan project doctor](../doctor)
- [Project checks](./project-checks)
- [Repo hygiene checks](./repo-hygiene-checks)
