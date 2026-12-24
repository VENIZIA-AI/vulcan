---
title: "Upgrade VULCAN, IGNIS and ARDOR, and run migrations"
description: How to upgrade VULCAN, upgrade IGNIS or ARDOR packages, and run the migration steps.
---

# Upgrade VULCAN, IGNIS and ARDOR, and run migrations

Requires a clean git tree and atlas sources for `ignis` and `ardor` in `knowledge.atlas.sources` (preset projects include them).

## Commands

```bash
# 1. Upgrade VULCAN (--nightly picks the newest of latest and next; omit for latest)
bun node_modules/.bin/vulcan project upgrade --nightly
# Commit the changes sync writes before step 3

# 2. Plan the package migration (--to takes latest, next, or a version; add --app <dir> in monorepos)
bun node_modules/.bin/vulcan migrate plan --package @venizia/ignis --to next

# 3. Apply linked codemods (changes are left staged; inspect with git diff --staged and run manual steps)
bun node_modules/.bin/vulcan migrate apply --package @venizia/ignis --from <old> --to <new>
```

Read the `Data:` lines and `No mention found` items in the plan output. After applying, raise the version in `package.json` (or the root `catalog` in preset projects), run `bun install`, run your tests, and run `bun node_modules/.bin/vulcan project doctor`.

## Coming from before 0.5.0

0.5.0 and newer refuse the old flat config shape until migrated. When `sync` stops on it, run (omit `--write` first to preview):

```bash
bun node_modules/.bin/vulcan config codemod config-groups . --write
```

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `nothing was installed` on plain upgrade from a prerelease | Pass `--nightly` (or `--stable` to force `latest`) |
| `<app> has uncommitted changes; commit or stash them ... or pass --force` | Commit changes first |
| `<name> is not served by any atlas source` | Check `knowledge.atlas.sources`, then run `vulcan atlas pull` |
| `<name> is not installed in <app> (no resolvable version in its package.json); pass from` | Pass `--from` |

## See also

- [Migrate between releases](/guides/core-concepts/migrate-between-releases)
- [Migrate commands reference](/references/commands/migrate)
