---
title: atlas
description: Hub for atlas CLI commands, manifest fields, empty-result errors, and reference pages.
---

# atlas

atlas is the MCP search server and project-memory tool shipped with VULCAN.
Run it as `bun node_modules/.bin/vulcan atlas <command>` to search docs, inspect exported symbols, check releases, and build indexes.

| Page | Covers |
|---|---|
| [Server](/references/atlas/server) | MCP registration, cold starts, `status`, `pull`, and live refresh |
| [Tools](/references/atlas/tools) | MCP tool inputs, replies, and `migrate` |
| [Sources](/references/atlas/sources) | External repositories, pinning, caching, prebuilt reader, and auth |
| [API commands](/references/atlas/api-reference) | `surface`, `api`, `symbols`, `releases`, and `changelogs` |
| [Prebuilt index](/references/atlas/prebuilt-index) | Index format, signing, CI publishing, limits, and key rotation |

## CLI commands

| Command | What it does |
|---|---|
| `mcp` | Serves the project over stdio (default when launched by an MCP client) |
| `tools` | Prints the tools the server exposes, one per line |
| `pull` | Fetches external sources ([Pull](/references/atlas/server#pull)) |
| `status` | Shows declared sources, build records, and installed package copies |
| `index --out <dir>` | Builds and signs the index of `HEAD` ([Building](/references/atlas/prebuilt-index#building-and-signing)) |
| `index keygen` | Generates the ed25519 signing key pair |
| `index publish` | Publishes the signed index from CI ([CI](/references/atlas/prebuilt-index#publishing-from-ci)) |
| `surface gen\|check` | Writes or checks `.agents/knowledge/reference/public-surface.md` |
| `api gen\|check\|undocumented` | Writes, checks, or audits API pages ([API pages](/references/atlas/api-reference#api-pages)) |
| `symbols` | Prints the symbol table read from built `.d.ts` files |
| `releases` | Prints the release table read from git tags |
| `changelogs check` | Validates migration blocks ([Changelogs](/references/atlas/api-reference#changelogs)) |
| `changelogs notes --version <X.Y.Z>` | Prints release notes or the `migration.yaml` path for a version folder |
| `migrate plan\|apply` | Plans or applies upgrades between releases ([migrate](/references/atlas/tools#migrate)) |
| `help` | Prints usage and exits `0` |

Flags accepted outside `vulcan atlas help` output: `--no-prebuilt` works on `mcp` and `tools` (in addition to `pull` and `migrate plan`, which appear in `help`); `status` accepts `--cache-dir <dir>`; `tools` accepts `--cache-dir <dir>`, `--source <owner/repo>@<ref>`, and `--no-prebuilt`.
Sources in `knowledge.atlas.sources` are excluded from `vulcan atlas releases`.

## What atlas reads

atlas reads only the project manifest, never `.configs/vulcan.config.mts` directly.
When run through `vulcan atlas` or `vulcan okf`, the CLI renders the manifest fresh from config and passes it through `VULCAN_MANIFEST`.
[vulcan project sync](/references/commands/sync) writes the committed copy.

From disk, atlas checks these paths in order:

1. `.agents/atlas.manifest.json` (committed descriptor).
2. `.agents/vulcan.manifest.json` (legacy file for older releases and sources).
3. `.agents/local/vulcan.manifest.json` (own project only, when nothing is published).

### Manifest fields

atlas ignores `$generated` and stops if `schemaVersion` is not `1` (`atlas: the manifest is schemaVersion X; @venizia/vulcan-atlas reads 1 - upgrade @venizia/vulcan`).
For `knowledge.*` validation rules and defaults, see [knowledge configuration](/references/configuration/knowledge).

| Field | Default | Meaning |
|---|---|---|
| `schemaVersion` | required | Must be `1` |
| `name` | Folder name | Project name; server names itself `<name>-atlas` |
| `packages` | `[]` | Entries in release order (`dir` required; `name`=`dir`, `path`=`packages/<dir>`, `aliases`=`[]`, `retired`=`false`) |
| `packages[].type` | None | `'app'` or `'lib'` |
| `packages[].presetType` | None | `'lib'` or `'shared'` |
| `layout` | None | Folders for `backend`, `frontend`, or `shared` |
| `presets` | None | Presets recorded for the project's apps |
| `release.tagPattern` | `<dir>-v<version>` | Tag template (`<dir>`, `<version>`, `<issue>`, `<date>`) |
| `release.legacyTagPatterns` | None | Earlier tag templates tried after `tagPattern` |
| `release.ignoreTags` | `[]` | Tag globs ignored by atlas |
| `sources` | `[]` | External sources (`ref` defaults to `'develop'`; accepts git URLs; invalid entries and `-` prefixes dropped) |
| `knowledge.atlas.index.keys` | None | Base64 ed25519 public keys from `knowledge.atlas.index.keys` |
| `knowledge.atlas.prebuilt` | `true` | `false` disables prebuilt index downloads |
| `knowledge.atlas.limits.download` | `134217728` (128 MiB) | Max tarball bytes (`1 MiB` to `1 GiB`; out-of-range falls back to default) |
| `knowledge.bundle` | `.agents/knowledge` | Knowledge bundle directory |
| `knowledge.wiki` | None | Wiki documentation directory |
| `knowledge.changelogs` | None | Changelog directory |
| `knowledge.migrationFrom` | None | Cutover date (`YYYY-MM-DD`) or version (`X.Y.Z`) |
| `knowledge.datedUntil` | None | Last allowed date (`YYYY-MM-DD`) for dated changelog files |
| `knowledge.siteUrl` | None | Wiki base URL for upgrade guide links |
| `knowledge.codemodCommand` | `['devz', 'codemod']` | Non-empty command array matching `/^[a-z0-9][a-z0-9._-]*$/i` |

In the generated manifest JSON, `knowledge.atlas.index.keys`, `knowledge.atlas.prebuilt`, and `knowledge.atlas.limits.download` sit under top-level `atlas`.

## Why a result is empty

| Tool | Message | Fix |
|---|---|---|
| `symbol` | `no symbols - build the packages first: atlas reads their exports' .d.ts` | Build the packages |
| `symbol` | `none of its packages is installed here or on npm` | Install or publish the source's packages |
| `version`, `changes` | `no releases: no tag matches <pattern> in this ref's history` | Create git tags matching `release.tagPattern` |
| `version`, `changes` | `no release history: <name> was fetched without git` | Install git and restart atlas |
| `changes` | `no dated changelog entries: the manifest declares no changelog directory ...` | Set `knowledge.changelogs` and run `vulcan project sync` |
| `changes` | `no dated changelog entries in <dir> ...` | Add `YYYY-MM-DD-<slug>.md` files with `packages:` frontmatter |

## See also

- [knowledge configuration](/references/configuration/knowledge)
