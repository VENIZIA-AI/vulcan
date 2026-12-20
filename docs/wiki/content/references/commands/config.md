---
title: vulcan config
description: Show the merged config, list repeated values, reorder keys, and run config codemods.
---

# vulcan config

`vulcan config` inspects, formats, and migrates `.configs/vulcan.config.mts`. VULCAN merges shipped defaults, enabled rule packs, and your project file, then validates the result.

```text
vulcan config effective
vulcan config diff
vulcan config format [--check]
vulcan config codemod <name> [<dir>] [--write] [--split] [--reverse]
vulcan config codemod --list
```

For example, check key order without modifying the file:

```bash
bun node_modules/.bin/vulcan config format --check
```

`effective` and `diff` are read-only and work from the project root or below.

## `effective` and `diff`

- `vulcan config effective` prints JSON with `config` (merged values), `from` (source layer per path), and `unmatchedRemove` (stale opt-outs).
- `vulcan config diff` lists values your project file repeats from a shipped layer. It does not edit the file.

Exit codes: `0` ok, `1` config failed to load, `2` bad input.

## format

Reorders top-level keys and inner group keys in `.configs/vulcan.config.mts` without executing the file. Keys inside `guard` stay as written.

- **Groups order:** `project`, `agent`, `guard`, `board`, `knowledge`, `check`, `common`.
- **Inner order:**
  - `project`: `name`, `key`, `layout`, `packages`, `presets`
  - `agent`: `list`, `packs`, `rules`, `digest`, `owner`, `claude`
  - `board`: `events`, `page`, `provider`
  - `knowledge`: `bundle`, `wiki`, `changelogs`, `migrationFrom`, `codemodCommand`, `datedUntil`, `siteUrl`, `okf`, `atlas`
  - `check`: `doctor`, `commit`, `layout`
  - `common`: `theme`, `local`, `remove` last

With `--check`, `format` writes nothing and exits `0` if ordered or `1` if keys should move. Syntax errors, spreads, computed keys, or missing object literals exit `2`. `vulcan project doctor` reports this as [`config-order`](/references/commands/doctor/project-checks#config-order).

**Agents do not run writing forms.** Guards deny `config format` without `--check` and `config codemod ... --write`. The owner runs them.

## codemod

Without `--write`, codemods preview changes and write nothing. Run `bun node_modules/.bin/vulcan config codemod --list` to see all codemods.

| Codemod | What it does | `--reverse` |
| --- | --- | --- |
| `config-groups` | Moves flat keys into the seven config groups. | No |
| `type-names` | Renames `kind`, `presetKind`, and `kinds` to `type`, `presetType`, and `types`. | No |
| `events-use` | Rewrites `board.events.log` to `board.events.hooks.use`. | Yes |
| `events-store` | Deletes the removed `board.events.maxFiles` key. | No |
| `quantities` | Rewrites `board.events` literals to `{ value, unit }`. | No |
| `rules-tree` | Splits `.agents/rules.md` into `.agents/rules/<group>/general/<ID>.md`. | Yes |
| `rule-ids` | Rewrites aliased rule IDs to canonical IDs. | Yes |
| `config-types` | Renames legacy config TypeScript types. | Yes |

- `config-groups --split` writes `.configs/vulcan/<group>.mts`, deletes folded legacy modules, and moves `vulcan:apps` into `project.mts` as `export const apps`.
- `config-groups` without `--split` updates a single config file and quoted `remove` paths.
- `config-groups` and `type-names` are not reversible. Restore from git instead, and run `vulcan migrate apply --to <old>` **before** downgrading `@venizia/vulcan`.
- `rules-tree` moves non-rule prose into `.agents/rules/README.md` and shifts its headings one level deeper.
- `rules-tree` does **not** rewrite relative links. Check the printed list by hand (`README.md` moves 1 folder deeper; rule files move 3).
- `rules-tree --reverse` rebuilds `.agents/rules.md` and deletes rule files. It does not move `README.md` prose back.
- `quantities` converts `maxSize`, `maxAgeDays`, `timeoutMs`, and `rotate.ms`. It refuses non-literals.
- `rule-ids` updates `.configs/`, `.agents/rules/`, and `.agents/rules.md`.

`config-groups` refuses (exit `2`, writes nothing) on:

- Spreads, computed keys, unknown keys, `doctor` with a `layout` key (it is `check.layout` now), or non-literal `project`.
- `knowledge` variable beside `okf`/`atlas`, one-line objects with comments, lost comments/imports, missing top-level references, or syntax errors.
- With `--split`: unused imports, extra statements/exports, re-export chains over 3 deep, `export * as`, conflicting `export *`, modules outside `.configs/vulcan/`, missing `const apps`, or conflicting target files.

### config-types

| Earlier | Now |
| --- | --- |
| `VulcanConfig` | `VulcanConfigType` |
| `VulcanConfig.Project` .. `.Groups` | `VulcanConfig.ProjectType` .. `GroupsType` |
| `TFlatConfig` | `TVulcanConfigInput` |
| `TResolvedConfig` | `TVulcanConfigOutput` |

Files with re-exports, `import('@venizia/vulcan')`, `import * as`, unknown groups, duplicate imports, name collisions, or flat-shape lookups are skipped with a note. Check them by hand.

## The merge

The legacy flat shape is refused on load.

| Kind | Rule |
| --- | --- |
| Object | Merged key by key. Plain objects only. |
| Additive array | Appends items from later layers and deduplicates strings. |
| Other arrays | Replaced by the later layer. |
| Scalar | Later layer wins. Project file is last. |
| `common.remove` | Removes matching items after all layers merge. |

Additive array keys supported by `common.remove`:

- `agent.claude.settings.permissions.allow`, `.ask`, `.deny`
- `project.presets`
- `knowledge.atlas.sources`
- `agent.digest.oftenDropped`
- `check.doctor.privateValues.acknowledged`

Shipped layers live at `base/defaults.config.json` and `base/packs/<name>.config.json`. An invalid shipped layer fails load and names its file.

## What the shipped layers hold

| Layer | Contents |
| --- | --- |
| `base/defaults.config.json` | 42 Claude allow lines, 14 denies, 12 `oftenDropped` rule IDs, one acknowledgement. |
| `base/packs/venizia.config.json` | Presets `ignis` and `ardor`, 3 atlas sources, 5 script allow lines, 2 deny settings. |

- The allow lines are read-only commands. The acknowledgement is `**/Dockerfile*` for `machine-path`.
- The pack sources are `ignis`, `ardor` and `vulcan`; its deny settings are `guard.outside: 'deny'` and `check.commit.message.agent.signature: 'deny'`.
- Allow rules match command lines as written. Glued flags, env prefixes, quoting, and redirects can bypass them.
- `--ext-diff` and `--textconv` denies do not override repo git config filters.
- `git *--output*` also matches commit messages containing `--output`. Reword the message if blocked.
- `date -us` is not matched by `date -s`.

## See also

- [Configuration](/references/configuration/)
