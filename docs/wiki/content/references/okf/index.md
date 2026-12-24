---
title: okf
description: Validate, generate, and inspect coverage of knowledge bundles in Open Knowledge Format.
---

# okf

Run commands from the project root through `bun node_modules/.bin/vulcan okf <command>`. Without `.configs/vulcan.config.mts`, it exits with `okf: no project config - run through vulcan okf`.

## Commands

| Command | What it does | Exit codes |
|---|---|---|
| `check` | Validates against OKF v0.2 conformance rules | `0` pass, `1` error |
| `check --strict` | OKF v0.2 plus project house rules | `0` pass, `1` violation |
| `gen` | Regenerates derived pages, regions, and contents lists | `0` success, `1` failure |
| `coverage [--min <n>]` | Reports source coverage and optional threshold gate | `0` pass, `1` gate/error, `2` bad `--min` |

Missing or unknown commands print usage and exit `2`. Make targets in `packages/cli/base/make/vulcan.mk`: `okf-check`, `okf-check-strict`, `okf-gen`, `okf-coverage`.

## Bundle structure

Default location: `.agents/knowledge` (`knowledge.bundle`).

- **Root `index.md`:** optional frontmatter may carry only `okf_version`.
- **Nested `index.md`:** must carry no frontmatter.
- **Concepts:** all other `.md` files (except `index.md` and `log.md`) require YAML frontmatter with a top-level `type`.

## check

Errors and guidance warnings print to stderr (`check: N problem(s):` / `check: N warning(s):`).

| Rule | Message |
|---|---|
| `§11.1` | Missing or unparseable YAML frontmatter |
| `§11.2` | Missing or empty top-level `type` |
| `§8` | Frontmatter on nested `index.md`, or extra keys besides `okf_version` on root `index.md` |
| `§9` | Log date heading not `YYYY-MM-DD`, or not newest first |
| `§5` (warn) | Timestamp not ISO 8601 with offset |
| `§5.1` (warn) | `sources[i]` missing `resource` |
| `§5.4` (warn) | `status` not `draft`, `stable`, or `deprecated` |
| `§7` (warn) | Producer field not `<producer>/<version>`, `human:<id>`, or `process:<id>` |
| `§12` (warn) | `okf_version` differs from `0.2` |

### check --strict

Adds eight house-rule groups across the bundle and wiki:

1. **Broken links:** local `.md` targets without a URL scheme must exist (skipped if concepts fail to load).
2. **Style:** outside code spans, hyphens only (no em/en dash) and no title-case spelling of an all-caps `knowledge.okf.brand` (`2+` letters).
3. **Structural coverage:** every directory on a coverage axis needs a concept; empty axes fail.
4. **Managed regions:** must match renderer output (missing host file or stale output fails).
5. **Generated pages:** must match renderer output.
6. **Contents lists:** bundle files (except root `log.md`, generated files, renderer-owned pages) and `knowledge.okf.contents.files` over `100` lines with `##` headings need a fresh list; shorter files must not have one.
7. **Changelogs:** when `knowledge.changelogs` is set, dated files and version-folder `log.md` files require valid YAML, declared npm names in `packages:` (`[]` allowed), and valid `release: <pkg>@<version>` matching `git tag --list` (requires `git` on `PATH` and tags fetched).
8. **Wiki code and tables:** checks fenced JS/TS blocks under `knowledge.wiki` (excluding changelogs) for explicit casts (`V-C09-002`, allowing `as const`, aliases, and `import * as`), `any`/`AnyType`, conditional spreads, and string-literal unions (`V-C09-001`). Generated pages and `<!-- okf:generated:... -->` regions are skipped. Wrap quoted source signatures (never examples) in `<!-- docs-code: off -->` / `<!-- docs-code: on -->`; bodies or statements inside `off` warn. Also warns (non-failing) on table cells over `120` characters and empty-first-cell continuation rows (`docs-table:`).

## gen

Renders pages and regions in memory first (writes nothing if any fails), then updates contents lists for the `--strict` file set. Reports `wrote`, `skipped region`, `up to date`, or `nothing configured`. See [okf renderers](/references/okf/renderers).

## coverage

Reports structural coverage (configured axes), advisory reference coverage, Diataxis types (`how-to`, `tutorial`, `glossary`), and overall percentage. Pass `--min <n>` to fail CI (exit `1`) below `<n>%`; empty axes or bad frontmatter also exit `1`; missing or non-finite `--min` exits `2`. Configure axes under `knowledge.okf.coverage` ([coverage axes](/references/okf/renderers#coverage-axes)).

## See also

- [The knowledge bundle guide](/guides/core-concepts/knowledge-bundle)
- [knowledge configuration](/references/configuration/knowledge)
- [okf renderers](/references/okf/renderers)
