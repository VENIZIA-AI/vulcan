---
title: make targets
description: The make targets vulcan.mk adds to a Makefile and the three wiki gates with their flags.
---

# make targets

Include `vulcan.mk` in your project `Makefile` to wrap [vulcan commands](/references/commands/) as `make` targets. Do not copy it, and do not redefine its targets (`vulcan project doctor` fails if you do).

```makefile
-include node_modules/@venizia/vulcan/base/make/vulcan.mk
```

It sets `VULCAN ?= bun $(CURDIR)/node_modules/.bin/vulcan` (so a missing bin fails instead of falling back to `$PATH` or a cached copy), `VULCAN_BASE ?= node_modules/@venizia/vulcan/base`, and `WIKI_REPO ?=`.

| Target | Command / purpose |
| --- | --- |
| `vulcan-sync` | `vulcan project sync` - write adapters, settings, skill links, and manifest |
| `vulcan-doctor` | `vulcan project doctor` - check the project against the VULCAN contract |
| `runners-check` | `vulcan check runners` - fail on tracked unscoped package runners |
| `okf-check` | `vulcan okf check` - check knowledge bundle against OKF v0.2 |
| `okf-check-strict` | `vulcan okf check --strict` - add house rules (links, style, coverage, freshness) |
| `okf-gen` | `vulcan okf gen` - regenerate generated bundle pages and regions |
| `okf-coverage` | `vulcan okf coverage` - report knowledge bundle code coverage |
| `surface-gen` | `vulcan atlas surface gen` - write public API surface from built `.d.ts` |
| `surface-check` | `vulcan atlas surface check` - fail if public API surface differs from committed copy |
| `atlas-symbols` | `vulcan atlas symbols` - print symbols read from built or installed `.d.ts` |
| `atlas-releases` | `vulcan atlas releases` - print release table computed from tags |
| `wiki-links-check` | Check tracked paths in wiki and knowledge bundle (runs `conflict-markers-check` first) |
| `wiki-anchors-check` | Check `page#fragment` links against the built VitePress site |
| `conflict-markers-check` | Check tracked files for git conflict markers |

## The wiki gates

Each gate exits `0` on pass and `1` on fail. `conflict-markers-check` exits `2` on a bad `--skip` or when `git ls-files` fails.

### wiki-links-check

Set `WIKI_REPO` (`owner/name`) before the include; without it the gate refuses to run and exits `1`. It checks every `.md` file under `docs/wiki/content` and `.agents/knowledge` against `git ls-files` (not disk, so gitignored files fail):

- GitHub links matching `<owner>/<name>/blob/main/<path>` or `tree/main/<path>`.
- Backticked paths ending in `ts`, `tsx`, `md`, `json`, `mjs`, `js`, `yaml`, or `yml` under a source root. Paths containing `{}`, `*`, or `<>` are skipped.
- Concept `resource:` values under `.agents/knowledge` starting with a source root.

Source roots come from config `layout` (`backend`, `frontend`, `shared`, `other`) plus `docs/`, `scripts/`, and `.agents/`. Without `layout`, roots default to `packages/`, `examples/`, `scripts/`, `docs/`, and `.agents/`.

| Flag in `WIKI_LINKS_FLAGS` | What it does | Default |
| --- | --- | --- |
| `--dirs` | Comma-separated folders to walk | `docs/wiki/content,.agents/knowledge` |
| `--skip-prose` | Folders where backticked paths are skipped (links and `resource:` still checked) | `docs/wiki/content/changelogs` |
| `--skip` | Comma-separated generated files to skip | None |

### conflict-markers-check

Scans every tracked regular text file (skips symlinks, submodules, deleted files, and files containing a null byte) for lines matching `<<<<<<<`, `|||||||`, or `>>>>>>>` (followed by a space or line end), or exactly `=======`. A setext heading underlined with seven `=` fails too; use `#` headings.

| Flag in `CONFLICT_MARKERS_FLAGS` | What it does | Default |
| --- | --- | --- |
| `--skip <path prefix>` | Skip files with matching prefix (repeatable) | None |

### wiki-anchors-check

Build the VitePress site first; without `--dist` the gate exits `1`. It checks every `page#fragment` link against the heading IDs VitePress actually emitted (not computed slugs). Links without `#fragment` are not checked.

| Flag in `WIKI_ANCHORS_FLAGS` | What it does | Default |
| --- | --- | --- |
| `--content` | Source pages folder | `docs/wiki/content` |
| `--dist` | Built site folder | `docs/wiki/site/.vitepress/dist` |
| `--skip <prefix,...>` | Comma-separated files or folders to exclude (for `srcExclude`) | None |
