---
title: vulcan migrate
description: Plan changes to move a @venizia/* package between releases and run the codemods the plan links.
---

# vulcan migrate

`vulcan migrate` moves an app between two releases of a package (upgrade or downgrade, any number of releases apart). `plan` is read-only and lists required changes; `apply` runs the codemods the plan links. For `vulcan migrate notes`, see [vulcan check changelog](/references/commands/changelog).

Both subcommands delegate to atlas's pinned [`migrate` tool](/references/atlas/tools#migrate). For a full walkthrough, see [Migrate between releases](/guides/core-concepts/migrate-between-releases).

## Synopsis

```text
vulcan migrate plan  [--package <name>] [--from <version>] --to <version|latest|next>
                     [--app <dir>] [--format md|json] [--verbose]
vulcan migrate apply [--package <name>] [--from <version>] --to <version|latest|next>
                     [--app <dir>] [--force]
```

| Flag | Subcommand | Default | Behavior |
| --- | --- | --- | --- |
| `--to <version\|latest\|next>` | both | required | Target version. `latest` is the newest stable release in the atlas release table; `next` is the newest release of any kind. Neither queries npm. |
| `--package <name>` | both | all served installed packages | Package to move. Without it, `--to` must be `latest` or `next` and `--from` is disallowed. |
| `--from <version>` | both | installed version | Starting version. |
| `--app <dir>` | both | current directory | App directory to scan (relative to cwd). |
| `--format md\|json` | `plan` | `md` | Output as Markdown or raw atlas tool JSON. |
| `--verbose` | `plan` | off | List every file importing a changed module instead of a count. |
| `--force` | `apply` | off | Bypass refusals for dirty/non-git trees, incomplete plans, stale registry, or inexact folder state. |

- Pass values as `--flag value`. `vulcan migrate` refuses `--flag=value` as an unknown argument (even though `vulcan atlas migrate` accepts it).
- Flags from the other subcommand (`--force` on `plan`, `--verbose`/`--format` on `apply`) are usage errors (exit `2`).
- Atlas source flags (`--root`, `--source`, `--cache-dir`, `--no-prebuilt`) are accepted and forwarded to atlas; the plan itself does not read them.
- In a subfolder without a VULCAN config, the command runs in the nearest enclosing folder with a config (never above the git work tree root) and scans your starting folder.

## Flat config migration

`migrate` is the only command that still loads the legacy flat config shape (before the seven config groups). Every other command refuses it. Run `vulcan migrate apply` to run the `config-groups` codemod (same as `vulcan config codemod config-groups . --write`). Agent guards deny `migrate apply` because it edits config.

## Plan output

`plan` prints one section per package: version move, steps (steps with code mentions first, followed by `No mention found`), `file:line` mentions (or import counts without `--verbose`), `Before`/`After` snippets, codemod names, data warnings, and breaking entries without structured steps.

- `Note:` lines warn on cases such as `latest` being older than an installed prerelease (making the plan a downgrade; use `next` instead).
- A source that cannot be served prints a top-level `Warning:`, and `apply` refuses unless `--force` is passed.

## What `apply` does

`apply` builds the plan and runs each linked codemod once per direction in plan order as `<runner> <name> . --write` inside the app (adding `--reverse` for downgrade steps).

- **Downgrade order:** Run `apply --to <old>` **before** downgrading packages. The installed codemod runner executes, and older `vulcan config codemod` versions reject `--reverse`.
- **Runner resolution:** Uses `knowledge.codemodCommand` of the serving source (default `devz codemod`). It must belong to a package of that source and live in `node_modules/.bin` of the app or a parent up to the git work tree root (app folder only outside git).
- **Name guard:** Codemod names that are not lowercase words joined by `-` are refused.

| Situation | Behavior |
| --- | --- |
| Dirty tree or not inside git | Refuses (exit `1`) unless `--force`. |
| Incomplete plan, behind npm, or inexact folder state | Refuses (exit `1`) unless `--force`. |
| Codemod ran on a clean tree | Runs `git add -A` before the next codemod; changes remain staged. If `git add -A` fails, stops (exit `1`) and skips remaining codemods. Skipped when `--force` runs on a dirty tree. |
| Runner missing or not from the source package | Prints steps as manual and exits `1`. |
| Codemod exits `2` with `not reversible` | Not a failure; prints step as manual. |
| Codemod fails | Stops, prints output, exits `1`; later codemods are listed as not run. |
| No step links a codemod | Writes nothing, skips runner/clean-tree checks, exits `0` (refused plans still exit `1` first). |

Steps without a codemod, non-reversible steps, and unstructured breaking entries stay manual.

## Exit codes

| Code | When |
| --- | --- |
| `0` | `plan` succeeded, or `apply` ran (or had no codemods to run) |
| `1` | Plan failed (`vulcan-atlas:` message), `apply` refused, codemod/`git add -A` failed, missing runner, atlas failed, or invalid config |
| `2` | Missing/unknown subcommand, missing `--to`, unknown flag/argument, flag without value, invalid `--format`, flag from wrong subcommand, or atlas has nothing to serve |

An unknown argument prints `vulcan migrate: unknown argument '<arg>' - run 'bun node_modules/.bin/vulcan help'`. Missing or unknown subcommands print `migrate` help.

## Common errors

- `<name> is not served by any atlas source`: check `knowledge.atlas.sources` and run `vulcan atlas pull`.
- `unknown version '<v>' for <package>`: pick from the listed versions, `latest`, or `next`.
- `<name> is not installed in <app> ... pass from`: pass `--from <version>`.
- `a version names one package`: pass `--package` with `--from` or an explicit `--to` version.
- `<package>@<to> is published to npm but the atlas does not know it`: bump the source ref and run `vulcan atlas pull`.
- `<package> has no stable release in the release table`: use `next` or an explicit version.

## See also

- [Migrate between releases](/guides/core-concepts/migrate-between-releases)
- [atlas tools](/references/atlas/tools#migrate)
- [`knowledge.atlas.sources`](/references/configuration/knowledge#knowledge-atlas-sources)
