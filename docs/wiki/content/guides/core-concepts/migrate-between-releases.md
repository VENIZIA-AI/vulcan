---
title: Migrate an app between releases
description: Ask what your app must change to move a @venizia/* package to another version, newer or older, and run the codemods that can do it for you.
---

# Migrate an app between releases

`vulcan migrate plan` tells you what to change in your app to move a package from the version you run to another one. The other version can be newer or older, and any number of releases away.

The plan lists the steps between the two versions. A step with no mention in your own code appears under "No mention found". The plan also lists breaking changelog entries that have no steps, and warns when a source could not be served.

## What you need

- The `@venizia/*` packages installed in the app, at exact versions.
- atlas serving the repositories that publish them: a project lists them in `knowledge.atlas.sources` of its config. `vulcan atlas tools` must list `migrate`.
- For `apply`, the `devz` command of `@venizia/dev-configs` in the app or a parent folder up to the root of its git work tree. This is the default runner; the project that serves the package can set another with `knowledge.codemodCommand`. The runner is needed only when a step links a codemod.
- For `apply`, the app under git, so the rewrite is a diff of its own. Git can undo only tracked changes, so that diff is not a complete backup. `--force` skips this check, and also the refusals of an incomplete plan (see [Run the codemods](#run-the-codemods)). When no step links a codemod, git is not checked.

## Plan an upgrade

```bash
bun node_modules/.bin/vulcan migrate plan --package @venizia/ignis --to latest
```

Run every `bun node_modules/.bin/vulcan` command from the project root: the bin is linked there only, and from an app folder of a workspace bun does not find it.

The app the plan reads is the folder you run in; in a workspace pass `--app <app folder>` (a path from the root) to plan and apply for one app.

If `vulcan migrate` starts in a folder with no VULCAN config, it uses the nearest enclosing project, up to the git root, and treats the start folder as the app unless you pass `--app`.

`--from` defaults to the version the app has installed. `--to` takes a version, `latest` (the newest stable release) or `next` (the newest release of any kind). `latest` and `next` come from atlas's release table, not from the registry, so they are as new as your atlas.

With `--to latest` or `next`, when npm answers with a version your atlas source does not know, that package's plan starts with a warning to move the source ref.

````text
## @venizia/ignis: 1.0.0 to 1.1.0

Run the codemods: `vulcan migrate apply --package @venizia/ignis --from 1.0.0 --to 1.1.0 --app /work/app` (it runs `devz codemod <name> . --write`)

An upgrade: 1 changelog entry in the window; 2 structured steps, 1 with mentions in your code (places that name a changed symbol; check each). The target version comes from the atlas release table, not the registry.

### thing-factory

From `changelog:2026-02-01-thing-factory` (2026-02-01). Symbols: `Thing.make`.

Mentions in your code (places that name a changed symbol; check each):
- src/legacy.ts:3 (Thing.make)
- src/orders.ts:3 (Thing.make)

Before:

```ts
Thing.make({ name })
```

After:

```ts
ThingFactory.build({ name })
```

Codemod: `thing-factory`

### No mention found

### token-prefix

From `changelog:2026-02-01-thing-factory` (2026-02-01). Symbols: `TokenService`.

No mention found.

1. Pass tokenPrefix to TokenService; the default prefix changes

Data: Tokens issued before the change keep the old prefix and stop verifying.
````

The output above is shortened. Each step names the changelog entry it comes from, the symbols it is about, and the steps or the before and after code.

A step with a `Data:` line warns about stored data, tokens or formats that do not cross the version boundary: your code does not show those, so read them even when the step says "No mention found".

A step that is about a whole module (its symbol is a package specifier such as `@venizia/ignis-inversion`) does not list every importer: it prints how many places import it and says that the import itself is not what breaks. Add `--verbose` to list the places.

Code that only passes a module on with `export * from '<package>'` is listed apart as "Re-exported by your code" and counts as "only re-exported", not as a mention: your consumers may be hit, your own code needs no change.

Leave out `--package` to plan every installed package the atlas sources know. Then `--to` must be `latest` or `next`. A package whose installed version atlas cannot place (a local build, a version that was never released) is listed as skipped with the reason, and the others are still planned.

## Roll back

Give the version you run as `--from` and an older one as `--to`:

```bash
bun node_modules/.bin/vulcan migrate plan --package @venizia/ignis --from 1.1.0 --to 1.0.0
```

A rollback is not always possible. A `Data:` line, where an entry has one, warns about stored data.

`--to latest` from a prerelease newer than the newest stable release is a downgrade. The plan says so in a `Note:` line; use `--to next` to stay on the newest release.

## Prereleases and version folders

A project that keeps its changelog as one folder per version (`changelogs/<version>/`) lets the plan compare what your app is on with what it is going to, and list only the difference.

For one package, the state at a version is the items of every earlier line, plus the items of the version's own line: as the folder stands today for a stable, as the package's tag held it for a prerelease.

The plan moves from one state to the other:

| Item | Step |
|---|---|
| In your version only (added after the target, or taken out after yours) | Undo it, with its `downgrade` steps |
| In the target only | Apply it, with its `upgrade` steps |
| In both, and its block, section or packages changed | Undo it as it was, then apply it as it is; both steps say the item changed |
| In both, only its prose changed | Nothing |

So a plan from a version before an item was added to a version after it was taken out shows nothing for it, and a plan can hold both kinds of step.

It orders the items to undo first, newest first, then the items to apply, oldest first; the report keeps that order within the steps with mentions and within "No mention found". In a plan with both kinds, each step names its direction.

There are two limits. The first: the folder at a prerelease tag is read from the project's git history, and never from the network while you plan: a source atlas fetches has those files fetched when it is pulled (`vulcan atlas pull`).

When a tag still cannot be read, the plan falls back to the nearest earlier tag of the line it can read, or counts only the earlier lines when it can read none; it says so in its `Note:` and `Warning:` lines and is marked degraded, and `apply` runs nothing from it unless you pass `--force`.

The second limit concerns a line (all releases of one `X.Y.Z`) whose folder was made after its stable release. A prerelease of it has no folder at its tag, so the plan reads dated entries for that part of the line.

Dated entries inside the line that carry a migration block become steps; the breaking ones without a block are listed as unstructured. The plan tells you to read `changelog:<X.Y.Z>`, the line's stable, with the atlas `get` tool.

## Run the codemods

```bash
bun node_modules/.bin/vulcan migrate apply --package @venizia/ignis --to 1.1.0
```

`apply` builds the same plan, then runs each linked codemod once per direction, per package, in plan order, as `<runner> <name> . --write` in the app. The same codemod name in an undo step and an apply step runs twice.

The runner is the setting `knowledge.codemodCommand` of the project that serves the package (default `devz codemod`; a project can set `['ardor', 'codemod']`), so a plan over two projects runs each codemod with its own project's command.

The runner is a binary in the `node_modules/.bin` of the app or a parent folder that resolves, every link followed, to a file inside an installed package of the project that serves the package (`devz` lives in `@venizia/dev-configs`, for example).

A binary of any other package, or a link that leaves the package, is refused; and when the app does not have the runner, nothing runs and the steps stay manual.

Each step runs in its own direction: `--reverse` is added to the codemod of a step that undoes an item, never because the plan as a whole is an upgrade or a downgrade.

`apply` then prints what is still manual: a step with no codemod and a step whose codemod does not reverse.

A step a codemod ran is not dropped: its text is printed again under "After the codemod, check each place it listed", with its `Data:` line, because a codemod that exits `0` may only list places or rewrite some and leave the rest to you.

| Situation | What `apply` does |
|---|---|
| A source is not served, the plan warns that atlas is behind npm, or the plan is degraded | Refuses and exits `1`, codemod or not; `--force` overrides |
| The git work tree has uncommitted or untracked changes, or the app is not under git | Refuses and exits `1`. Commit or stash first, so the rewrite is a diff of its own, or pass `--force` |
| A codemod ran | See the list below the table |
| The runner (`devz` by default) is not installed | Exits `1` and prints every step as manual. It looks in the app and its parents up to the root of the git work tree |
| A codemod exits `2` and says `not reversible` | Not a failure: the step is printed as manual, with the steps that undo it |
| A codemod fails | Stops, prints its output, exits `1`; the codemods after it are listed as not run |
| No step links a codemod | Writes nothing, needs neither `devz` nor a clean tree |

When a codemod ran:

- On a tree that was clean at the start, `apply` stages what it wrote (`git add -A`) before the next codemod, which refuses unsaved files.
- It leaves the result staged: review it with `git diff --staged`.
- A forced run over a tree with changes of its own stages nothing.

`apply` rewrites nothing itself. Review the diff, run your tests, then work through the manual steps.

## When the plan holds nothing

In a project with dated changelog entries, `N changelog entries in the window; 0 structured steps` means the window has entries but none carries a `migration` block: read the breaking ones it lists.

In a version-folder project the entry count also covers every item of the touched lines, moved or not, so a plan can hold 0 steps while the entries carry blocks: for example when only prose changed.

`No changelog entry falls between A and B` means the release table holds no entry between the two versions; it proves nothing about the move.

A `Warning:` above the first package heading means a source in `knowledge.atlas.sources` could not be served, so the plan covers only the rest: fix the source (`vulcan atlas pull` shows why) and plan again.

## What the scan finds

The plan finds places by reading the app's source files (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`; not `node_modules`, `dist`, `build`, `coverage` or folders that start with a dot). It follows static imports of the package: named, aliased, namespace and default imports, re-exports, `export *` and a string `import()` of a module path.

It does not read `require()` calls or destructured namespaces, and it matches by name without types, so a local variable that shadows an import is counted.

A mention is a place that names a changed symbol, not a place that breaks: 200 mentions of a type may hold a few real breakages, so check each against the step. "No mention found" means the scan saw none, not that the change is safe.

A file the scan cannot read is listed under `Not read`.

## Breaking changes with no steps

Entries written before a project adopted `migration` blocks have no structured steps. The plan lists the breaking ones of the window under "Breaking changes without structured steps", with the id of each entry. Read each with the atlas `get` tool, or open its changelog page.

## For an agent

An agent asks the atlas `migrate` tool, which answers the same plan as JSON and never edits the app. The plan names the `vulcan migrate apply` command; a person runs it. See [the tool reference](/references/atlas/tools#migrate).

## For a framework maintainer

A dated changelog entry carries its blocks in a `migration:` frontmatter key, which both directions read. A version folder keeps them in `migration.yaml`, keyed by item id. There each `Breaking` and `Deprecated` item owes a block, whatever its date.

[The changelog check](/references/atlas/api-reference#changelogs) fails a breaking dated entry with no block when it is dated on or after `knowledge.migrationFrom`. With no `migrationFrom`, or when it is a version, no dated entry owes a block.

The frontmatter of a dated entry:

```yaml
migration:
  - id: thing-factory
    symbols: [Thing.make]
    upgrade: { before: "Thing.make({ name })", after: "ThingFactory.build({ name })" }
    downgrade: { steps: ["Call Thing.make({ name }) again"] }
    codemod: thing-factory
```

`codemod` names a codemod the source project's runner (`devz codemod` unless the project sets `knowledge.codemodCommand`) can run. A codemod that has a mapping table can run in both directions with `--reverse`.

## See also

- [`vulcan migrate`](/references/commands/migrate) for the flags and exit codes.
- [The atlas tools](/references/atlas/tools#migrate) for the JSON plan.
- [Atlas](/guides/core-concepts/atlas) for how to add the sources a plan reads.
