---
title: Atlas API commands
description: Reference for atlas surface, api, symbols, releases, and changelogs CLI commands.
---

# Atlas API commands

Inspect or generate public API snapshots, API wiki pages, symbol tables, release tables, and changelog checks.

## Surface

`vulcan atlas surface gen|check` manages `.agents/knowledge/reference/public-surface.md` using built `.d.ts` files located via package `exports`.

| Command | Exit code | Behavior |
|---|---|---|
| `surface gen` | `0` | Writes the snapshot and prints `wrote <path>` |
| `surface check` | `0` | Prints `fresh <path>` when current |
| `surface check` | `1` | Fails when missing (`not set up`) or out of date (`stale`) |
| `surface` (no subcommand) | `2` | Prints usage |

If no live package exists, `gen` and `check` (when a snapshot exists) fail with `add packages to .configs/vulcan.config.*`. If no snapshot exists yet, `check` reports `not set up` before reading packages.

## API pages

`vulcan atlas api` writes or checks one markdown page per package `exports` entry under `knowledge.wiki/references/api/` (flat filenames: `@scope/name/subpath` becomes `scope-name-subpath.md`) plus an `index.md`.

| Command or flag | Type | Default | Meaning |
|---|---|---|---|
| `gen` | Subcommand | None | Writes pages and deletes stale generated pages |
| `check` | Subcommand | None | Exits `1` when any page is missing, changed, or leftover |
| `undocumented` | Subcommand | None | Lists exports lacking TSDoc without writing files |
| `--package <value>` | String | All live packages | Repeatable filter by `dir`, npm name, or root-relative path |

Invalid subcommand exits `2`. Unset `knowledge.wiki` exits `1` (`vulcan atlas api: this project declares no wiki (knowledge.wiki in the config)`). No exports found exits `1` (`vulcan atlas api: no exports found - build the packages first`).

- Each export appears once on the most specific entry declaring its source file; re-export entries list the declaring entry at the bottom.
- `@internal` exports are omitted from pages and counts; third-party re-exports show their signature only.
- Markup (angle brackets, double braces) in comments is escaped outside code spans.
- Missing TSDoc in built `.d.ts` files counts as undocumented.
- Generated pages are read-only; `gen` deletes only files carrying the generated note.

### Namespaces

Exports written as `export * as X from` or `import * as X; export { X }` expand members sorted by name (all overloads shown, `// exported as` for aliases). Nested namespaces expand to `8` levels deep (cycles and already-listed modules are named only); third-party members are named only. Declarations cap at `40,000` characters (the `symbol` tool caps at `10,000`). Expansion requires built `.d.ts` files.

### Long entries

Entry pages over `45,000` characters split declarations into `<entry>--part-<n>.md`. The entry page keeps headings linking to each part file (no code blocks). Always link to the entry page because part numbers can shift. `gen` deletes unused part files.

### Find exports without TSDoc

`vulcan atlas api undocumented` requires `knowledge.wiki` to be set even though it writes nothing. Exits `0` when all exports have TSDoc, `1` when any lack TSDoc, and `2` for an empty or unmatched `--package`.

- Excludes `@internal`, third-party re-exports, and namespace re-exports; ignores retired packages and `*` subpaths.
- Unlike `gen` and `check`, reads `.ts` source files too (keeping only TSDoc and signatures, without bodies or defaults).
- Resolves targets under `types`, `import`, `default`, or `bun`.

## Symbols and releases

`vulcan atlas symbols` and `vulcan atlas releases` print JSON tables read by MCP tools (`symbol`, `version`, `changes`) directly from built `.d.ts` files and git history.

- Positional subcommands exit `2`; flags starting with `-` are ignored.
- `symbols` returns `{ generatedFrom, packages, symbols, packageMap }` and fails if no live package exists.
- `releases` returns `{ livePackages, releases, changelogs, versionFolders, packageMap }`; without git or commits it exits `0` with `"releases": {}`, and omits `versionFolders` when the root does not exist. Invalid `migration:` frontmatter omits `changelogs[].migration`.

## Changelogs

`vulcan atlas changelogs` validates migration blocks and version folders, or prints release notes. Invalid arguments exit `2`.

| Command or flag | Type | Default | Meaning |
|---|---|---|---|
| `check` | Subcommand | None | Validates `migration:` blocks and version folders (alias: `vulcan check changelog`) |
| `--history --base <ref>` | Flag + String | Off | Adds git history checks against `<ref>` (both flags required together) |
| `notes` | Subcommand | None | Prints `<knowledge.changelogs>/<X.Y.Z>/log.md` release notes |
| `--version <X.Y.Z>` | String | required for `notes` | Version folder name under `knowledge.changelogs` |
| `--migration` | Flag | Off | Prints only `migration.yaml` path if non-empty or unparseable |

### Checking migration blocks

`check` exits `0` on pass and `1` on violations, printing `<file>: <message>` to stderr.

- **Shape:** each item requires unique kebab-case `id`, non-empty `symbols` (export, `Name.member`, or module specifier), `upgrade`, and `downgrade` (`before`/`after` or `steps`; only `upgrade` may combine both). Optional: `data`, `codemod`.
- **Who owes a block:** entries with `Breaking Change` or `Breaking` badges (short `Breaking` is flagged) dated on or after `knowledge.migrationFrom`. When `migrationFrom` is a version (`X.Y.Z`), dated files are skipped (except `datedUntil`). Unset `migrationFrom` owes nothing but still validates present blocks.
- **Dates:** entries after `knowledge.datedUntil` fail.
- **`--history --base <ref>`:** verifies released version folders did not change.
- **`codemod` runner trust:** kebab-case name matching `<runner> --list` (default `devz codemod`). For `node_modules/.bin`, atlas trusts only bins whose real path resolves inside a declared workspace package, `@venizia/vulcan`, or (default `devz` only) `@venizia/dev-configs`. Fallback workspace `bin` entries must resolve inside their package folder. Missing, untrusted, or failing runners fail whenever `knowledge.codemodCommand` is set or any item names a codemod.

### Printing release notes

`notes --version <X.Y.Z>` strips frontmatter and appends `## Packages` linking live packages on npm (empty body prints `No change for users of the packages in this release.`). With `--migration`, empty or missing `migration.yaml` prints nothing and exits `0`.

Exit codes for `notes`: `0` success, `1` unset `knowledge.changelogs` or missing `log.md`, `2` invalid flags or version name.

## See also

- [atlas](/references/atlas/)
- [atlas server](/references/atlas/server)
- [atlas tools](/references/atlas/tools)
