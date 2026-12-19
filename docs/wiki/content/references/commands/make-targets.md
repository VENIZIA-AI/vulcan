---
title: make targets
description: The make targets that vulcan.mk adds to a project Makefile, and the three wiki gates with their flags.
---

# make targets

`vulcan.mk` wraps the commands of [vulcan commands](/references/commands/) in `make` targets.
To use these targets, include the makefile in your project `Makefile`:

```makefile
-include node_modules/@venizia/vulcan/base/make/vulcan.mk
```

The following table lists the targets provided by `vulcan.mk`:

| Target                   | Description                                                                       |
| ------------------------ | --------------------------------------------------------------------------------- |
| `vulcan-sync`            | Write the agent adapters, settings, skill links and manifest from the config      |
| `vulcan-doctor`          | Check the project against the VULCAN contract                                     |
| `runners-check`          | Fail when a tracked file runs an unscoped package by name                         |
| `okf-check`              | Check the knowledge bundle against OKF v0.2                                       |
| `okf-check-strict`       | okf-check plus the house rules: links, style, coverage, freshness                 |
| `okf-gen`                | Regenerate the generated pages and regions of the knowledge bundle                |
| `okf-coverage`           | Report how much of the code the knowledge bundle covers                           |
| `surface-gen`            | Write the public API surface from the built .d.ts                                 |
| `surface-check`          | Fail when the public API surface differs from the committed one                   |
| `atlas-symbols`          | Print the symbols atlas reads from the built or installed .d.ts                   |
| `atlas-releases`         | Print the release table atlas computes from the tags                              |
| `wiki-links-check`       | Fail when the wiki or the knowledge bundle names a source path git does not track |
| `wiki-anchors-check` | Fail when a wiki `page#fragment` link has no matching page or heading; build the site first |
| `conflict-markers-check` | Fail when a tracked file holds a git conflict marker                              |

## The wiki gates

Three targets check a VitePress wiki. Each exits 0 when it passes and 1 when it fails; `conflict-markers-check` exits 2 on a bad `--skip` or when git cannot list the files.

### wiki-links-check

It reads every `.md` file under `docs/wiki/content` and `.agents/knowledge` and fails when one of these is not tracked by git (a gitignored file is not on GitHub):

- A GitHub link into your repository (`<owner>/<name>/blob/main/<path>` or `tree/main/<path>`).
- A backticked path with the extension `ts`, `tsx`, `md`, `json`, `mjs`, `js`, `yaml` or `yml` under a source folder; a path with `{}`, `*` or `<>` is skipped.
- The `resource:` of a concept under `.agents/knowledge`, when its value starts with a source folder.

The source folders are the folders of the config `layout` (`backend`, `frontend`, `shared`, `other`) plus `docs/`, `scripts/` and `.agents/`; with no `layout` they are `packages/`, `examples/`, `scripts/`, `docs/` and `.agents/`. Set `WIKI_REPO` (`owner/name`) in your Makefile before the include; without it the gate refuses to run.

| Flag in `WIKI_LINKS_FLAGS` | What it does | Default |
|---|---|---|
| `--dirs` | The folders to walk | `docs/wiki/content` and `.agents/knowledge` |
| `--skip-prose` | Folders where a backticked path may name history, so only links and resources are checked | `docs/wiki/content/changelogs` |
| `--skip` | Generated pages that are never checked | None |

### conflict-markers-check

It reads every file git tracks, code and docs, and fails on a line that starts with `<<<<<<<`, `|||||||` or `>>>>>>>` followed by a space or the end of the line, or is exactly `=======`. A setext heading underlined with seven `=` fails too: write it with `#`. Binary files and links are not read. `make wiki-links-check` runs this gate first, so a project that runs that gate has this one too.

| Flag in `CONFLICT_MARKERS_FLAGS` | What it does | Default |
|---|---|---|
| `--skip <path prefix>` | Leaves out files that hold markers on purpose | None |

### wiki-anchors-check

It reads the built site, so build the VitePress site first (for example `make docs`, if your Makefile defines it). It fails on a `page#fragment` link whose page or heading id does not exist in the built site, reading the ids VitePress emitted and never a computed slug. A link without a `#fragment` is not checked.

| Flag in `WIKI_ANCHORS_FLAGS` | What it does | Default |
|---|---|---|
| `--content` | The folder of source pages | `docs/wiki/content` |
| `--dist` | The built site | `docs/wiki/site/.vitepress/dist` |
| `--skip <prefix,...>` | Source files or folders not read, for pages your build excludes (`srcExclude`) | None |
