---
title: Doctor project checks
description: Reference for project-level checks in vulcan project doctor covering config, rules, skills, make, adapters, manifest, packages, and style.
difficulty: intermediate
---

# Doctor project checks

Project-level checks verify the tracked contract of your repository. See [vulcan project doctor](../doctor) for CLI usage, exit codes, and run order.

### config

Error. Fails when `.configs/vulcan.config.mts` is missing (other extensions `.ts`/`.mjs`/`.js` are ignored), fails to load, lacks a default export, or fails schema validation. Run `vulcan project init` if missing, or fix the reported key/syntax error.

### layout

Error. Fails when:

- Required paths are missing: `AGENTS.md`, `.agents/rules/` (required only when neither `.agents/rules/` nor `.agents/rules.md` exists), or the configured knowledge bundle root.
- Legacy `.agents/rules.md` exists (even beside `.agents/rules/`). Run `vulcan config codemod rules-tree --write`.
- Any file under `.agents/rules/` is matched by `.gitignore` (add `!/<path-prefix>/`; e.g., `build/` catches the `build` rule group).
- `AGENTS.md` references `base/rules.md` instead of `node_modules/@venizia/vulcan/base/rules/` (fix via `rules-tree` codemod and `project sync`).

### rule-ids

Error and warning.

- **Error (unknown ID):** a `V-` reference in `.agents/rules/` does not exist in base rules. Use a bare ID for project extensions.
- **Error (missing pack):** the ID belongs to an unenabled pack. Add the reported pack to `agent.packs`.
- **Error (file name):** a `.md` file under `.agents/rules/` other than `README.md` is not named after a rule ID, so `project sync` and `doctor` do not read it.
- **Error (ID taken):** two files hold one ID, or a rule lists in `aliases` the ID of another rule, or an alias another rule lists too.
- **Warning (config aliases):** `rules`, `agent.digest.oftenDropped`, or `guard.writes.commands` uses an aliased rule ID. Aliases still work; if both alias and canonical ID appear under `rules`, the earlier one is reported as ignored.

### rule-slots

Error. Fails when a base rule slot has no choice, an invalid option, or `rules` configures a non-slot key (including bare IDs like `W-01`).

### skills

Error and warning. Covers shipped-name collisions (error), skill lint (error), and trigger warnings:

- **Names:** matching a shipped skill or starting with `vulz-` fails. Rename the project skill.
- **Structure:** missing/broken/directory `SKILL.md`, non-directory `.agents/skills`, symlink loops, unreadable files, and dead links fail (dead links into shipped skills suggest `vulcan project sync`).

| Lint rule | Requirement |
| --- | --- |
| Frontmatter syntax | Valid YAML frontmatter |
| Name format | Matches `^[a-z0-9-]{1,64}$`; no `claude` or `anthropic` |
| Description length | 1 to 1024 chars, no XML tags |
| Body line limit | `SKILL.md` body under 500 lines |
| Contents list | `.md` files over 100 lines need a list in lines 1-30 (`**Contents**`, `## Contents`, `### Contents`, or okf generated comment) |
| Reference depth | Non-`SKILL.md` files must not link other `.md` files in the same skill; link from `SKILL.md` |
| Flat layout | Directly under `.agents/skills/<name>` |
| Script requirements | Skills with scripts need `## Requirements` (error message names only this) or `## Prerequisites` |

- **Trigger warning:** a description missing `"Use when"` emits `warning [skills]`, because atlas cannot tell agents when to load it.

### make

