---
title: vulcan project doctor
description: Check the project against the VULCAN contract and fix every reported violation.
difficulty: intermediate
---

# vulcan project doctor

`vulcan project doctor` validates a project against the VULCAN contract: configuration, rules, skills, Makefiles, hooks, adapters, local state, and repo hygiene.

```bash
bun node_modules/.bin/vulcan project doctor
```

## Output and exit codes

All output goes to `stderr`. Each line follows `<prefix>[check] file: message`, with no prefix for errors, `warning ` for warnings, and `info ` for notes.

| Result | Exit code | Final line |
| --- | --- | --- |
| Clean or notes only | `0` | `vulcan project doctor: OK` |
| Warnings only | `0` | `vulcan project doctor: OK with N warning(s)` |
| One or more violations | `1` | `vulcan project doctor: N violation(s)` |

If `.configs/vulcan.config.mts` fails to load, doctor reports only `config` and exits `1` with no warnings or notes.

## Checks

The 37 checks live on three pages:

- [Project checks](./doctor/project-checks) (18): config, layout, rules, skills, Makefile, adapters, manifest, packages, and style.
- [Runtime checks](./doctor/runtime-checks) (16): agents, hooks, MCP, event log, transports, profile, and local workspace.
- [Repo hygiene checks](./doctor/repo-hygiene-checks) (3): formatting, private values, and file layout.

