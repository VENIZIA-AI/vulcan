---
title: okf
description: Validate, generate and inspect the coverage of knowledge bundles in Open Knowledge Format.
---

# okf

`okf` manages knowledge bundles in Open Knowledge Format (OKF) v0.2. Read this page when you create or maintain a bundle and want to validate it, refresh its generated content, or see how well it covers the source code.

Run every command through `vulcan okf <command>` from the project root. `okf` reads `.configs/vulcan.config.mts` of the current folder. Without that file, `okf` stops with ``okf: no project config - run through `vulcan okf` ``.

## Quick start

To validate the bundle against the OKF v0.2 conformance rules:

```text
$ bun node_modules/.bin/vulcan okf check
check: OK - OKF v0.2 - 2 files, 1 concepts
```

## Commands

| Command                           | What it does                                                 | Exit codes                                                                            |
| --------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `vulcan okf check`                | Validate the bundle against OKF v0.2 conformance rules       | `0` (pass), `1` (conformance error)                                                   |
| `vulcan okf check --strict`       | Check OKF v0.2 conformance and project house rules           | `0` (pass), `1` (rule violation)                                                      |
| `vulcan okf gen`                  | Regenerate source-derived pages, regions, and contents lists | `0` (success), `1` (generation failure)                                               |
| `vulcan okf coverage [--min <n>]` | Report source coverage and evaluate coverage threshold gates | `0` (pass), `1` (gate failure, project error, bad frontmatter), `2` (invalid `--min`) |

An invalid command, or no command at all, prints usage and exits with code `2`.

## The bundle

The knowledge bundle lives in the directory configured by `knowledge.bundle` in `.configs/vulcan.config.mts`.
By default, the bundle lives at `.agents/knowledge`.

### index.md

The root `index.md` file defines the entry point of the bundle.
It may carry frontmatter containing only `okf_version` (a root index with no frontmatter passes):

```md
---
okf_version: '0.2'
---

# demo-app knowledge

Facts about demo-app, in the Open Knowledge Format. Rules live in `../rules.md`.
```

Nested `index.md` files in subdirectories must not carry frontmatter.

### Concept files

Every other markdown file in the bundle represents a concept.
A concept file requires a top-level `type` property in its YAML frontmatter.
It can also include `title` and `description`:

```md
---
type: Concept
title: A
description: about a
---

A.
```

Reserved files `index.md` and `log.md` do not count as concepts.

## check

Run `vulcan okf check` to validate the knowledge bundle against OKF v0.2 conformance rules.
Guidance warnings print to standard error.

The check validates concepts, root and nested index files, log headings, and trust metadata:

| Rule             | Failure message                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `§11.1`          | `no YAML frontmatter block`                                                                    |
| `§11.1`          | `unparseable frontmatter - <reason>`                                                           |
| `§11.2`          | `missing or empty top-level type`                                                              |
| `§8`             | `a nested index.md carries no frontmatter`                                                     |
| `§8`             | `unparseable frontmatter - <reason>`                                                           |
| `§8`             | `the root index may carry only okf_version - remove: <keys>`                                   |
| `§9`             | `date heading is not YYYY-MM-DD: "## <heading>"`                                               |
| `§9`             | `entries must be newest first: <date> follows <previous>`                                      |
| `§5` (warning)   | `<field> must be an ISO 8601 datetime with an offset, e.g. 2026-06-30T14:00:00Z (got <value>)` |
| `§5.1` (warning) | `sources[<index>] needs a resource`                                                            |
| `§5.4` (warning) | `status must be draft, stable or deprecated (got <status>)`                                    |
| `§7` (warning)   | `<field> must be <producer>/<version>, human:<id> or process:<id> (got <value>)`               |
| `§12` (warning)  | `declares okf_version <version>; the latest is 0.2 (read best-effort)`                         |

When check finds problems or warnings, messages print to standard error:

```text
check: N problem(s):
  - <path>: <rule> <message>
```

```text
check: N warning(s):
  - <path>: <rule> <message>
```

### check --strict

To enforce house rules on top of OKF conformance, pass `--strict`.
House style rules run over every markdown file in the bundle, index and log included.

```text
$ bun node_modules/.bin/vulcan okf check --strict
check: OK - OKF v0.2 + house rules - 2 files, 1 concepts
```

`check --strict` enforces eight groups of house rules:

1. Broken links: the check covers every markdown file of the bundle, `index.md` and `log.md` included.
   It checks only link targets that end in `.md` and have no URL scheme.
   Each such target must point at a file that exists in the bundle:

   - `<file>: broken link -> <target>.md`

   When concepts fail to load, link checking is skipped and prints to standard error:

   ```text
   check: links skipped - <reason>
   ```

