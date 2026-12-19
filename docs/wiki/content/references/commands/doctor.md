---
title: vulcan project doctor
description: Check the project against the VULCAN contract and fix every reported violation.
difficulty: intermediate
---

# vulcan project doctor

`vulcan project doctor` checks your project against the VULCAN contract.
It inspects configuration files, rules, skills, Makefiles, hooks, adapters, local state, and repository hygiene.

```bash
bun node_modules/.bin/vulcan project doctor
```

## Output and exit codes

Output goes to stderr.
Each finding line follows the shape `<prefix>[check] file: message`, where errors have no prefix, warnings start with `warning `, and notes start with `info `.

| Result | Exit code | Final line |
| --- | --- | --- |
| Clean or notes only | `0` | `vulcan project doctor: OK` |
| Warnings only | `0` | `vulcan project doctor: OK with N warning(s)` |
| One or more violations | `1` | `vulcan project doctor: N violation(s)` |

When the configuration file fails to load, doctor reports only `config` and returns exit code `1` with no warnings or notes.

```text
$ bun node_modules/.bin/vulcan project doctor
vulcan project doctor: OK
```

## Checks

The 37 checks are grouped across three reference pages:

- [Project checks](./doctor/project-checks): configuration, layout, rules, skills, Makefile, adapters, manifest, packages, and style.
- [Runtime checks](./doctor/runtime-checks): agents, hooks, MCP, event log, transports, profile, and local workspace.
- [Repo hygiene checks](./doctor/repo-hygiene-checks): formatting, private values, and file layout.

