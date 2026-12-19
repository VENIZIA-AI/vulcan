---
title: Atlas API commands
description: Reference for atlas surface, api, symbols, releases, and changelogs CLI commands.
---

# Atlas API commands

These atlas commands inspect or generate your project's public API snapshots, API wiki pages, symbol tables, release tables, and changelog checks.
Use them when you build packages, verify TSDoc coverage, generate wiki reference pages, or prepare a release.

## Surface

`vulcan atlas surface` writes or checks the committed public API snapshot at `.agents/knowledge/reference/public-surface.md`.
Run it with no subcommand to print usage and exit with code `2`:

```text
$ bun node_modules/.bin/vulcan atlas surface
usage: vulcan atlas surface gen|check
```

| Command | Exit code | Behavior |
|---|---|---|
| `vulcan atlas surface gen` | `0` | Writes `.agents/knowledge/reference/public-surface.md` and prints `wrote <path>` |
| `vulcan atlas surface check` | `0` | Prints `fresh .agents/knowledge/reference/public-surface.md` when up to date |
| `vulcan atlas surface check` | `1` | Fails when the file is missing (`not set up`) or out of date (`stale`) |

```text
$ bun node_modules/.bin/vulcan atlas surface gen
wrote .agents/knowledge/reference/public-surface.md
$ bun node_modules/.bin/vulcan atlas surface check
fresh .agents/knowledge/reference/public-surface.md
```

When the snapshot file is missing, `vulcan atlas surface check` exits with code `1` and says no public surface is committed yet.
It instructs you to run `vulcan atlas surface gen` once and does not call the missing file stale.
When exported symbols were added, removed, or changed kind, it exits with code `1` as stale.

`vulcan atlas surface` reads the same built `.d.ts` declaration files as `vulcan atlas symbols`.
It locates them through each package's `exports` field, not a fixed `dist/` directory.
When no live package exists, `vulcan atlas surface gen` and `vulcan atlas surface check` on an existing file fail with `"add packages to .configs/vulcan.config.*"`.
If no snapshot file exists yet, `vulcan atlas surface check` reports `not set up` before it reads any package.

## API pages

`vulcan atlas api` generates or checks one markdown reference page for each package `exports` entry under `knowledge.wiki`.
Run it with no subcommand to print usage and exit with code `2`:

```text
$ bun node_modules/.bin/vulcan atlas api
usage: vulcan atlas api gen|check | undocumented [--package <dir, name or path>]...
```

`vulcan atlas api gen` writes `references/api/<entry>.md` under `knowledge.wiki` and an `index.md` counting exports and TSDoc coverage.
Each subpath maps to a flat filename (`@scope/name/subpath` becomes `scope-name-subpath.md`).

```text
$ bun node_modules/.bin/vulcan atlas api gen
wrote 4 files to references/api
$ bun node_modules/.bin/vulcan atlas api check
fresh references/api (4 files)
```

| Command or flag | Type | Default | Meaning |
|---|---|---|---|
| `gen` | Subcommand | None | Writes API reference pages and deletes stale generated pages |
| `check` | Subcommand | None | Exits `1` when any page is missing, changed, or leftover |
| `undocumented` | Subcommand | None | Lists exports without TSDoc without writing any page |
| `--package <value>` | String | All live packages | Limits `undocumented` to a package `dir`, npm name, or root-relative path |

### What a page holds