2. Style rules: Prose outside code spans must use hyphens and proper brand casing:
   - `<file>: use a hyphen, not an em-dash or en-dash (found "<match>")`
   - `<file>: the brand is always written <brand> (found "<match>")`

   The brand rule fires only when the brand is all capitals of 2+ letters (for example VULCAN).
   It rejects the title-case spelling.
   The brand comes from `knowledge.okf.brand`.
   By default it is the root package name with the npm scope and a trailing `-workspace` removed, in capitals.

3. Structural coverage: Every directory matched by a coverage axis must have a concept or resource mapping:
   - `coverage: <section>/<name> has no concept (<section>/<name>.md)`
   - `coverage: axis '<name>' (<path>) matches no directory`
   - `coverage: axis '<name>' (<path>) has no directory left after exclude/denylist`

4. Managed regions: Content between generated region markers must match renderer output:
   - `freshness: region '<id>' host file missing (<file>)`
   - `freshness: <error>`

   When a managed region is out of date:

   ```text
   freshness: region '<id>' is stale - run `vulcan okf gen`
   ```

5. Generated reference pages: Whole generated pages must match current renderer output:

   ```text
   freshness: <path> is stale - run `vulcan okf gen`
   ```

6. Contents lists: A file that needs a contents list must have a fresh one:

   ```text
   contents: <file> has no fresh contents list - run `vulcan okf gen`
   ```

   The check covers every `.md` file of the bundle except the root `log.md`, generated files, and files a renderer writes, plus the files in `knowledge.okf.contents.files` (default `AGENTS.md` and `.agents/rules.md`).
   A file gets a list when it is over 100 lines and has `##` headings.
   The check fails when a list is missing or out of date.
   It also fails when a file that no longer needs a list still has one.

7. Changelog declarations: Dated changelog entries (`YYYY-MM-DD-*.md`) and the `log.md` of a version folder named `X.Y.Z` under `knowledge.changelogs` must satisfy package rules:
   - `changelog: <path>: the frontmatter is not valid YAML (<error>)`
   - `changelog: <path> names '<name>', not a declared package's npm name`
   - `changelog: <path>: release '<release>' is not '<declared npm name>@<version>'`
   - `changelog: <path>: release '<release>' names no tag (<expected>)`

   When a changelog entry declares no packages:

   ```text
   changelog: <path> declares no packages - add `packages: [<npm name>, ...]` to its frontmatter (`packages: []` for an entry about no package)
   ```

   The check runs only when `knowledge.changelogs` is set. A `release:` override lists the tags with `git tag --list`, so `git` must be on the `PATH` and the tags must be in the clone.

8. Code in the wiki: The fenced `ts`, `tsx`, `typescript`, `js`, `jsx`, `javascript`, `mts`, `cts` and `mjs` blocks of every page under `knowledge.wiki` follow the code rules.
   Changelogs are excluded.
   A reader copies these examples, so the rules apply to them:
   - `docs-code: <file>:<line>: an explicit cast (<as ...>) - parse or narrow the value instead (V-C09-002)`
   - ``docs-code: <file>:<line>: `any` or `AnyType` as a type - type it, or take unknown and narrow it``
   - ``docs-code: <file>:<line>: `AnyType` is imported or exported - type the value, or take unknown and narrow it``
   - `docs-code: <file>:<line>: a conditional spread - build the object, then assign the optional key`
   - `docs-code: <file>:<line>: a string-literal union - a const class and its value type (V-C09-001)`

   `as const`, `import { A as B }`, `export { A as B }` and `import * as ns` are not casts.
   The check takes strings, template literals and comments out before the rules run.
   An `as` in a SQL template, a JSDoc comment or prose is therefore not read.
   Anything outside a fence is not read either.
   The check scans the code rather than parsing it, because an example is often a fragment.
   Code inside a `${}` of a template is still code.

   Two kinds of content are left out:
   - a page that carries the note a generator writes. The note is a blockquote that starts `Generated` and ends `do not edit.`, as `vulcan atlas api gen` writes.
   - everything between `<!-- okf:generated:<id> start -->` and `end` markers.

   To quote a source signature on a page, wrap it in `<!-- docs-code: off -->` and `<!-- docs-code: on -->`.
   The marker is for a quoted source signature, never an example.
   The check prints every page that uses it with a count (`check: docs-code off - 3 region(s) in 2 page(s): <page> (2), ...`), but only when the check passes.
   It also warns about an off region that holds a function body or a statement (`docs-code: <file>:<line>: a docs-code off region holds a function body - off is for a quoted source signature, never an example`).

   The same run prints warnings, which never fail it, about the shape of the tables of the wiki:
   - `docs-table: <file>:<line>: a cell of <n> characters (over 120) - a heading and a short table, or a list`
   - `docs-table: <file>:<line>: a continuation row with an empty first cell - one row for one item`

## gen

Run `vulcan okf gen` to regenerate source-derived content across the knowledge bundle.
Whole files and managed regions render in memory first.
Contents lists are written last.
If a renderer fails, `gen` stops before writing any files.

