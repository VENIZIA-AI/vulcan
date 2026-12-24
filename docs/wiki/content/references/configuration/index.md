---
title: Configuration
description: Loading errors, file layout, layers, upgrading, and environment variables for .configs/vulcan.config.mts.
difficulty: intermediate
---

# Configuration

VULCAN reads project settings from `.configs/vulcan.config.mts`, created by `vulcan project init`. Other extensions (`.ts`, `.mjs`, `.js`) are ignored; if one exists, the missing-file error names it.

| Failure | Error message |
| --- | --- |
| No file found | `no .configs/vulcan.config.mts found in <root>` |
| Import throws | `<file>: failed to load - <error>` |
| Missing default export | `<file>: no default export - write 'export default { ... }'` |
| Invalid schema | `<file>: invalid config` followed by `<path>: <message>` lines |
| Unknown key in group | `<group>.<key>: not a key of <group> (one of ...)` |
| Flat shape | `<file>: the config is in the flat shape of the earlier releases; ...` |
| Invalid shipped config | `<file>: invalid shipped config` followed by `<message>` |
| Invalid workspaces | `<file>: invalid workspaces` followed by workspace errors |

The schema is strict. Unknown keys fail `vulcan project doctor` with exit code `1`. A flat-shape config lists each moved key and points to `vulcan config codemod config-groups . --write` (`--split` writes one module per group).