- Each export is listed once, on the most specific package entry that declares its source file.
- An entry that only re-exports a symbol lists the declaring entry at the bottom of its page.
- Each entry shows the export name, kind, TSDoc prose, declaration without that comment (members keep theirs), and source file without a line number.
- Undocumented exports are listed at the top of the page.
- Exports whose TSDoc contains `@internal` are omitted from the page and its counts.
- A re-export of a third-party declaration shows its signature only.
- A module re-exported as a namespace lists [its members](#namespaces).
- An entry page longer than `45,000` characters splits into [long entries](#long-entries).
- Comment text appears as written, with accidental markup (angle brackets, double braces) escaped outside code spans.
- A TSDoc comment missing from the built `.d.ts` file shows as undocumented, because `gen` and `check` read declaration files.

### Generated pages

- Treat generated pages as read-only output: link to them from guides and never edit them by hand.
- The next `vulcan atlas api gen` rewrites any page that no longer matches the built declarations.
- It deletes a generated page when its `exports` entry is removed.
- It only deletes files that carry the generated note.

`vulcan atlas api check` exits with code `1` and names affected files when a page is missing, changed, or no longer generated.
If `knowledge.wiki` is unset, `vulcan atlas api` exits with code `1` with `vulcan atlas api: this project declares no wiki (knowledge.wiki in the config)`.
If no exports are found, `gen`, `check`, and `undocumented` all exit with code `1` and print `vulcan atlas api: no exports found - build the packages first`.

### Namespaces

An export written as `export * as X from`, or `import * as X` followed by `export { X }` (including `export { X as Y }`), lists its members with their types and TSDoc:

```ts
export declare namespace HTTP {
    /** The verbs. */
    const Methods: {
        readonly GET: "get";
    };
    namespace Status {
        const OK: 200;
    }
}
```

- Members are sorted by name, and overloaded functions show every overload.
- A member exported under another name than its declaration includes a `// exported as` comment.
- Nested namespaces expand to `8` levels deep; already-listed modules (including cycles) are named instead.
- Members from third-party packages are named only.
- Declaration text is cut at `40,000` characters with a cut notice.
- Namespace expansion requires built `.d.ts` files; for a package publishing TypeScript source, the record keeps `namespace X` only.

The `symbol` MCP tool returns this text cut at `10,000` characters.
Look it up by the namespace name, not a member name.

### Long entries

A large entry page splits across multiple files to keep search chunks small:

- The entry page keeps its original path and a heading for every export, so links still land there.
- That page holds no code blocks, only headings linking to part files.
- Each declaration lives on `<entry>--part-<n>.md`, titled `@scope/name (n of m)`.
- Always link to the entry page from your docs, because part numbers can shift when the API changes.
- An export too large for a shared page gets its own part file.
- The next `vulcan atlas api gen` deletes part files an entry no longer needs.

### Find exports without TSDoc

Run `vulcan atlas api undocumented` to find public exports that lack TSDoc; it writes no files.
It checks that `knowledge.wiki` is set before scanning, even though it writes no page.

```text
$ bun node_modules/.bin/vulcan atlas api undocumented --package @demo/api
@demo/api: createWidget
1 exports have no TSDoc
```

When every export has TSDoc, it prints `every export has TSDoc` and exits with code `0`.
When any export lacks TSDoc, it prints each entry specifier with its missing names and exits with code `1`.

- Pass `--package <value>` (or `--package=<value>`) repeatedly to limit the check to specific packages by `dir`, npm name, or root-relative path.
- Retired packages match nothing.
- An empty `--package` flag or a value matching no package stops with exit code `2` before scanning.
- `vulcan atlas api: no exports found - build the packages first` prints when matched packages have no exports (same error as `gen` and `check`).
- `@internal` exports, third-party re-exports, and namespace module re-exports are excluded from the count.
- Unlike `gen` and `check`, `undocumented` also reads packages whose `exports` point directly at `.ts` source files.
- For `.ts` source files, it keeps only the TSDoc comment and a signature of names and types (no body, initializer, default argument, or `export default` expression).
- Entry targets are resolved under `types`, `import`, `default`, or `bun`, including nested objects.
- Subpath entries containing `*` are skipped.

## Symbols

`vulcan atlas symbols` prints the JSON symbol table that the `symbol` MCP tool reads:

```text
$ bun node_modules/.bin/vulcan atlas symbols
{
  "generatedFrom": "dist",
  "packages": [
    "api"
  ],
  "symbols": [],
  "packageMap": [
    {
      "dir": "api",
      "name": "@demo/api",
      "aliases": []
    }
  ]
}
```

This example shows a project with one unbuilt package; build your packages to populate `symbols`.
atlas reads exported symbols directly from built `.d.ts` files located via each package's `exports` field and commits no symbol table file.
Passing a positional subcommand word exits with code `2` (`usage: vulcan atlas symbols (no subcommand: '<word>' is not one)`), while flags starting with `-` are ignored.
When no live package exists, `vulcan atlas symbols` fails with `"add packages to .configs/vulcan.config.*"`.

## Releases

`vulcan atlas releases` prints the JSON release table that the `version` and `changes` MCP tools read:

```text
$ bun node_modules/.bin/vulcan atlas releases
{
  "livePackages": [
    "api"
  ],
  "releases": {},
  "changelogs": [],
  "versionFolders": [],
  "packageMap": [
    {
      "dir": "api",
      "name": "@demo/api",
      "aliases": []
    }
  ]
}
```

This example shows a project with one package and no matching git tags.
Tag releases matching `release.tagPattern` (default `<dir>-v<version>`, such as `api-v1.0.0`) to populate `releases`.
atlas computes releases directly from git tags and commit history when it reads a source.

Passing a positional subcommand word exits with code `2` (`usage: vulcan atlas releases (no subcommand: '<word>' is not one)`), while flags starting with `-` are ignored.
Without a git root or commits, `vulcan atlas releases` prints JSON with `"releases": {}` and exits with code `0`; the `"no releases"` message comes from the `version` and `changes` tools, not the CLI.
When the project root directory does not exist, `versionFolders` is omitted from the JSON output.

A changelog entry can carry a `migration:` block in its frontmatter, exposed as `changelogs[].migration`.
An entry whose `migration:` block is invalid omits that field.

## Changelogs

`vulcan atlas changelogs` validates changelog `migration:` blocks and version folders, or prints release notes for a version folder.
Run it with invalid arguments to print usage and exit with code `2`:

```text
usage: vulcan atlas changelogs check [--history --base <ref>] | notes --version <X.Y.Z> [--migration]
```

| Command or flag | Type | Default | Meaning |
|---|---|---|---|
| `check` | Subcommand | None | Validates `migration:` blocks and version folders in `knowledge.changelogs` |
| `--history --base <ref>` | Flag + String | Off | Adds git history checks against `<ref>` (requires both flags together) |
| `notes` | Subcommand | None | Prints a version folder's release notes or `migration.yaml` path |
| `--version <X.Y.Z>` | String | Required for `notes` | Version folder name to read under `knowledge.changelogs` |
| `--migration` | Flag | Off | Prints only the path of `migration.yaml` when it holds at least one block |

### Checking migration blocks

`vulcan atlas changelogs check` (also aliased as `vulcan check changelog`) exits `0` when all entries pass and `1` when any problem is found.
It prints `<file>: <message>` for each problem on stderr.

- **Shape**: each item requires `id` (lower-case words joined by `-`, unique across the folder), `symbols` (at least one export name, `Name.member`, or module specifier), `upgrade`, and `downgrade`. Each direction uses `before` and `after`, or `steps`; only `upgrade` may combine `steps` with `before` and `after`. Optional fields are `data` and `codemod`.
- **Who owes a block**: entries with a `Breaking Change` or `Breaking` badge (badge line or `badges:`) dated on or after `knowledge.migrationFrom`. The short `Breaking` spelling is reported; use `Breaking Change`. When `migrationFrom` is a version (`X.Y.Z`), dated files are skipped (only `datedUntil` still applies). With no `migrationFrom`, nothing is owed, though present blocks are still checked.
- **Who is skipped**: dated entries earlier than `knowledge.migrationFrom`.
- **Also reported**: dated entries after `knowledge.datedUntil`.
- **Git checks**: `--history --base <ref>` adds checks requiring git, such as verifying a released version folder did not change.
- **`codemod`**: lower-case words joined by `-` (never starting with `-`), matching a name printed by `<runner> --list` (`devz codemod --list` unless `knowledge.codemodCommand` overrides it).

When checking a runner in `node_modules/.bin`, atlas trusts only bins whose real path resolves inside one of the project's declared packages, `@venizia/vulcan`, or (only for the default `devz` runner) `@venizia/dev-configs`.
If the bin is absent from `node_modules/.bin`, atlas looks for a matching `bin` declared in a live workspace package whose real path lies inside that package folder.
If the runner is missing, untrusted, or cannot list codemods, the check reports why and fails whenever `knowledge.codemodCommand` is set or any migration item names a codemod.

### Printing release notes

`vulcan atlas changelogs notes --version <X.Y.Z>` reads `<knowledge.changelogs>/<X.Y.Z>/log.md` and prints its release notes.
It strips frontmatter and appends a `## Packages` section linking every live (non-retired) package at that version on npm:

```text
$ bun node_modules/.bin/vulcan atlas changelogs notes --version 1.0.0
Added widget helpers.

## Packages

- [@demo/api@1.0.0](https://www.npmjs.com/package/@demo/api/v/1.0.0)
```

If `log.md` has no body after its frontmatter, the output uses `No change for users of the packages in this release.` before `## Packages`.
Pass `--migration` to print the path to `<knowledge.changelogs>/<X.Y.Z>/migration.yaml` instead, only when it holds at least one block (or fails to parse, so checks catch it).
If `migration.yaml` is missing, empty, or `{}`, `--migration` prints nothing and exits with code `0`.

Exit codes for `changelogs notes`:

- `0`: notes printed, or `--migration` check completed.
- `1`: `knowledge.changelogs` is unset or `changelogs/<X.Y.Z>/log.md` does not exist.
- `2`: invalid flags or an invalid version folder name.

## See also

- [atlas overview](/references/atlas/)
- [atlas server](/references/atlas/server)
- [atlas tools](/references/atlas/tools)
- [atlas sources](/references/atlas/sources)
- [atlas prebuilt index](/references/atlas/prebuilt-index)