| Check | Group | Severity | What it verifies | Typical fix |
| --- | --- | --- | --- | --- |
| [`config`](./doctor/project-checks#config) | project | error | Config file exists, loads, exports default, matches schema | Fix syntax or keys in `.configs/vulcan.config.mts` |
| [`layout`](./doctor/project-checks#layout) | project | error | Required files exist, rules are tracked, no `base/rules.md` | Run `vulcan project init` or `rules-tree` codemod |
| [`rule-ids`](./doctor/project-checks#rule-ids) | project | error, warning | Rule references exist; no aliased IDs in config | Drop invalid `V-` IDs or update aliased IDs |
| [`rule-slots`](./doctor/project-checks#rule-slots) | project | error | Every base rule slot has a valid choice | Set allowed slot options under `rules` |
| [`skills`](./doctor/project-checks#skills) | project | error, warning | Shipped-name clashes, skill lint, `"Use when"` triggers | Rename, fix `SKILL.md`, or add `"Use when"` |
| [`make`](./doctor/project-checks#make) | project | error | `Makefile` includes `vulcan.mk`; no shipped target clash | Add `-include` line or rename project targets |
| [`adapters`](./doctor/project-checks#adapters) | project | error | Generated tool files, settings, and links match config | Run `bun node_modules/.bin/vulcan project sync` |
| [`manifest`](./doctor/project-checks#manifest) | project | error | Local and committed manifests match config | Run `vulcan project sync` and commit descriptor |
| [`changelog-folders`](./doctor/project-checks#changelog-folders) | project | error | Version changelog folders have compatible VULCAN | Install `@venizia/vulcan` `0.4.10-16` or later |
| [`tags`](./doctor/project-checks#tags) | project | error | Git tags matching `tagPattern` resolve to packages | Declare package, add alias, or ignore tag |
| [`style`](./doctor/project-checks#style) | project | error, warning, note | Shared lint config, `lint` script, no duplicate configs | Add `@venizia/dev-configs`; use `lint.toml` |
| [`scaffold`](./doctor/project-checks#scaffold) | project | error | Workspaces declare packages; scaffold marker removed | Declare `packages`; remove `vulcan:scaffold` |
| [`apps`](./doctor/project-checks#apps) | project | error | Layout folders are workspaces; packages sit in them | Update `workspaces`, move package, or fix `layout` |
| [`config-defaults`](./doctor/project-checks#config-defaults) | project | note | Config values that repeat shipped defaults | Run `vulcan config diff` and remove repeats |
| [`config-order`](./doctor/project-checks#config-order) | project | note | Top-level config keys follow canonical order | Run `vulcan config format` |
| [`config-modules`](./doctor/project-checks#config-modules) | project | warning | Config imports stay protected inside `.configs/` | Move module under `.configs/` via relative import |
| [`config-remove`](./doctor/project-checks#config-remove) | project | warning | `remove` entries match an item in the merged array | Delete unmatched `remove` entries |
| [`workspace-packages`](./doctor/project-checks#workspace-packages) | project | warning | Workspace members match explicit `packages` and rules | Add member, rename folder, or delete `packages` |
| [`agents`](./doctor/runtime-checks#agents) | runtime | error, note | Stored agents parse; `AGENTS.md` blocks are current | Fix `.agents/local/profile.json` and run `sync` |
| [`agent-hooks`](./doctor/runtime-checks#agent-hooks) | runtime | error | Every `.agents/hooks.json` entry has valid shape | Use flat command hooks or grouped matchers |
| [`guards-pin`](./doctor/runtime-checks#guards-pin) | runtime | warning | `agent.hooksFolder` includes `base/hooks/guard.ts` | Pin a release with `guard.ts`, then run `sync` |
| [`run-workflow`](./doctor/runtime-checks#run-workflow) | runtime | warning | Antigravity `runWorkflow` is enabled and unguarded | Disable `guard.antigravity.runWorkflow` or accept |
| [`mcp`](./doctor/runtime-checks#mcp) | runtime | warning | `.mcp.json` `atlas` entry, ignore state, Claude setting | Fix entry, ignore `/.mcp.json`, or run `sync` |
| [`local`](./doctor/runtime-checks#local) | runtime | error, warning, note | `.agents/local/`, tmp path depth, leftovers, reply switch | Set short `common.local.tmp`; run `sync`/`clean` |
| [`profile`](./doctor/runtime-checks#profile) | runtime | warning | `.agents/local/profile.json` is valid and gitignored | Fix key, ignore `.agents/local/`, or untrack file |
| [`commit-hook`](./doctor/runtime-checks#commit-hook) | runtime | warning | `commit-msg` and `post-commit` hooks are wired | Run `vulcan project sync` or add hook command |
| [`events-size`](./doctor/runtime-checks#events-size) | runtime | warning | Event DB size, `maxSize` floor, and `-wal` log size | Run `vulcan project clean --events --yes` |
| [`events-store`](./doctor/runtime-checks#events-store) | runtime | error | Event DB is readable SQLite from this VULCAN version | Move `vulz.db*` aside together or upgrade VULCAN |
| [`transports`](./doctor/runtime-checks#transports) | runtime | error, warning, note | Transport config/profile match, paths, secrets, locks | Align profile entry, fix path, or `chmod 600` |
| [`project-key`](./doctor/runtime-checks#project-key) | runtime | warning | `project.key` is set when event log hooks are on | Add `project: { key: 'KEY' }` and run `sync` |
| [`atlas-source`](./doctor/runtime-checks#atlas-source) | runtime | warning | Last atlas server run recorded source failures or hangs | Run `vulcan atlas status` and fix the source |
| [`prepare`](./doctor/runtime-checks#prepare) | runtime | note | Root install script runs `vulcan project sync` | Add the guarded `prepare` script to `package.json` |
| [`claude-settings`](./doctor/runtime-checks#claude-settings) | runtime | warning | `.claude/settings.json` is not tracked by git | Run `git rm --cached .claude/settings.json` |
| [`board-autostart`](./doctor/runtime-checks#board-autostart) | runtime | note | `autoStart` has event log on and matching board pkg | Enable event log, install board, or disable flag |
| [`format`](./doctor/repo-hygiene-checks#format) | repo-hygiene | warning, note | `fmt.toml` `[fmt]`, `fmt` script, no leftover oxfmt | Configure `fmt.toml` and standard `fmt` script |
| [`private-values`](./doctor/repo-hygiene-checks#private-values) | repo-hygiene | warning, note | Tracked files avoid keys, tokens, creds, IPs, paths | Remove value or acknowledge in config |
| [`file-layout`](./doctor/repo-hygiene-checks#file-layout) | repo-hygiene | warning, note | Five layout rules checked against baseline | Fix finding or update layout baseline |

### Run order

If config loading fails, only `config` runs.
Otherwise doctor runs checks in three phases:

1. **Violations:** `config`, `layout`, `rule-ids`, `rule-slots`, `skills` (shipped names), `make`, `adapters`, `agents`, `agent-hooks`, `manifest`, `changelog-folders`, `tags`, `skills` (lint), `style`, `scaffold`, `apps`, `local` (tmp folder), `events-store`, `transports` (errors).
2. **Warnings:** `rule-ids` (aliases), `guards-pin`, `run-workflow`, `config-remove`, `config-modules`, `claude-settings`, `atlas-source`, `mcp`, `commit-hook` (`commit-msg`), `commit-hook` (`post-commit`), `events-size`, `project-key`, `workspace-packages`, `local` (browser socket), `skills` (triggers), `format`/`style` (format and scripts), `format`/`style` (duplicates), `local` (workspace), `profile`, `local` (owner reply settings), `local` (stale leftovers), `local` (stray entries), `private-values`, `transports` (warnings), `file-layout`.
3. **Notes:** `config-defaults`, `config-order`, `board-autostart`, `prepare`, `agents` (`AGENTS.md` blocks), `style`/`format` (layout notes), `private-values` (acknowledged count), `local` (owner reply shell switch), `transports` (notes), `file-layout`.

### mcp

Warns when `.mcp.json` does not match the canonical `atlas` entry, is untracked and unignored, or `.claude/settings.json` does not enable `atlas`.
See [mcp in runtime checks](./doctor/runtime-checks#mcp) for full details.

### format

Warns when `.configs/formatters/fmt.toml` is missing `[fmt]` or `flavor = "oxfmt"`, a `fmt` script omits `--no-script` or `--config`, or leftover oxfmt configs exist.
See [format in repo hygiene checks](./doctor/repo-hygiene-checks#format) for full details.

## Run it in CI

Diagnostic output goes to stderr.
Redirect stderr to stdout to capture it in CI logs:

```bash
bun node_modules/.bin/vulcan project doctor 2>&1
```

You can also run the make target from `vulcan.mk`:

```bash
make vulcan-doctor
```

Fresh clones do not have gitignored adapter files yet.
Run `vulcan project sync` before `vulcan project doctor` in CI jobs so missing adapters do not fail the check:

```bash
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor 2>&1
```

## See also

- [Project checks](./doctor/project-checks)
- [Runtime checks](./doctor/runtime-checks)
- [Repo hygiene checks](./doctor/repo-hygiene-checks)
- [Configuration](/references/configuration/)
- [vulcan project sync](/references/commands/sync)
- [vulcan project clean](/references/commands/clean)
- [vulcan event](/references/commands/event/)
- [The .agents folder](/guides/core-concepts/the-agents-folder)
- [Rules](/references/rules)
