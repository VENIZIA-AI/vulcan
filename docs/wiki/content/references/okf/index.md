---
title: okf
description: Validate, generate and inspect the coverage of knowledge bundles in Open Knowledge Format.
---

# okf

Run every command from the project root through `bun node_modules/.bin/vulcan okf <command>`. Without `.configs/vulcan.config.mts`, it exits with ``okf: no project config - run through `vulcan okf` ``.

## Commands

| Command | What it does | Exit codes |
|---|---|---|
| `vulcan okf check` | Validate against OKF v0.2 conformance rules | `0` pass, `1` error |
| `vulcan okf check --strict` | OKF v0.2 plus project house rules | `0` pass, `1` violation |
| `vulcan okf gen` | Regenerate source-derived pages, regions, and contents lists | `0` success, `1` failure |
| `vulcan okf coverage [--min <n>]` | Report source coverage and optional threshold gate | `0` pass, `1` gate/error, `2` bad `--min` |

Missing or unknown commands print usage and exit `2`.

## The bundle

Default location: `.agents/knowledge` (`knowledge.bundle` in `.configs/vulcan.config.mts`).

- **Root `index.md`:** optional frontmatter may carry only `okf_version` (e.g. `okf_version: '0.2'`).
- **Nested `index.md`:** must carry **no** frontmatter.
- **Concepts:** every other `.md` file (except reserved `index.md` and `log.md`) requires YAML frontmatter with a top-level `type` (plus optional `title`, `description`).

## check

Conformance errors and guidance warnings print to stderr (`check: N problem(s):` / `check: N warning(s):`).

| Rule | Message |
|---|---|
| `§11.1` | `no YAML frontmatter block` / `unparseable frontmatter - <reason>` |
| `§11.2` | `missing or empty top-level type` |
| `§8` | `a nested index.md carries no frontmatter` / `the root index may carry only okf_version - remove: <keys>` |
| `§9` | `date heading is not YYYY-MM-DD: "## <heading>"` / `entries must be newest first: <date> follows <previous>` |
| `§5` (warn) | `<field> must be an ISO 8601 datetime with an offset, e.g. 2026-06-30T14:00:00Z (got <value>)` |
| `§5.1` (warn) | `sources[<index>] needs a resource` |
| `§5.4` (warn) | `status must be draft, stable or deprecated (got <status>)` |
| `§7` (warn) | `<field> must be <producer>/<version>, human:<id> or process:<id> (got <value>)` |
| `§12` (warn) | `declares okf_version <version>; the latest is 0.2 (read best-effort)` |

### check --strict

Enforces eight house-rule groups across the bundle (and wiki code/tables):

1. **Broken links:** local `.md` targets without a URL scheme must exist (`<file>: broken link -> <target>.md`). Skipped with `check: links skipped - <reason>` if concepts fail to load.
2. **Style:** outside code spans, hyphens only (no em/en dash) and, when `knowledge.okf.brand` is 2+ capitals, no title-case spelling of it. Default brand: the root package name without scope or `-workspace`, upper-cased.
3. **Structural coverage:** every directory on a coverage axis needs a concept (`coverage: <section>/<name> has no concept ...`), and empty axes fail.
4. **Managed regions:** must match renderer output (`freshness: region '<id>' is stale - run \`vulcan okf gen\`` or missing host file).
5. **Generated pages:** must match renderer output (`freshness: <path> is stale - run \`vulcan okf gen\``).
6. **Contents lists:** every bundle `.md` (except root `log.md`, generated files, renderer-owned pages) and `knowledge.okf.contents.files` (default `AGENTS.md`) over 100 lines with `##` headings needs a fresh list; shorter files must not have one.
7. **Changelog declarations** (when `knowledge.changelogs` is set): dated entries (`YYYY-MM-DD-*.md`) and version-folder `log.md` files require valid YAML, declared npm names in `packages:` (`[]` allowed), and valid `release: <pkg>@<version>` matching `git tag --list` (`git` must be on `PATH` and the tags in the clone).
8. **Code in the wiki** (fenced JS/TS blocks under `knowledge.wiki`, excluding changelogs):
   - No explicit cast (`as ...`, excluding `as const`, import/export aliases, `import * as ns`) (`V-C09-002`).
   - No `any` or `AnyType` as a type, import, or export.
   - No conditional spread (build the object, then assign the optional key).
   - No string-literal union (use a const class and value type, `V-C09-001`).
   - Strings, template literal text (not `${}`), and comments are stripped; generator-noted pages and `<!-- okf:generated:... -->` regions are skipped. Wrap quoted source signatures (never examples) in `<!-- docs-code: off -->` / `<!-- docs-code: on -->`; an off region that holds a function body or a statement warns (`docs-code:`).
   - Also warns (non-failing) on table cells over 120 chars and continuation rows with an empty first cell (`docs-table:`).

## gen

Renders whole pages and managed regions in memory first (nothing is written if a renderer or region fails), then updates contents lists for the same file set checked by `--strict`. Reports `wrote`, `skipped region`, `up to date`, or `nothing configured` when renderers/regions are empty and no list changed. See [okf renderers](/references/okf/renderers).

## coverage

Reports four sections: structural coverage (against configured axes), reference coverage (advisory), Diataxis knowledge types (`how-to`, `tutorial`, `glossary` targets), and overall structural percentage.

### Threshold gates

Pass `--min <n>` to fail CI (exit `1`) when structural coverage falls below `<n>` (`coverage gate FAILED: structural 80% < 90%`). Exit `1` also reports project errors (empty axis) or bad frontmatter; missing or non-finite `--min` exits `2`.

### Coverage axes

Configured under `knowledge.okf.coverage` in `.configs/vulcan.config.mts`; see [okf renderers](/references/okf/renderers#coverage-axes).

## make targets

Defined in `packages/cli/base/make/vulcan.mk`: `make okf-check`, `make okf-check-strict`, `make okf-gen`, `make okf-coverage`.

## When a command fails

- Missing config: run through `vulcan okf` from the project root.
- Exit `2`: unknown/missing command or invalid `--min`.
- Exit `1`: conformance or strict violation (`check`), failed renderer/markers (`gen`, writes nothing), or gate/axis/frontmatter failure (`coverage`).
- Messages ending in ``- run `vulcan okf gen` ``: generated output or contents list is stale.

## See also

- [The knowledge bundle guide](/guides/core-concepts/knowledge-bundle)
- [Configuration](/references/configuration/)
- [okf renderers](/references/okf/renderers)
