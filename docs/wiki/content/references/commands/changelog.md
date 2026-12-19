---
title: vulcan check changelog
description: Check a project's changelog against its format, and print the release notes of a version.
---

# vulcan check changelog

Use this page when you want to check that a project's changelog follows the format before you merge or release, or when you need the release notes of one version to publish.

`vulcan check changelog` reads the changelog of the project: its dated entries, its version folders and the `migration` blocks those folders carry. A `migration` block describes how an app upgrades and downgrades across a breaking change. `notes` prints what a GitHub Release of one version shows.

Both run atlas's `changelogs` command at the pinned version ([`vulcan atlas changelogs`](/references/atlas/)) over the folder `knowledge.changelogs` names. Run them from the project root.

```bash
bun node_modules/.bin/vulcan check changelog
```

## Synopsis

```text
vulcan check changelog [--history --base <ref>]
vulcan migrate notes --version <X.Y.Z> [--migration]
```

- `check`: Reads the working tree and prints each problem as `<file>: <message>` on stderr.
- `check --history --base <ref>`: Does the same, then also reads git: it compares the changelog with the commit `<ref>`. Both flags go together, and `<ref>` is any commit.
- `notes --version <X.Y.Z>`: Prints the notes of `changelogs/<X.Y.Z>/log.md`. The version must be written `X.Y.Z`.
- `notes --version <X.Y.Z> --migration`: Prints the absolute path of that folder's `migration.yaml` when it holds a block, and nothing when it is absent, empty or `{}`. A `migration.yaml` that does not parse as YAML also gets its path printed.

Any other form prints `usage: vulcan check changelog [--history --base <ref>] | vulcan migrate notes --version <X.Y.Z> [--migration]` on stderr and exits `2`. That includes no subcommand, an unknown one, and `--history` without `--base`. A version that is not `X.Y.Z` also exits `2`, but it prints the usage of `vulcan atlas changelogs` instead.

## Examples

```bash
bun node_modules/.bin/vulcan check changelog --history --base origin/develop
bun node_modules/.bin/vulcan migrate notes --version 0.4.10
bun node_modules/.bin/vulcan migrate notes --version 0.4.10 --migration
```

You pass no `--app`: the project has a single changelog, and the command reads it no matter how many apps you have. In CI, the `--history --base` form is an option, with `<ref>` set to the branch your change will merge into. VULCAN's own repository runs one of the two forms in each place:

- the release workflow runs the `--history --base` form before a stable release;
- the pull request checks run the plain check.

Without `--history`, the check never looks at git history. When the config lists no packages, loading the config runs `git ls-files` to find them.

## What `check` reads

The files are in `knowledge.changelogs`. With no such folder the check has nothing to read and exits `0`. It still exits `1` when `knowledge.codemodCommand` is set and its codemod names cannot be listed.

### Dated entries

