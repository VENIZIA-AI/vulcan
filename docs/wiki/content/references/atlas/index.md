---
title: atlas
description: Hub for atlas CLI commands, manifest fields, empty-result errors, and reference pages.
---

# atlas

atlas is the MCP search server and project-memory tool shipped with VULCAN.
Run it as `vulcan atlas <command>` to search docs, inspect exported symbols, check releases, and build indexes.

| Page | Covers |
|---|---|
| [Server](/references/atlas/server) | Starting the MCP server, cold starts, env vars, `status`, `pull`, and live refresh |
| [Tools](/references/atlas/tools) | MCP tool inputs, replies, and `migrate plan` or `apply` |
| [Sources](/references/atlas/sources) | External repository fetching, pinning, caching, and credentials |
| [API reference](/references/atlas/api-reference) | `surface`, `api`, `symbols`, `releases`, and `changelogs` commands |
| [Prebuilt index](/references/atlas/prebuilt-index) | Index format, building, signing, CI publishing, limits, and verification |

## CLI commands

To list the tools the server exposes or fetch external sources, run:

```text
$ bun node_modules/.bin/vulcan atlas tools
$ bun node_modules/.bin/vulcan atlas pull
```

| Command | What it does |
|---|---|
| `mcp` | Serves the project over stdio (default when launched by an MCP client) |
| `tools` | Prints the tools the server exposes, one per line |
| `pull` | Fetches every external source, or one named source ([Pull](/references/atlas/server#pull)) |
| `status` | Shows declared sources, last build records, and resolved package copies |
| `index --out <dir>` | Builds and signs the index of HEAD ([Building](/references/atlas/prebuilt-index#building-and-signing)) |
| `index keygen` | Writes the signing key pair for the index |
| `index publish` | Publishes the signed index from CI ([CI](/references/atlas/prebuilt-index#publishing-from-ci)) |
| `surface gen\|check` | Writes or checks `.agents/knowledge/reference/public-surface.md` |
| `api gen\|check\|undocumented` | Writes, checks, or audits API pages ([API reference](/references/atlas/api-reference#api-reference)) |
| `symbols` | Prints the symbol table read from built `.d.ts` files |
| `releases` | Prints the release table read from git tags |
| `changelogs check` | Validates `migration:` blocks ([Changelogs](/references/atlas/api-reference#changelogs)) |
| `changelogs notes --version <X.Y.Z>` | Prints release notes or the `migration.yaml` path for a version folder |
| `migrate plan\|apply` | Plans or applies upgrades between releases ([migrate](/references/atlas/tools#migrate)) |
| `help` | Prints the usage line and exits with code `0` |

The full usage line printed by `vulcan atlas help` is:

```text
$ bun node_modules/.bin/vulcan atlas help
usage: vulcan-atlas [mcp] [--root <dir>] [--source <owner/repo>@<ref>]... [--cache-dir <dir>] | pull [--source <name>] [--cache-dir <dir>] [--no-prebuilt] [--warm] | index --out <dir> [--key-env <name>] [--repo <owner/name>] [--root <dir>] | index keygen | index publish [--key-env <name>] | tools [--root <dir>] | status [--root <dir>] | <surface|api|symbols|releases|changelogs check|changelogs notes> | migrate plan [--package <name>] [--from <version>] --to <version|latest|next> [--app <dir>] [--format md|json] [--verbose] [--root <dir>] [--source <owner/repo>@<ref>]... [--cache-dir <dir>] [--no-prebuilt] | migrate apply [--package <name>] [--from <version>] --to <version|latest|next> [--app <dir>] [--force] | help
```

Some commands accept additional flags not shown in the `USAGE` string above:

- `--no-prebuilt` is accepted on `mcp`, `tools`, `pull`, and `migrate plan` (manifest `atlas.prebuilt: false` also disables downloads).
- `pull` also accepts `--root <dir>`, `--only <name>`, and `--json`.
- `index publish` accepts `--ref <name>` and `--root <dir>`; `index keygen` accepts `--root <dir>`.
- `status` accepts `--cache-dir <dir>`; `tools` accepts `--cache-dir <dir>`, `--source <owner/repo>@<ref>`, and `--no-prebuilt`.
- `api undocumented` accepts repeatable `--package <dir, name or path>`.
- `changelogs check` accepts `--history --base <ref>`; `changelogs notes` accepts `--version <X.Y.Z>` and `--migration`.

Sources listed in `knowledge.atlas.sources` are excluded from `vulcan atlas releases`.

## What atlas reads

atlas reads only the project manifest, never the configuration file directly.
When you run `vulcan atlas` or `vulcan okf`, the manifest is rendered fresh from config and passed through `VULCAN_MANIFEST`.
[vulcan project sync](/references/commands/sync) writes the committed copy.

When reading a manifest from disk, atlas checks these paths in order:

1. `.agents/atlas.manifest.json` (committed descriptor).
2. `.agents/vulcan.manifest.json` (legacy file for older releases and sources).
3. `.agents/local/vulcan.manifest.json` (own project only, when a project publishes nothing).

### Manifest fields

atlas reads the fields below from the manifest and ignores `$generated`.

| Field | Type | Default | Meaning |
|---|---|---|---|
| `schemaVersion` | Number | Required | Must be `1`; any other value stops atlas |
| `name` | String | Folder name | Project name in results; server names itself `<name>-atlas` |
| `packages` | Array | `[]` | Package entries in release order; only `dir` is required |
| `packages[].type` | `'app' \| 'lib'` | None | Marks a package as an app or library |
| `packages[].presetType` | `'lib' \| 'shared'` | None | Records which preset library kind created the package |
| `layout` | Object | None | Folders for `backend`, `frontend`, or `shared` (string or array) |
| `presets` | Array | None | Presets recorded for the project's apps |
| `release.tagPattern` | String | `<dir>-v<version>` | Template pattern for release tags |
| `release.legacyTagPatterns` | Array | None | Earlier tag templates read after `release.tagPattern` |
| `release.ignoreTags` | Array | `[]` | Glob patterns of tags ignored by atlas |
| `sources` | Array | `[]` | External sources (`ref` defaults to `develop`); git URLs accepted |
| `knowledge.atlas.index.keys` | Array | None | Base64 ed25519 public keys trusted for prebuilt indexes |
| `knowledge.atlas.prebuilt` | Boolean | `true` | Set to `false` to disable prebuilt index downloads |
| `knowledge.atlas.limits.download` | Number | `134217728` (128 MiB) | Max tarball download bytes (`1 MiB` to `1 GiB`) |
| `knowledge.bundle` | String | `.agents/knowledge` | Path to the knowledge bundle directory |
| `knowledge.wiki` | String | None | Path to the wiki documentation directory |
| `knowledge.changelogs` | String | None | Path to the changelog directory |
| `knowledge.migrationFrom` | String | None | Date (`YYYY-MM-DD`) or version (`X.Y.Z`) starting migration checks |
| `knowledge.datedUntil` | String | None | Last date (`YYYY-MM-DD`) allowed for dated changelog files |
| `knowledge.siteUrl` | String | None | Wiki base URL used to build upgrade guide links |
| `knowledge.codemodCommand` | Array | `['devz', 'codemod']` | Command words used to run migration codemods |

Notes on specific fields:

- `schemaVersion`: any value other than `1` stops atlas with `atlas: the manifest is schemaVersion X; @venizia/vulcan-atlas reads 1 - upgrade @venizia/vulcan`.
- `packages`: defaults are `name` = `dir`, `path` = `packages/<dir>`, `aliases` = `[]`, and `retired` = `false`; invalid npm names throw an error.
- `release.tagPattern`: supports `<dir>`, `<version>`, `<issue>`, and `<date>`; configuration rejects any other `<word>` token.
- `release.legacyTagPatterns`: written from `knowledge.atlas.legacyTagPatterns`; a tag they match counts as a release and keeps its name.
- `sources`: entries missing `name` or `repo`, with invalid source names, or with `repo`/`ref` starting with `-` are dropped.
- `knowledge.atlas.limits.download`: must be an integer between `1 MiB` and `1 GiB`; values outside that range fall back to `128 MiB`. In the generated manifest JSON, these three `knowledge.atlas` entries sit under top-level `atlas`.
- `knowledge.migrationFrom`: with a date, earlier entries are skipped; with a version (`X.Y.Z`), version folders from that release on are active and dated files are history.
- `knowledge.datedUntil`: must match `YYYY-MM-DD` or atlas throws an error.
- `knowledge.codemodCommand`: must be a non-empty array of words matching `/^[a-z0-9][a-z0-9._-]*$/i`.

## Why a result is empty

When an atlas tool has nothing to read, it returns an error message explaining the cause.

- **`symbol`**: `no symbols - build the packages first: atlas reads their exports' .d.ts`
  - Meaning: built `.d.ts` files are missing from package `exports` targets.
  - Fix: build the packages.
- **`symbol`**: `none of its packages is installed here or on npm`
  - Meaning: remote source packages are not installed in `node_modules` or cached from npm.
  - Fix: install or publish the packages.
- **`version`, `changes`**: `no releases: no tag matches <pattern> in this ref's history`
  - Meaning: no git tags match `release.tagPattern`.
  - Fix: create git tags matching `release.tagPattern`.
- **`version`, `changes`**: `no release history: <name> was fetched without git`
  - Meaning: git is missing, so atlas downloaded a tarball with no history.
  - Fix: install git and restart atlas.
- **`changes`**: `no dated changelog entries: the manifest declares no changelog directory - set knowledge.changelogs; atlas reads files named YYYY-MM-DD-<slug>.md from it` (followed by layout details)
  - Meaning: the manifest does not declare `knowledge.changelogs`.
  - Fix: set `knowledge.changelogs` in config and run `vulcan project sync`.
- **`changes`**: `no dated changelog entries in <dir> - atlas reads files named YYYY-MM-DD-<slug>.md from it` (followed by layout details)
  - Meaning: the changelog directory holds no dated files.
  - Fix: add dated changelog files with `packages:` frontmatter.

## Moved sections

Sections from earlier versions of this page now live on dedicated pages:

| Legacy anchor | New location |
|---|---|
| `#starting-the-server` | [Starting the server](/references/atlas/server#starting-the-server) |
| `#tools` | [Tools](/references/atlas/server#tools) |
| `#why-atlas-shows-develop` | [Why atlas shows develop](/references/atlas/server#why-atlas-shows-develop) |
| `#pull` | [Pull](/references/atlas/server#pull) |
| `#staying-current-while-the-server-runs` | [Staying current](/references/atlas/server#staying-current-while-the-server-runs) |
| `#index` | [Building and signing](/references/atlas/prebuilt-index#building-and-signing) |
| `#publishing-from-ci` | [Publishing from CI](/references/atlas/prebuilt-index#publishing-from-ci) |
| `#surface` | [Surface](/references/atlas/api-reference#surface) |
| `#api-reference` | [API reference](/references/atlas/api-reference#api-reference) |
| `#symbols` | [Symbols](/references/atlas/api-reference#symbols) |
| `#releases` | [Releases](/references/atlas/api-reference#releases) |
| `#changelogs` | [Changelogs](/references/atlas/api-reference#changelogs) |

## See also

- [atlas server](/references/atlas/server)
- [atlas tools](/references/atlas/tools)
- [atlas sources](/references/atlas/sources)
- [atlas API reference](/references/atlas/api-reference)
- [atlas prebuilt index](/references/atlas/prebuilt-index)
- [Configuration](/references/configuration/)
