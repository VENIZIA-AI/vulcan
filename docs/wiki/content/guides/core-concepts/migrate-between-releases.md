---
title: Migrate an app between releases
description: Ask what your app must change to move a @venizia/* package to another version, newer or older, and run the codemods that can do it for you.
---

# Migrate an app between releases

`vulcan migrate plan` tells you what to change in your app to move a package from its installed version to another version, newer or older, any number of releases away. It lists structured steps (separating ones with no mention in your code under "No mention found"), breaking changelog entries without steps, and warnings when a source could not be served.

## What you need

- `@venizia/*` packages installed in the app at exact versions.
- atlas serving the repositories that publish them in `knowledge.atlas.sources` (`vulcan atlas tools` must list `migrate`).
- For `apply`, the codemod runner (default `devz`, or `knowledge.codemodCommand` of the source project) installed in the app or a parent folder up to the git root, only when a step links a codemod.
- For `apply`, the app under git so the rewrite is a diff of its own. Git only undoes tracked changes, so it is not a complete backup. `--force` skips both this check and incomplete-plan refusals. When no step links a codemod, git is not checked.

## Plan an upgrade or rollback

Run every `bun node_modules/.bin/vulcan` command from the project root (the bin is linked there only). Pass `--app <folder>` to target one workspace app; if you start in a folder with no VULCAN config, `vulcan migrate` uses the nearest enclosing project up to the git root and treats the start folder as the app.

```bash
bun node_modules/.bin/vulcan migrate plan --package @venizia/ignis --to latest
bun node_modules/.bin/vulcan migrate plan --package @venizia/ignis --from 1.1.0 --to 1.0.0
```

`--from` defaults to the installed version. `--to` accepts a version, `latest` (newest stable release) or `next` (newest release of any kind). Both come from the atlas release table, not npm; when npm returns a newer version, the plan starts with a warning to move the source ref. Omit `--package` (with `--to latest` or `next`) to plan every installed package the sources know; unreleased or local versions are skipped with a reason.

Things to watch when reading a plan:

- **`Data:` lines** warn about stored data, tokens or formats that do not cross the version boundary. Code scans cannot see them, so read them even under "No mention found".
- **Module-level symbols** (such as `@venizia/ignis-inversion`) print an import count instead of every importer; add `--verbose` to list them.
- **Re-exports** (`export * from '<package>'`) are listed separately as "only re-exported", not as mentions: your consumers may be affected, your code needs no change.
- **Rollback from a prerelease:** `--to latest` can be a downgrade when your prerelease is newer than the newest stable. The plan adds a `Note:`; use `--to next` to stay on the newest release.

## Prereleases and version folders

When a project stores its changelog as one folder per version (`changelogs/<version>/`), the plan compares your version's state (all earlier lines, plus its own line at the tag for a prerelease or today's folder for a stable) against the target's state:

| Item | Step |
|---|---|
| In your version only | Undo it, with its `downgrade` steps |
| In the target only | Apply it, with its `upgrade` steps |
| In both, and its block, section or packages changed | Undo as it was, then apply as it is (both say it changed) |
| In both, only its prose changed | Nothing |

Items to undo appear first (newest first), then items to apply (oldest first). In a mixed plan, each step names its direction.

Two limits apply:

- **Missing prerelease tags:** tag folders are read from local git history, never the network (pull with `vulcan atlas pull`). If a tag cannot be read, the plan falls back to the nearest earlier tag of the line (or earlier lines only), prints `Note:`/`Warning:` lines and is marked degraded. `apply` refuses degraded plans without `--force`.
- **Folders created after the stable release:** a prerelease with no folder at its tag reads dated entries inside that line for steps and unstructured breaking entries, and tells you to read `changelog:<X.Y.Z>` with atlas `get`.

## Run the codemods

```bash
bun node_modules/.bin/vulcan migrate apply --package @venizia/ignis --to 1.1.0
```

`apply` builds the plan and runs each linked codemod once per direction, per package, in plan order as `<runner> <name> . --write` in the app. `--reverse` is added only for steps that undo an item, never because the whole plan is a downgrade. A codemod shared by an undo step and an apply step runs twice.

For safety, the runner comes from the source project's `knowledge.codemodCommand` (default `devz codemod`) and must be a binary in `node_modules/.bin` of the app or a parent folder that resolves, every link followed, inside an installed package of that source project. Any other binary or link leaving the package is refused.

`apply` never drops a step a codemod ran: it prints its text again under "After the codemod, check each place it listed" (with any `Data:` line), because an exit code of `0` may leave manual edits behind.

| Situation | What `apply` does |
|---|---|
| Source not served, atlas behind npm, or degraded plan | Refuses and exits `1`, codemod or not; `--force` overrides |
| Dirty/untracked git tree or app not under git | Refuses and exits `1`; commit/stash first or pass `--force` |
| Runner not installed | Exits `1`, prints every step as manual |
| Codemod exits `2` with `not reversible` | Not a failure: prints step as manual with undo steps |
| Codemod fails | Stops, prints output, exits `1`; remaining codemods listed as not run |
| No step links a codemod | Writes nothing; needs neither runner nor clean tree |

On a tree that started clean, `apply` runs `git add -A` after each codemod so the next codemod does not refuse unsaved files, and leaves the result staged for `git diff --staged`. A forced run over a dirty tree stages nothing.

## When the plan holds nothing

- `N changelog entries in the window; 0 structured steps` (dated entries): entries exist, none carries a `migration` block. Read the breaking ones listed.
- In a version-folder project, the entry count includes every item of touched lines, so `0` steps can mean only prose changed.
- `No changelog entry falls between A and B`: the release table has no entry in that range; this proves nothing about the move.
- A `Warning:` above the first package heading: a source in `knowledge.atlas.sources` could not be served, so the plan covers only the rest. Run `vulcan atlas pull` to see why.

## What the scan finds

The scan reads `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` and `.cjs` files (skipping `node_modules`, `dist`, `build`, `coverage` and dot-folders). It follows static imports (named, aliased, namespace, default), re-exports, `export *` and string `import()`.

It ignores `require()` and destructured namespaces, and matches by name without types, so shadowed local variables are counted. A mention is not guaranteed to break, and "No mention found" does not prove the change is safe. Unreadable files appear under `Not read`.

## Breaking changes without steps and agent use

Entries written before a project adopted `migration` blocks appear under "Breaking changes without structured steps" with their entry id; read them with atlas `get` or on the changelog page.

An agent calls the atlas `migrate` tool, which returns the same plan as JSON and never edits the app. A person runs `vulcan migrate apply`.

## For a framework maintainer

Dated entries carry blocks in `migration:` frontmatter; version folders keep them in `migration.yaml` keyed by item id (where every `Breaking` and `Deprecated` item owes a block, regardless of date). For dated entries, [the changelog check](/references/atlas/api-reference#changelogs) requires a block on breaking entries dated on or after `knowledge.migrationFrom` (no obligation when unset or set to a version).

```yaml
migration:
  - id: thing-factory
    symbols: [Thing.make]
    upgrade: { before: "Thing.make({ name })", after: "ThingFactory.build({ name })" }
    downgrade: { steps: ["Call Thing.make({ name }) again"] }
    codemod: thing-factory
```

`codemod` names a codemod offered by the source project's runner. Codemods with a mapping table support `--reverse`.

## See also

- [`vulcan migrate`](/references/commands/migrate) for flags and exit codes.
- [The atlas tools](/references/atlas/tools#migrate) for the JSON plan.
- [Atlas](/guides/core-concepts/atlas) for adding the sources a plan reads.