Export a default object typed with `satisfies VulcanConfigType` (or wrapped in `defineConfig`):

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    list: ['claude'],
    rules: { 'V-W02-001': 'on-user-word' },
  },
} satisfies VulcanConfigType;
```

## Configuration groups

Each group has its own reference page and type (`VulcanConfig.ProjectType`, `.AgentType`, `.GuardType`, `.BoardType`, `.KnowledgeType`, `.CheckType`, `.CommonType`):

| Group | Keys |
| --- | --- |
| [`project`](/references/configuration/project) | `name`, `key`, `layout`, `packages`, `presets` |
| [`agent`](/references/configuration/agent) | `list`, `hooksFolder`, `packs`, `rules`, `digest`, `owner`, `claude` |
| [`guard`](/references/configuration/guard) | `toolOwnedPaths`, `outside`, `asks`, `writes`, `git`, `runners`, `antigravity` |
| [`board`](/references/configuration/board) | `events`, `page`, `provider` |
| [`knowledge`](/references/configuration/knowledge) | `bundle`, `wiki`, `changelogs`, `migrationFrom`, `codemodCommand`, `datedUntil`, `siteUrl`, `okf`, `atlas` |
| [`check`](/references/configuration/check) | `doctor`, `commit`, `layout` |
| [`common`](/references/configuration/common) | `theme`, `local`, `remove` |

## One file, or split into modules {#one-file-or-split-into-modules}

Both shapes load identically. `vulcan project init` creates one module per group under `.configs/vulcan/` (`index.mts`, `project.mts`, `agent.mts`, `guard.mts`, `board.mts`, `knowledge.mts`, `check.mts`, `common.mts`), imported into `.configs/vulcan.config.mts`. Run `vulcan config codemod config-groups --split --write` to split an existing config, or [`vulcan config codemod config-types`](/references/commands/config#config-types) to rename legacy type names.

- Sub-keys use types like `VulcanConfig.AgentType['claude']` or `VulcanConfig.CheckType['doctor']`.
- `vulcan package add` and `vulcan package diff` look for the `vulcan:apps` block (`export const apps`) only in `.configs/vulcan.config.mts` or `.configs/vulcan/project.mts`, ignoring links outside `.configs/`.
- `vulcan config format` orders keys in `vulcan.config.mts` and leaves imported modules untouched.
- Guards protect every module under `.configs/vulcan/` and every imported file under `.configs/`. Modules outside `.configs/` are unprotected and trigger warnings from `vulcan project sync` and `vulcan project doctor`.

## How layers combine {#how-layers-combine}

Every command reads one config merged from three layers; later layers override earlier ones:

| # | Layer | Source |
| --- | --- | --- |
| 1 | Shipped defaults | `base/defaults.config.json` |
| 2 | Each pack in `agent.packs`, in order | `base/packs/<name>.config.json` |
| 3 | Project config | `.configs/vulcan.config.mts` and imports |

Objects merge key by key. Scalars and most arrays replace earlier values. Seven arrays append instead (`agent.claude.settings.permissions.allow`, `.ask`, `.deny`, `agent.digest.oftenDropped`, `project.presets`, `knowledge.atlas.sources`, `check.doctor.privateValues.acknowledged`); use [`common.remove`](/references/configuration/common#common-remove) to drop items from them.

Outside this merge, the [personal profile](/references/configuration/agent#the-personal-profile) adjusts one developer's reply style and machine overrides, and [environment variables](#environment-variables) adjust one shell. Run `vulcan config effective` to inspect merged values and layers, or `vulcan config diff` to list project lines matching a shipped layer (it skips schema defaults).

## Upgrading

Because the schema is strict, a key added in a newer release fails in an older `vulcan`. Upgrade in order:

1. Run `bun node_modules/.bin/vulcan project upgrade` and commit the lockfile.
2. Confirm every machine and CI job installs that version.
3. Add the new key to the config.

While `vulcan` cannot read the config, `vulcan project sync` fails, the session digest and doctor report the unreadable key, and guards keep reading the last synced manifest. See [guard manifest fallback](/references/configuration/guard#guard) for missing or unreadable manifest behavior. Run `vulcan project doctor` after pulling a config change.

## Environment variables {#environment-variables}

The config loader reads no environment variables. The variables below control hooks, guards, and CLI runs:

| Variable | Value | Effect | Where allowed |
| --- | --- | --- | --- |
| `VULCAN_GUARD_ASKS` | `deny` | Denies asks; ignores `guard.toolOwnedPaths`, `guard.runners.allow`, `guard.antigravity.runWorkflow` | Launch env only; refused in `agent.claude.settings.env` |
| `VULCAN_GUARD_OUTSIDE` | `deny` | Denies outside writes; ignores the same three manifest allow lists | Launch env only; refused in `agent.claude.settings.env` |
| `VULCAN_GUARDS` | `off` | Disables `guard-git`, `guard-outside`, and flow rule (never `guard-writes` or opaque-tool checks) | Launch env only; refused in `agent.claude.settings.env` |
| `VULCAN_GUARD_DEADLINE_MS` | positive int (ms) | Shortens guard deadline (default 25 s Antigravity/Codex, 30 s omp) | Refused in `agent.claude.settings.env` |
| `VULCAN_OWNER_REPLY` | `off` | Omits owner shape card and personal profile card for that session | Command invocation only; never in `settings*.json` |
| `VULCAN_AUTO_CLEAN` | `off` | Disables daily cleanup of `.agents/local/` ([`common.local`](/references/configuration/common#common-local)) | CLI launch env |
| `VULCAN_ACTOR` | string | Overrides event writer name ([`vulcan event`](/references/commands/event/)) | CLI / hook env |
| `VULCAN_EVENTS_WAIT_MS` | positive int (ms) | Shortens 5 s wait in the omp events extension | Extension env |
| `VULCAN_MANIFEST` | path | Manifest path override passed for atlas only (not `okf`) | Set by CLI for atlas |
| `VULCAN_CONFIG`, `VULCAN_PROJECT_ROOT` | JSON, path | Resolved config and root for `vulcan atlas` and `vulcan okf` | Set by CLI |
| `VULCAN_NO_INSTALL` (`1`), `VULCAN_BUN`, `VULCAN_GIT`, `VULCAN_DIST_TAGS` | string | Test overrides for `init`, `add`, and `upgrade` | Test env |
| `BUN_OPTIONS`, `NODE_OPTIONS`, `BUN_CONFIG_*`, `BUN_INSPECT*` | any | Stripped by hooks before running a guard | Refused in `agent.claude.settings.env` |
| `CLAUDECODE`, `CLAUDE_PROJECT_DIR`, `CLAUDE_ENV_FILE`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CONFIG_DIR` | host-set | Host detection and session metadata | Set by host |

The `VULCAN_ATLAS_*` variables are on [atlas server](/references/atlas/server#staying-current-while-the-server-runs). `VULCAN_NPM_REGISTRY` points atlas at another npm registry; `VULCAN_GITHUB_API_URL`, `VULCAN_GITHUB_URL` and `VULCAN_CODELOAD_URL` replace the GitHub hosts and exist for tests.

## Section links

These anchors moved to their group pages:

### Labels follow the reader {#labels-follow-the-reader}

Moved to [agent configuration](/references/configuration/agent#labels-follow-the-reader).

### guard {#guard}

Moved to [guard configuration](/references/configuration/guard#guard).

### common.theme {#common-theme}

Moved to [common configuration](/references/configuration/common#common-theme).

### board.events {#board-events}

Moved to [board configuration](/references/configuration/board#board-events).

### check.commit {#check-commit}

Moved to [check configuration](/references/configuration/check#check-commit).

## See also

- [Sync command reference](/references/commands/sync)
- [Doctor command reference](/references/commands/doctor)
- [Rules reference](/references/rules)
