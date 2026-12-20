---
title: "Upgrade VULCAN, IGNIS and ARDOR, and run migrations"
description: "How to upgrade VULCAN, upgrade IGNIS or ARDOR packages, and run the migration steps."
---

# Upgrade VULCAN, IGNIS and ARDOR, and run migrations

Goal: newer releases, with your own code changed to match.

You need a clean git tree, and atlas sources for ignis and ardor in `knowledge.atlas.sources`. A preset project has them.

> [!NOTE]
> The output shown comes from the source code and the reference pages, not from a fresh run.

## Commands

### 1. Upgrade VULCAN

```bash
bun node_modules/.bin/vulcan project upgrade --nightly
```

`--nightly` takes the newest of `latest` and `next`, so it can be a prerelease such as `0.5.0-N`. Without it, you get the stable `latest`. The command installs the release and runs `sync`, so you see `sync`'s status lines. Commit what changed: `apply` in step 3 refuses a tree with uncommitted files.

### 2. Plan the package migration

```bash
bun node_modules/.bin/vulcan migrate plan --package @venizia/ignis --to next
```

For one app of a monorepo, add `--app apps/web`. `--to` accepts `latest` (newest stable), `next` (newest of any kind), or a version. The plan lists steps with file and line mentions, plus steps marked "No mention found". Read the "Data:" lines.

The plan starts with a heading per package, such as `## @venizia/ignis: 1.0.0 to 1.1.0`.

### 3. Apply the migration

```bash
bun node_modules/.bin/vulcan migrate apply --package @venizia/ignis --from <old> --to <new>
```

Use the version you run as `<old>` and the one you planned as `<new>`. This runs the linked codemods and leaves their changes staged. Review them with `git diff --staged`, then do the manual steps it prints.

### 4. Update the version and check the project

Raise the version in `package.json` (a preset project keeps it in the `catalog` of the root one), then run:

```bash
bun install
```

Then run your tests, and run:

```bash
bun node_modules/.bin/vulcan project doctor
```

## Coming from before 0.5.0

0.5.0 and newer refuse the old flat config shape until you move it into the new groups. When the `sync` of step 1 stops on it, run the codemod; without `--write` it only lists what it would write ([the config command](/references/commands/config)):

```bash
bun node_modules/.bin/vulcan config codemod config-groups . --write
```

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `nothing was installed` on a plain upgrade from a prerelease | Use `--nightly`. |
| `vulcan migrate apply: <app> has uncommitted changes; commit or stash them ... or pass --force` | Commit your changes first. |
| `<name> is not served by any atlas source: ...` | Check `knowledge.atlas.sources`, then run `bun node_modules/.bin/vulcan atlas pull`. |
| `<name> is not installed in <app> (no resolvable version in its package.json); pass from` | Pass `--from`. |

## See also

- [Migrate between releases](/guides/core-concepts/migrate-between-releases)
- [Migrate commands reference](/references/commands/migrate)
