---
title: Configuration
description: Schema layout, loading errors, layers, and environment variables for .configs/vulcan.config.mts.
difficulty: intermediate
---

# Configuration

VULCAN reads project settings from `.configs/vulcan.config.mts`, the file `vulcan project init` creates.
The loader reads no other extension: `.ts`, `.mjs`, and `.js` configs are ignored.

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

When a `.ts`, `.mjs`, or `.js` config exists instead of `.mts`, the missing-file error appends `(<other> is not read: rename it to vulcan.config.mts)`.
For unrecognized top-level keys, the invalid-config lines list the key names instead of a path.
An unknown key inside a group reports the valid keys, for example `project.nme: not a key of project (one of name, key, layout, packages, presets)`.
A flat-shape config lists each moved key as `<key>: moved to <to>` and points to `vulcan config codemod config-groups . --write` (`--split` writes one module per group).

The configuration file must provide a default export. Type it with `satisfies VulcanConfigType` or `defineConfig`:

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

```ts
// .configs/vulcan.config.mts
import { defineConfig } from '@venizia/vulcan';

export default defineConfig({
  agent: {
    list: ['claude'],
    rules: { 'V-W02-001': 'on-user-word' },
  },
});
```

## Configuration groups

The config has seven groups. Each group has its own reference page and type (`VulcanConfig.ProjectType`, `.AgentType`, `.GuardType`, `.BoardType`, `.KnowledgeType`, `.CheckType`, `.CommonType`).

| Group | Keys |
| --- | --- |
| [`project`](/references/configuration/project) | `name`, `key`, `layout`, `packages`, `presets` |
| [`agent`](/references/configuration/agent) | `list`, `hooksFolder`, `packs`, `rules`, `digest`, `owner`, `claude` |
| [`guard`](/references/configuration/guard) | `toolOwnedPaths`, `outside`, `asks`, `writes`, `git`, `runners`, `antigravity` |
| [`board`](/references/configuration/board) | `events`, `page`, `provider` |
| [`knowledge`](/references/configuration/knowledge) | `bundle`, `wiki`, `changelogs`, `migrationFrom`, `codemodCommand`, `datedUntil`, `siteUrl`, `okf`, `atlas` |
| [`check`](/references/configuration/check) | `doctor`, `commit`, `layout` |
| [`common`](/references/configuration/common) | `theme`, `local`, `remove` |

The schema is strict. An unknown key fails `vulcan project doctor` with exit code 1:

```text
$ bun node_modules/.bin/vulcan project doctor
  [config] .configs/vulcan.config.mts: .configs/vulcan.config.mts: invalid config
  bogus: Unrecognized key: "bogus"
vulcan project doctor: 1 violation(s)
```

## One file, or split into modules {#one-file-or-split-into-modules}

Both shapes load the same way: the config is a module, and VULCAN reads whatever it imports.

**One file.** Put every group in `.configs/vulcan.config.mts`, as shown above.

**Split.** `vulcan project init` creates one module per group inside `.configs/vulcan/`:

```text
.configs/
  vulcan.config.mts       export default { project, agent, guard, board, knowledge, check, common } satisfies VulcanConfigType;
  vulcan/
    index.mts             export { project } from './project.mts'; ...
    project.mts           export const project = { key: 'ACME' } satisfies VulcanConfig.ProjectType;
    agent.mts             export const agent = { list: ['claude'], rules: { ... } } satisfies VulcanConfig.AgentType;
    guard.mts             export const guard = {} satisfies NonNullable<VulcanConfig.GuardType>;
    board.mts             export const board = {} satisfies VulcanConfig.BoardType;
    knowledge.mts         export const knowledge = {} satisfies VulcanConfig.KnowledgeType;
    check.mts             export const check = {} satisfies VulcanConfig.CheckType;
    common.mts            export const common = {} satisfies VulcanConfig.CommonType;
```

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';
import { agent, board, check, common, guard, knowledge, project } from './vulcan/index.mts';