| Check | Group | Severity | Verifies | Typical fix |
| --- | --- | --- | --- | --- |
| [`config`](./doctor/project-checks#config) | project | error | Config exists, loads, exports default, matches schema | Fix `.configs/vulcan.config.mts` |
| [`layout`](./doctor/project-checks#layout) | project | error | Required files, tracked rules, no `base/rules.md` | Run `vulcan project init` or `rules-tree` codemod |
| [`rule-ids`](./doctor/project-checks#rule-ids) | project | error, warning | Valid rule refs, file names and IDs; no aliased IDs in config | Drop unknown IDs or update aliases |
| [`rule-slots`](./doctor/project-checks#rule-slots) | project | error | Valid base rule slot choices | Set allowed options under `rules` |
| [`skills`](./doctor/project-checks#skills) | project | error, warning | Shipped-name clashes, skill lint, `"Use when"` triggers | Rename, fix `SKILL.md`, or add `"Use when"` |
| [`make`](./doctor/project-checks#make) | project | error | `Makefile` includes `vulcan.mk`; no target clash | Add `-include` line or rename target |
| [`adapters`](./doctor/project-checks#adapters) | project | error | Generated tool files, settings, and links match config | Run `vulcan project sync` |
| [`manifest`](./doctor/project-checks#manifest) | project | error | Local and committed manifests match config | Run `vulcan project sync` and commit descriptor |
| [`changelog-folders`](./doctor/project-checks#changelog-folders) | project | error | Version changelog folders have compatible VULCAN | Install `@venizia/vulcan` `0.4.10-16`+ |
| [`tags`](./doctor/project-checks#tags) | project | error | Git tags matching `tagPattern` resolve to packages | Declare package, add alias, or ignore tag |
| [`style`](./doctor/project-checks#style) | project | error, warning, note | Shared lint config, `lint` script, no duplicates | Add `@venizia/dev-configs`; use `lint.toml` |
| [`scaffold`](./doctor/project-checks#scaffold) | project | error | Workspaces declare packages; scaffold marker gone | Declare `packages`; remove `vulcan:scaffold` |
| [`apps`](./doctor/project-checks#apps) | project | error | Layout folders are workspaces; packages sit inside | Update `workspaces`, move package, or fix `layout` |
| [`config-defaults`](./doctor/project-checks#config-defaults) | project | note | Config values repeating shipped defaults | Run `vulcan config diff` and remove repeats |
| [`config-order`](./doctor/project-checks#config-order) | project | note | Top-level config keys in canonical order | Run `vulcan config format` |
| [`config-modules`](./doctor/project-checks#config-modules) | project | warning | Config imports stay protected inside `.configs/` | Move module under `.configs/` via relative import |
| [`config-remove`](./doctor/project-checks#config-remove) | project | warning | `remove` entries match an item in the merged array | Delete unmatched `remove` entries |
| [`workspace-packages`](./doctor/project-checks#workspace-packages) | project | warning | Workspace members match `packages` and rules | Add member, rename, or delete `packages` |
| [`agents`](./doctor/runtime-checks#agents) | runtime | error, note | Stored agents parse; `AGENTS.md` blocks current | Fix `.agents/local/profile.json` and run `sync` |
| [`agent-hooks`](./doctor/runtime-checks#agent-hooks) | runtime | error | Every `.agents/hooks.json` entry has valid shape | Use flat command hooks or grouped matchers |
| [`guards-pin`](./doctor/runtime-checks#guards-pin) | runtime | warning | `agent.hooksFolder` includes `base/hooks/guard.ts` | Pin a release with `guard.ts`, then run `sync` |
| [`run-workflow`](./doctor/runtime-checks#run-workflow) | runtime | warning | Antigravity `runWorkflow` is enabled and unguarded | Disable `guard.antigravity.runWorkflow` or accept |
| [`mcp`](./doctor/runtime-checks#mcp) | runtime | warning | `.mcp.json` `atlas` entry, ignore state, Claude setting | Fix entry, ignore `/.mcp.json`, or run `sync` |
| [`local`](./doctor/runtime-checks#local) | runtime | error, warning, note | `.agents/local/`, tmp depth, leftovers, reply switch | Set short `common.local.tmp`; run `sync`/`clean` |
| [`profile`](./doctor/runtime-checks#profile) | runtime | warning | `.agents/local/profile.json` valid and gitignored | Fix key, ignore `.agents/local/`, or untrack |
| [`commit-hook`](./doctor/runtime-checks#commit-hook) | runtime | warning | `commit-msg` and `post-commit` hooks wired | Run `vulcan project sync` or add hook command |
| [`events-size`](./doctor/runtime-checks#events-size) | runtime | warning | Event DB size, `maxSize` floor, and `-wal` size | Run `vulcan project clean --events --yes` |
| [`events-store`](./doctor/runtime-checks#events-store) | runtime | error | Event DB is readable SQLite from this version | Move `vulz.db*` aside together or upgrade VULCAN |
| [`transports`](./doctor/runtime-checks#transports) | runtime | error, warning, note | Transport config/profile match, paths, secrets, locks | Align profile entry, fix path, or `chmod 600` |
| [`project-key`](./doctor/runtime-checks#project-key) | runtime | warning | `project.key` set when event hooks are on | Add `project: { key: 'KEY' }` and run `sync` |
| [`atlas-source`](./doctor/runtime-checks#atlas-source) | runtime | warning | Last atlas server run had failed/hung sources | Run `vulcan atlas status` and fix the source |
| [`prepare`](./doctor/runtime-checks#prepare) | runtime | note | Root install script runs `vulcan project sync` | Add guarded `prepare` script to `package.json` |
| [`claude-settings`](./doctor/runtime-checks#claude-settings) | runtime | warning | `.claude/settings.json` is not tracked by git | Run `git rm --cached .claude/settings.json` |
| [`board-autostart`](./doctor/runtime-checks#board-autostart) | runtime | note | `autoStart` has event log on and board package | Enable log, install board, or disable flag |
| [`format`](./doctor/repo-hygiene-checks#format) | repo-hygiene | warning, note | `fmt.toml` `[fmt]`, `fmt` script, no leftover oxfmt | Configure `fmt.toml` and standard `fmt` script |
| [`private-values`](./doctor/repo-hygiene-checks#private-values) | repo-hygiene | warning, note | Tracked files avoid keys, tokens, creds, IPs, paths | Remove value or acknowledge in config |
| [`file-layout`](./doctor/repo-hygiene-checks#file-layout) | repo-hygiene | warning, note | Five layout rules checked against baseline | Fix finding or update layout baseline |

### Run order

1. **Violations:** `config`, `layout`, `rule-ids`, `rule-slots`, `skills` (shipped names), `make`, `adapters`, `agents`, `agent-hooks`, `manifest`, `changelog-folders`, `tags`, `skills` (lint), `style`, `scaffold`, `apps`, `local` (tmp folder), `events-store`, `transports` (errors).
2. **Warnings:** `rule-ids` (aliases), `guards-pin`, `run-workflow`, `config-remove`, `config-modules`, `claude-settings`, `atlas-source`, `mcp`, `commit-hook` (`commit-msg`, `post-commit`), `events-size`, `project-key`, `workspace-packages`, `local` (browser socket), `skills` (triggers), `format`/`style` (scripts, duplicates), `local` (workspace, owner reply settings, leftovers, stray entries), `profile`, `private-values`, `transports` (warnings), `file-layout`.
3. **Notes:** `config-defaults`, `config-order`, `board-autostart`, `prepare`, `agents` (`AGENTS.md` blocks), `style`/`format` (legacy layout), `private-values` (acknowledged count), `local` (owner reply shell switch), `transports` (notes), `file-layout`.

### mcp

See [mcp in runtime checks](./doctor/runtime-checks#mcp).

### format

See [format in repo hygiene checks](./doctor/repo-hygiene-checks#format).

## Run it in CI

Fresh clones lack gitignored adapters, so run `sync` first and redirect `stderr` to `stdout` (or use `make vulcan-doctor`):

```bash
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor 2>&1
```

## See also

- [Project checks](./doctor/project-checks)
- [Runtime checks](./doctor/runtime-checks)
- [Repo hygiene checks](./doctor/repo-hygiene-checks)