A dated entry is a file named `YYYY-MM-DD-<slug>.md`. What the check reads depends on [`knowledge.migrationFrom`](/references/configuration/knowledge#knowledge):

- A date: entries dated on or after it are read, and older ones are never read. For the entries that get read:
  - the frontmatter has to be valid;
  - a badge spelled `Breaking` is not accepted — the accepted spelling is `Breaking Change`;
  - an entry that carries a `Breaking Change` badge also needs a `migration:` block.
- A version: dated files count as history. The check leaves their contents alone.
- Not set: every entry is read, and each one needs valid frontmatter. No entry owes a `migration:` block, but a block that is there is still checked.

In all three cases, `knowledge.datedUntil` is the last date a dated file may carry.

### Migration blocks

Every rule below concerns two places: the `migration:` block of a dated entry that the check reads, and the blocks in a version folder's `migration.yaml`. The two places name a block differently. In `migration.yaml`, the key of a block is the item id. In a dated entry, an id must be unique across the changelog folder.

- Every item of a block has `symbols`, an `upgrade` and a `downgrade`; in the `migration:` list of a dated entry, each item also carries its own `id` field.
- `upgrade` is `steps`, or `before` and `after`, or all three. `downgrade` is `before` and `after`, or `steps`.
- An unknown key in a block is refused.
- A `codemod` an item names must be one the codemod runner offers. The check asks it (`devz codemod --list` by default).
- The runner is the bin in `node_modules/.bin`.
  - With none there, it is the `bin` a package of `project.packages` declares in its own `package.json` (a workspace package is not linked into the root `.bin`).
  - That file must lie inside the package folder.
  - It runs with the runtime that runs the check, so build the package first if the bin is a built file.
- A bin in `node_modules/.bin` that does not belong to a package of the project or to `@venizia/vulcan` is refused.
- When the names cannot be asked, the check prints `changelog check: ... is not available (...)`.
  - It fails if the config sets `knowledge.codemodCommand`.
  - It fails if an item names a codemod.
  - Otherwise, the check says `codemod names were not checked` and goes on.

### Version folders

A version folder is `changelogs/<X.Y.Z>/log.md`, with `migration.yaml` beside it.

- `log.md` has valid frontmatter, and its `version:` is the name of the folder. `released:` is absent or a date `YYYY-MM-DD`.
- The sections are the six named below, in that order, each at most once: Breaking, Deprecated, Added, Changed, Fixed, Security. A section with another name is refused, and so is an item outside a section.
- An item reads ``- **Title** `item-id` (`@pkg`): prose``. Its id is lower-case words joined by `-`, and it is unique in the file. A package it names must be a package of the project.
- Every Breaking and Deprecated item has a block in `migration.yaml`, and the file holds no block without an item, or for an item of another section.
- At most one folder lacks `released:`: the line in progress. It is above every released one, and it is the stable the installable package heads to; when the package is at a stable version, it is the next folder above it.
- The line in progress also carries what the version page shows:
  - a `summary` of one line and at most 200 characters,
  - between 1 and 5 `highlights` of at most 110 characters each (at least 3 once the folder holds 3 items),
  - `steps` in the `upgrade` of every block of its `migration.yaml`,
  - an opening paragraph that does not name `migration.yaml`.
- A released folder owes none of it.

### With --history

With `--history --base <ref>`, the check also reads git. It compares the changelog with the commit where `HEAD` left `<ref>` (the merge base), not with the newest commit of `<ref>`. A `<ref>` that shares no commit with `HEAD` is reported as a problem.

- A folder whose `log.md` has `released:` at `<ref>` may not change, and may not be deleted. Its `summary` and `highlights` are the one exception: they are what the version box shows, not what the release is.
- When `knowledge.migrationFrom` is a version:
  - a stable release at or above it needs its folder;
  - a dated file added or edited since `<ref>` fails when its date is after `knowledge.datedUntil`;
  - with no `knowledge.datedUntil`, every dated file added or edited since `<ref>` fails.
- The files a fold keeps on or before `knowledge.datedUntil` are the old changelog.

## What `notes` prints

The body of `changelogs/<X.Y.Z>/log.md` without its frontmatter, then a `## Packages` list with a link to each live package of the project at that version. A `log.md` with no body prints `No change for users of the packages in this release.` instead of the body.

```text
$ bun node_modules/.bin/vulcan migrate notes --version 0.4.10 | tail -5
## Packages

- [@venizia/vulcan-okf@0.4.10](https://www.npmjs.com/package/@venizia/vulcan-okf/v/0.4.10)
- [@venizia/vulcan-atlas@0.4.10](https://www.npmjs.com/package/@venizia/vulcan-atlas/v/0.4.10)
- [@venizia/vulcan@0.4.10](https://www.npmjs.com/package/@venizia/vulcan/v/0.4.10)
```

When a version folder's `migration.yaml` holds a block, VULCAN's release script attaches that file to the GitHub Release. It goes there under the name `migration-<X.Y.Z>.yaml`. A folder with no block gets no attachment.

## Exit codes

- `0`: `check` found no problem; `notes` printed the notes, or `--migration` printed a path or nothing.
- `1`:
  - `check` found a problem;
  - `notes` has no `changelogs/<X.Y.Z>/log.md` to read;
  - the tool cannot run (the pinned atlas is not resolvable);
  - the configuration is invalid.
- `2`: The arguments do not match the synopsis.

## Common errors

Each `check` problem is `<file>: <message>`; `file` is the name in the changelog folder.

| Message | What it means and what to do |
|---|---|
| `a dated entry after <date>: write the item in changelogs/<X.Y.Z>/log.md of its version` | A dated file is newer than `knowledge.datedUntil`. Put the item in the folder of its version. |
| `a dated entry added or edited since <ref>: write the item ...` | The same, found by `--history`. |
| `invalid frontmatter: ...` | The YAML at the top of the file does not parse. |
| ``the badge `Breaking` is not the canonical spelling: use "Breaking Change"`` | Spell the badge out. |
| ``a Breaking Change entry needs a `migration:` block ...`` | Add the block: how an app upgrades and downgrades across the change. |
| `migration id '<id>' is used in both <a> and <b>; an id is unique across the changelog folder` | Rename one id. |
| `migration '<id>' names codemod '<name>', which ... does not offer` | The name is not in the list of the runner. Correct it, or install the package that has the codemod. |
| `'<id>' is a Breaking item (log.md line <n>) and needs a block ...` | Add its block to `migration.yaml`. |
| `'<id>' has a block but no item in log.md` | Delete the block, or write the item. |
| `'<id>' is not a Breaking or Deprecated item: it carries no block` | Delete the block: only those two sections owe one. |
| `'<id>' needs upgrade.steps: the ordered steps an app takes to upgrade` | The line in progress owes steps in every block. |
| ``line <n>: an item reads "- **Title** `item-id`: prose"`` | An item is not in the shape. |
| `section '<name>' is out of order: Breaking, Deprecated, Added, Changed, Fixed, Security` | Reorder the sections. |
| `<name> is in progress but <name> is released and not older: a line in progress is above every released one` | The open folder is not above a released one. |
| ``more than one version folder has no `released:` date: only the line in progress may lack it`` | Two folders lack `released:`. Only the line in progress may lack it. |
| `the line in progress is <X.Y.Z> but <package> is at <version>, heading to <X.Y.Z>` | The open folder is not the stable the package heads to, and not above a package that is at a stable version. |
| `<package> is at the prerelease <version>: its line <X.Y.Z> needs a version folder` | Open the folder of the line. |
| `<name> was released at <ref> and is frozen: its folder may not change (fix it in the line in progress)` | `--history` found a change to a released folder. Move the change to the line in progress. |
| `<X.Y.Z> is a stable release at or above the cutover <version> and has no version folder` | Write the folder before the stable. |
| `the base is not a commit of this repository (fetch it)` | `--base` names a ref git does not have: fetch it first. |
| `changelogs notes: no changelogs/<X.Y.Z>/log.md in this project` | There is no folder of that version. |

## See also

- [Migrate between releases](/guides/core-concepts/migrate-between-releases): how the version folders and their blocks reach an app, and the rule for prereleases.
- [`vulcan migrate`](/references/commands/migrate): reads the same blocks to plan an upgrade.
- [atlas tools](/references/atlas/tools): `changelog:<version>#<item-id>` ids and the `changes` tool.
- [Configuration](/references/configuration/knowledge#knowledge): `knowledge.changelogs`, `knowledge.migrationFrom` and `knowledge.datedUntil`.