Error. Fails if `Makefile` omits `-include node_modules/@venizia/vulcan/base/make/vulcan.mk` or any included Makefile defines a shipped target name. Starts from `Makefile` only (unlike [`prepare`](./runtime-checks#prepare)) and ignores paths under `node_modules`.

### adapters

Error. Fails when generated tool files, settings, or links do not match config for your chosen agents. Missing files print `not synced yet` once; modified files report `stale (<status>)`; skipped files print the skip reason (or note when a project skill shadows a shipped one). Run `vulcan project sync`.

### manifest

Error. Fails when `.agents/local/vulcan.manifest.json`, `.agents/atlas.manifest.json`, or the temporary copy `.agents/vulcan.manifest.json` (for atlas `0.5.0-6` and earlier) is missing or stale.

- Non-publishing repos (no `knowledge.atlas.index.keys` and no tracked descriptor) check only the local manifest and fail on leftover untracked descriptor files.
- A tracked descriptor marks the repo as a source; unavailable git status assumes tracked.
- Never edit generated manifests by hand; run `vulcan project sync` and commit descriptors when publishing.

### changelog-folders

Error. Fails when `knowledge.changelogs` contains version folders with `log.md` and the installed `@venizia/vulcan` predates `0.4.10-16` (prerelease-aware semver check). Skipped when `knowledge.changelogs` is unset, no `log.md` exists, `package.json` lacks a string `version`, or `@venizia/vulcan` is linked outside `node_modules`. Upgrade to `0.4.10-16` or later.

### tags

Error. Fails when a git tag matching `knowledge.atlas.tagPattern` names an undeclared package directory. Skipped if `tagPattern` lacks `<dir>` or outside a git repo. Fix by declaring the package (`retired: true` if removed), adding it to `aliases`, or ignoring it in `knowledge.atlas.ignoreTags`.

### style

Error, warning, and note. Inspects `.configs/linters/lint.toml` and legacy `oxlint|eslint.config.(mts|ts|mjs|js|cjs)` under `.configs/lints/` at root, `packages/*`, and configured package paths.

- **Error:** missing `@venizia/dev-configs` devDependency (`@next` suggested on prerelease CLI), `.toml` not building on a shared preset/file, or legacy JS/TS config not importing `@venizia/dev-configs`.
- **Warning:** legacy `.configs/lints/` files beside `lint.toml` (`bun lint` ignores them), or missing/non-standard `lint` script (expected: `bun --config=.configs/linters/lint.toml lint --no-script`).
- **Note:** legacy lint configs without `lint.toml`.

See [`format`](./repo-hygiene-checks#format) for the matching `fmt.toml` checks.

### scaffold

Error. Fails when root `package.json` declares `workspaces` with no declared or derivable packages, or when `.agents/knowledge/index.md` still holds the `vulcan:scaffold` marker.

### apps

Error. When `project.layout` is set, fails if a `backend`, `frontend`, or `shared` layout folder is missing from `workspaces` (matching `<folder>/*`, `<folder>/**`, `./`, or globs covering a package there), or if an active non-`lib` package lives outside all layout folders. `project.layout.other` folders need not be workspaces. Retired packages are skipped; `lib` packages only need a workspace glob.

### config-defaults

Note. Counts values in `.configs/vulcan.config.mts` that repeat shipped defaults or rule-pack configs. Run `vulcan config diff` to list them and delete duplicates.

### config-order

Note. Reports top-level config keys out of canonical order. Run [`vulcan config format`](/references/commands/config#format). Spreads or computed keys emit no note; parse errors emit an `info [config-order]` note stating order was not checked.

### config-modules

Warning (also printed by `vulcan project sync`). Guards protect only `.configs/vulcan.config.*` and modules under `.configs/` imported by relative path. Warns on value imports (`import type`/`export type` ignored; `node:` builtins allowed; `.js`/`.mjs`/`.cjs` map to `.ts`/`.mts`/`.cts`):

- Symlinked config or module reachable outside `.configs/`.
- Local package (`workspace:`, `file:`, `link:`, `portal:` in any dependency section, even if uninstalled).
- Path/package alias pointing into `.configs/` (use a relative import instead).
- Unresolved (`unknown`) or unreadable module.

### config-remove

Warning. Reports a `remove` entry matching nothing in the merged array. Delete it or inspect merged arrays with `vulcan config effective`.

### workspace-packages

Warning. Two forms:

1. **Missing workspace member:** when root `package.json` declares `workspaces` and config sets explicit `packages`, non-private members missing from `packages` (and not `retired`) warn. Add them or remove `packages` to derive automatically.
2. **Invalid workspace member:** also runs on derived lists when a folder name is not a valid `dir` or `package.json` lacks a valid `name`. Rename or declare `packages` explicitly.

## See also

- [vulcan project doctor](../doctor)
- [Runtime checks](./runtime-checks)
- [Repo hygiene checks](./repo-hygiene-checks)
