---
title: make targets
description: The make targets that vulcan.mk adds to a project Makefile, and the three wiki gates with their flags.
---

# make targets

`vulcan.mk` wraps the commands of [vulcan commands](/references/commands/) in `make` targets.
To use these targets, include the makefile in your project `Makefile`:

```text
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
| `wiki-anchors-check`     | Fail when a wiki `#fragment` link has no matching heading; needs a build          |
| `conflict-markers-check` | Fail when a tracked file holds a git conflict marker                              |

## The wiki gates

Three gates keep a VitePress wiki honest.

- `make wiki-links-check`
  - This gate reads every `.md` file under `docs/wiki/content` and `.agents/knowledge`.
  - Three kinds of references must each be tracked by git:
    - A GitHub link into your repository (`<owner>/<name>/blob/main/<path>` or `tree/main/<path>`).
    - A backticked path under a source folder.
    - A concept's `resource:`.
  - The source folders are the folders of the config `layout` (`backend`, `frontend`, `shared`, `other`) plus `docs/`, `scripts/` and `.agents/`.
  - With no `layout` they are `packages/`, `examples/`, `scripts/`, `docs/` and `.agents/`.
  - A gitignored file is not on GitHub.
  - Set `WIKI_REPO` (`owner/name`) in your Makefile before the include. Without it the gate refuses to run.
  - `WIKI_LINKS_FLAGS` takes:
    - `--dirs` (the folders to walk).
    - `--skip-prose` (folders where a backticked path may name history or a file of another project, so only links and resources are checked; the changelogs by default).
    - `--skip` (generated pages that are never checked).
- `make conflict-markers-check`
  - This gate reads every file git tracks, code and docs.
  - It fails on a line that starts with `<<<<<<<`, `|||||||` or `>>>>>>>`, or is exactly `=======`.
  - So a setext heading underlined with exactly seven `=` fails too: write it with `#`.
  - Binary files and links are not read.
  - `make wiki-links-check` runs it first. So a project that runs that gate has this one too.
  - `CONFLICT_MARKERS_FLAGS='--skip <path prefix>'` leaves out files that hold markers on purpose.
- `make wiki-anchors-check`
  - This gate reads the built site. Run `make docs` first.
  - It fails on a link to a heading, or to a page, that does not exist.
  - It reads the ids VitePress emitted, never a computed slug.
  - `WIKI_ANCHORS_FLAGS` takes `--content`, `--dist` and `--skip <prefix,...>`: source files or folders that are not read, for pages your build excludes (VitePress `srcExclude`), spelled as `--content` is.