```text
$ bun node_modules/.bin/vulcan okf gen
gen: wrote .agents/knowledge/reference/makefile-targets.md
```

`gen` performs three tasks:

1. Whole files: Writes pages registered in `knowledge.okf.renderers` (by default under `reference/`).
2. Managed regions: Replaces content between `<!-- okf:generated:<id> start -->` and `<!-- okf:generated:<id> end -->` registered in `knowledge.okf.regions`.
3. Contents lists: `gen` writes contents lists for the same set of files the strict check covers, not only the files in `knowledge.okf.contents.files`. A file gets a list when it is over 100 lines and has `##` headings.

As files are written or skipped, `gen` reports its actions:

```text
gen: wrote region '<id>' (<file>)
gen: wrote the contents list of <file>
gen: skipped region '<id>' - <file> does not exist yet
```

With a renderer configured but already current, `gen` prints:

```text
gen: up to date
```

When `knowledge.okf.renderers` and `knowledge.okf.regions` are empty and no contents list was written, `gen` prints:

```text
gen: nothing configured - knowledge.okf.renderers and knowledge.okf.regions are empty; add a renderer to knowledge.okf.renderers in the vulcan config (built in: source-map, makefile-targets, binding-keys, packages-table)
```

By default, `knowledge.okf.contents.files` is `AGENTS.md`. The rule files under `.agents/rules/` are one statement each and carry no contents list.
To configure built-in or custom renderers, see [okf renderers](/references/okf/renderers).

## coverage

Run `vulcan okf coverage` to report bundle documentation coverage against project source code.

```text
$ bun node_modules/.bin/vulcan okf coverage

COVERAGE - 2 curated concepts

STRUCTURAL  (target 100% - one curated concept each)

REFERENCE  (advisory - generated)
  make targets    14      generated

KNOWLEDGE TYPES  (Diátaxis / arc42)
  Reference:1  Concept:1
  how-to (Playbook) 0  (target >= 1)  <- gap
  tutorial 0  (target 1)  <- gap
  glossary 0  (target 1)  <- gap

structural: 0/0  100%
```

The report provides four sections:

- Structural coverage: Evaluates curated concept coverage against source directory axes.
- Reference coverage: Advisory table of facts and generation status reported by configured renderers.
- Knowledge types: Distribution of concepts across Diataxis types, flagging gaps below targets.
- Structural summary: Overall percentage of covered structural directories.

### Threshold gates

To fail CI when structural coverage drops below a target percentage, pass `--min <n>`.
When structural coverage falls below `<n>`, the command exits with code `1`:

```text
coverage gate FAILED: structural 80% < 90%
```

Code `1` also reports a project error or bad bundle frontmatter.
A project error is a coverage axis that matches no directory, or an axis left with no directory by exclusions or denylists.
When `<n>` is missing or not a finite number, the command exits with code `2`:

```text
coverage: --min needs a number, got (nothing)
```

For an invalid value, the message shows `got "<value>"`.

### Coverage axes

You set the coverage axes under `knowledge.okf.coverage` in `.configs/vulcan.config.mts`.
Each axis matches the source directories that need a concept.
See [okf renderers](/references/okf/renderers#coverage-axes) for how to define them.

## make targets

The shared Makefile at `packages/cli/base/make/vulcan.mk` defines four `okf-*` targets:

| Target                  | Description                                                        |
| ----------------------- | ------------------------------------------------------------------ |
| `make okf-check`        | Check the knowledge bundle against OKF v0.2                        |
| `make okf-check-strict` | okf-check plus the house rules: links, style, coverage, freshness  |
| `make okf-gen`          | Regenerate the generated pages and regions of the knowledge bundle |
| `make okf-coverage`     | Report how much of the code the knowledge bundle covers            |

## When a command fails

Every command signals failure through its exit code, and messages print to standard error.

- ``okf: no project config - run through `vulcan okf` ``: `okf` found no `.configs/vulcan.config.mts` in the current folder. Run the command through `vulcan okf` from the project root.
- Exit code `2`: the command was invalid or missing, or `--min` was missing or not a finite number. The usage text or the `--min` message says which.
- Exit code `1` from `check`: a conformance error, or with `--strict` a house-rule violation. The problems are listed under [check](#check).
- Exit code `1` from `gen`: an error stopped `gen`. When the error is a failed renderer or broken region markers, `gen` has not written any file.
- Exit code `1` from `coverage`: the gate failed, or there is a project error or bad frontmatter. See [Threshold gates](#threshold-gates).
- A message that ends in ``- run `vulcan okf gen` ``: the generated content or contents list is out of date. Run `vulcan okf gen`.

## See also

- [The knowledge bundle guide](/guides/core-concepts/knowledge-bundle)
- [Configuration](/references/configuration/)
- [okf renderers](/references/okf/renderers)