export default {
  project,
  agent,
  guard,
  board,
  knowledge,
  check,
  common,
} satisfies VulcanConfigType;
```

Run `vulcan config codemod config-groups --split --write` to split an existing config (see [config codemod](/references/commands/config#codemod)). Review the diff before committing.

In a monorepo created with `vulcan project init --preset`, `project.mts` holds the `vulcan:apps` block as `export const apps`. Both `project` and `knowledge.mts` read it.
`vulcan package add` and `vulcan package diff` look for that block only inside `.configs/vulcan.config.mts` or `.configs/vulcan/project.mts`. They ignore links outside `.configs/` and refuse when the block is in neither file.

Notes on split modules:

- Type each module with its group type (`VulcanConfig.ProjectType`, `.AgentType`, `.GuardType`, `.BoardType`, `.KnowledgeType`, `.CheckType`, `.CommonType`). Sub-keys use forms like `VulcanConfig.AgentType['claude']` or `VulcanConfig.CheckType['doctor']`.
- Run [`vulcan config codemod config-types`](/references/commands/config#config-types) to rename legacy type names (`VulcanConfig`, `VulcanConfig.Project`, `TFlatConfig`, `TResolvedConfig`).
- Setting `packages` to `undefined` counts as omitting it; VULCAN derives packages from workspaces.
- `vulcan config format` orders keys in `vulcan.config.mts` and leaves imported modules untouched.
- Guards protect every module under `.configs/vulcan/` and every other file under `.configs/` that the config imports. See [the files the guards protect](/references/hooks/guard-outside#the-files-the-guards-protect).
- A module outside `.configs/` is unprotected; `vulcan project sync` and `vulcan project doctor` warn about it.

## How layers combine {#how-layers-combine}

Every command reads one resolved config merged from three layers. A later layer overrides an earlier one:

| # | Layer | Where |
| --- | --- | --- |
| 1 | Shipped defaults | `base/defaults.config.json` in the package |
| 2 | Pack config for each entry in `agent.packs`, in order | `base/packs/<name>.config.json` |
| 3 | Project config | `.configs/vulcan.config.mts` and imported modules |

VULCAN merges layers as plain data and validates the result against one schema. Unset keys take their schema default. When no layer writes `project.packages`, VULCAN derives it from `workspaces` in `package.json`.

Objects merge key by key. Scalars and most arrays replace earlier values. Seven arrays append instead:

- `agent.claude.settings.permissions.allow`, `.ask`, `.deny`
- `agent.digest.oftenDropped`
- `project.presets`
- `knowledge.atlas.sources`
- `check.doctor.privateValues.acknowledged`

Use [`common.remove`](/references/configuration/common#common-remove) to remove an item from those arrays. See [the merge](/references/commands/config#the-merge) for full merge rules.

Two inputs act outside this merge: [the personal profile](/references/configuration/agent#the-personal-profile) changes reply style for one developer, and [environment variables](#environment-variables) change hook or command behavior in one shell.

Run `vulcan config effective` to print the merged config and the layer each value came from. Run `vulcan config diff` to list project lines that match a shipped layer (it does not flag lines matching schema defaults).

## Upgrading

The schema is strict, so a key added in a newer release fails validation in an older `vulcan`. Upgrade in this order:

1. Run `bun node_modules/.bin/vulcan project upgrade`.
2. Commit the lockfile.
3. Confirm every machine and CI job installs that version.
4. Add the new key to the config.

The schema is strict. A VULCAN that does not know `presetType` and the `shared` summary cannot read a config that holds them. Upgrade the project's VULCAN before you record a shared package.

While the installed `vulcan` cannot read the config:

- `vulcan project sync` fails.
- Guards keep reading the last synced manifest (`guard.outside`, `guard.asks`, `guard.toolOwnedPaths`, `guard.writes.commands`, `guard.git.askPush`, `guard.runners.allow`, `guard.antigravity.runWorkflow`, and `guard.configModules`).
- A missing manifest in a project that has a config file sets both `asks` and `outside` to `'deny'`.
- An unreadable manifest sets `asks` to `'deny'` and leaves `outside` as `'ask'`.
- The session digest and `vulcan project doctor` report the unreadable key.

Run `vulcan project doctor` after pulling a config change.

## Environment variables

The config loader reads no environment variables. The table below lists the variables that affect hooks, guards, and CLI behavior.

| Variable | Accepted value | Effect | Where allowed |
| --- | --- | --- | --- |
| `VULCAN_GUARD_ASKS` | `deny` | Denies asks; ignores `guard.toolOwnedPaths`, `guard.runners.allow`, `guard.antigravity.runWorkflow` | Launch env only; refused in `agent.claude.settings.env` |
| `VULCAN_GUARD_OUTSIDE` | `deny` | Denies outside writes; ignores `guard.toolOwnedPaths`, `guard.runners.allow`, `guard.antigravity.runWorkflow` | Launch env only; refused in `agent.claude.settings.env` |
| `VULCAN_GUARDS` | `off` | Disables `guard-git`, `guard-outside`, and flow rule; never `guard-writes` or opaque-tool checks | Launch env only; refused in `agent.claude.settings.env` |
| `VULCAN_GUARD_DEADLINE_MS` | positive int (ms) | Shortens guard deadline (default 25 s Antigravity/Codex, 30 s omp) | Refused in `agent.claude.settings.env` |
| `VULCAN_OWNER_REPLY` | `off` | Omits owner shape card and personal profile card for that session | Command invocation only; never in `settings*.json` |
| `CLAUDECODE` | host-set | Detected by `vulcan project doctor` for Claude Code shells | Set by host |
| `VULCAN_MANIFEST` | path | Manifest path override passed for atlas only (not `okf`) | Set by CLI for atlas |
| `VULCAN_AUTO_CLEAN` | `off` | Turns off daily automatic clean of `.agents/local/` | CLI launch env; see [`common.local`](/references/configuration/common#common-local) |
| `BUN_OPTIONS`, `NODE_OPTIONS` | any | Stripped by hooks before running a guard | Refused in `agent.claude.settings.env` |
| `BUN_CONFIG_*`, `BUN_INSPECT*` | any | Stripped by hooks before running a guard | Refused in `agent.claude.settings.env` |

Other CLI and host variables:

- `VULCAN_ACTOR`: event writer name for `vulcan event add` and event hooks; overrides Claude Code's session name ([`vulcan event`](/references/commands/event/)).
- `VULCAN_EVENTS_WAIT_MS`: positive integer (ms) shortening the 5 s wait in the omp events extension at turn end and shutdown.
- `VULCAN_CONFIG`, `VULCAN_PROJECT_ROOT`: set by `vulcan atlas` and `vulcan okf` with the resolved config JSON and project root ([`okf` and `atlas`](/references/commands/#okf-and-atlas)).
- `VULCAN_NO_INSTALL` (`1`), `VULCAN_BUN`, `VULCAN_GIT`, `VULCAN_DIST_TAGS`: test overrides for `init`, `add`, and `upgrade`.
- `CLAUDE_PROJECT_DIR`, `CLAUDE_ENV_FILE`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CONFIG_DIR`: Claude Code hook and event session metadata.

Atlas server variables (`VULCAN_ATLAS_*`, `VULCAN_NPM_REGISTRY`, `VULCAN_GITHUB_API_URL`, `VULCAN_GITHUB_URL`, `VULCAN_CODELOAD_URL`) are documented separately.

## Section links

These headings moved to their group pages; the anchors below stay resolvable here.

### Labels follow the reader {#labels-follow-the-reader}

See [Labels follow the reader](/references/configuration/agent#labels-follow-the-reader) in `agent`.

### guard {#guard}

See [guard](/references/configuration/guard#guard) in `guard`.

### common.theme {#common-theme}

See [common.theme](/references/configuration/common#common-theme) in `common`.

### board.events {#board-events}

See [board.events](/references/configuration/board#board-events) in `board`.

### check.commit {#check-commit}

See [check.commit](/references/configuration/check#check-commit) in `check`.

## See also

- [Sync command reference](/references/commands/sync)
- [Doctor command reference](/references/commands/doctor)
- [Rules reference](/references/rules)
