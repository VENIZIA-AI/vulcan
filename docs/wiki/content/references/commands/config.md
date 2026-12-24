---
title: vulcan config
description: Inspect the merged config, find repeated defaults, format key order, and run config codemods.
---

# vulcan config

Inspects, formats, and migrates `.configs/vulcan.config.mts`. The legacy flat config shape is refused on load.

```text
vulcan config effective
vulcan config diff
vulcan config format [--check]
vulcan config codemod <name> [<dir>] [--write] [--split] [--reverse]
vulcan config codemod --list
```

## `effective` and `diff`

Read-only; work from the project root or below. Exit `0` ok, `1` config failed to load, `2` bad input.

- `vulcan config effective`: prints JSON with `config` (merged values), `from` (source layer per path), and `unmatchedRemove` (stale opt-outs).
- `vulcan config diff`: lists project values that repeat a shipped layer without editing the file.

## format

Reorders top-level and inner group keys in `.configs/vulcan.config.mts` without executing it. Keys inside `guard` stay as written.

- **Groups:** `project`, `agent`, `guard`, `board`, `knowledge`, `check`, `common`.
- **Inner order:** `project` (`name`, `key`, `layout`, `packages`, `presets`), `agent` (`list`, `hooksFolder`, `packs`, `rules`, `digest`, `owner`, `claude`), `board` (`events`, `page`, `provider`), `knowledge` (`bundle`, `wiki`, `changelogs`, `migrationFrom`, `codemodCommand`, `datedUntil`, `siteUrl`, `okf`, `atlas`), `check` (`doctor`, `commit`, `layout`), `common` (`theme`, `local`, `remove` last).
- `--check` writes nothing and exits `1` if keys would move. Syntax errors, spreads, computed keys, or missing object literals exit `2`.
- Guards deny agents from running `config format` (without `--check`) and `config codemod ... --write`.

## codemod

Previews changes unless `--write` is passed. Run `vulcan config codemod --list` to list names.

| Codemod | Change | `--reverse` |
| --- | --- | --- |
| `config-groups` | Moves flat keys into the seven groups (`--split` writes `.configs/vulcan/<group>.mts` and moves `vulcan:apps` to `export const apps`). | No |
| `type-names` | Renames `kind`/`presetKind`/`kinds` to `type`/`presetType`/`types`. | No |
| `events-use` | Rewrites `board.events.log` to `board.events.hooks.use`. | Yes |
| `events-store` | Deletes removed `board.events.maxFiles`. | No |
| `quantities` | Rewrites `board.events` literals (`maxSize`, `maxAgeDays`, `timeoutMs`, `rotate.ms`) to `{ value, unit }`. | No |
| `rules-tree` | Splits `.agents/rules.md` into `.agents/rules/<group>/general/<ID>.md`. | Yes |
| `rule-ids` | Rewrites aliased rule IDs in `.configs/`, `.agents/rules/`, and `.agents/rules.md`. | Yes |
| `config-types` | Renames legacy config TypeScript types. | Yes |

- Irreversible codemods (`config-groups`, `type-names`, `events-store`, `quantities`) exit `2` on `--reverse`; restore from git, and run `vulcan migrate apply --to <old>` **before** downgrading `@venizia/vulcan`.
- `rules-tree` moves prose into `.agents/rules/README.md` (headings shifted deeper) and does **not** rewrite relative links (`README.md` moves 1 folder deeper; rule files move 3). `--reverse` does not move prose back.
- `config-groups` refuses (exit `2`, writes nothing) on spreads, computed/unknown keys, `doctor` with a `layout` key (it is `check.layout` now), non-literal `project`, `knowledge` variable beside `okf`/`atlas`, one-line objects with comments, lost comments/imports, missing top-level refs, or syntax errors. With `--split`, also refuses unused imports, extra statements/exports, re-export chains over 3 deep, `export * as`, conflicting `export *`, modules outside `.configs/vulcan/`, missing `const apps`, or conflicting targets.

### config-types

| Earlier | Now |
| --- | --- |
| `VulcanConfig` | `VulcanConfigType` |
| `VulcanConfig.Project` .. `.Groups` | `VulcanConfig.ProjectType` .. `GroupsType` |
| `TFlatConfig` | `TVulcanConfigInput` |
| `TResolvedConfig` | `TVulcanConfigOutput` |

Files with re-exports, `import('@venizia/vulcan')`, `import * as`, unknown groups, duplicate imports, name collisions, or flat-shape lookups are skipped with a note.

## The merge

Layers merge in order: shipped defaults, enabled rule packs, then your project file. An invalid shipped layer fails load and names its file.

| Kind | Rule |
| --- | --- |
| Object | Merged key by key (plain objects only). |
| Additive array | Appends items and deduplicates strings. |
| Other arrays | Replaced by later layer. |
| Scalar | Later layer wins. |
| `common.remove` | Removes matching items after merge. |

Additive array keys supporting `common.remove`: `agent.claude.settings.permissions.allow`, `.ask`, `.deny`, `project.presets`, `knowledge.atlas.sources`, `agent.digest.oftenDropped`, `check.doctor.privateValues.acknowledged`.

## What the shipped layers hold

| Layer | Contents |
| --- | --- |
| `base/defaults.config.json` | 42 read-only Claude allow lines, 14 denies, 12 `oftenDropped` rule IDs, 1 `machine-path` acknowledgement (`**/Dockerfile*`). |
| `base/packs/venizia.config.json` | Presets `ignis` and `ardor`, atlas sources (`ignis`, `ardor`, `vulcan`), 5 script allow lines, `guard.outside: 'deny'`, `check.commit.message.agent.signature: 'deny'`. |

> [!WARNING] Allow-rule matching caveats
> Allow rules match command lines as written; glued flags, env prefixes, quoting, and redirects can bypass them. `--ext-diff` and `--textconv` denies do not override repo git config filters. `git *--output*` also matches commit messages containing `--output`, and `date -us` is not matched by `date -s`.

## See also

- [Configuration](/references/configuration/)
- [`vulcan project doctor`](/references/commands/doctor/project-checks#config-order)
