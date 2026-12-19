---
title: Doctor project checks
description: Reference for project-level checks in vulcan project doctor covering config, rules, skills, make, adapters, manifest, packages, and style.
difficulty: intermediate
---

# Doctor project checks

These checks verify the tracked contract of your project: configuration, layout, rules, skills, Makefile, adapters, manifests, packages, and shared style.
Back to the [vulcan project doctor overview](../doctor).

### config

Error.
Triggers when `.configs/vulcan.config.mts` is missing, fails to load, has no default export, or fails schema validation.

```text
$ bun node_modules/.bin/vulcan project doctor
  [config] .configs/vulcan.config.mts: .configs/vulcan.config.mts: invalid config
  bogus: Unrecognized key: "bogus"
vulcan project doctor: 1 violation(s)
```

Other failure cases:

- Missing file: reports `no .configs/vulcan.config.mts found in <root>` for `.configs/`. Run `bun node_modules/.bin/vulcan project init`. Other extensions (`.ts`, `.mjs`, `.js`) are not read.
- Load error: reports `<file>: failed to load - ...`. Fix syntax or runtime errors in the file.
- Missing default export: reports `<file>: no default export - write 'export default { ... }'`. Export the config object as default.

### layout

Error.
Triggers when required project files are missing, rule files are gitignored, `AGENTS.md` references `base/rules.md`, or the legacy single-file `.agents/rules.md` exists.

```text
$ bun node_modules/.bin/vulcan project doctor
  [layout] AGENTS.md: missing - run 'bun node_modules/.bin/vulcan project init'
vulcan project doctor: 1 violation(s)
```

Checked conditions:

- Required paths: `AGENTS.md`, `.agents/rules/` (required only when neither `.agents/rules/` nor legacy `.agents/rules.md` exists; `.agents/rules.md` still fails the legacy-file check below), and the configured knowledge bundle root.
- Legacy file: `.agents/rules.md` fails whenever it exists (even alongside `.agents/rules/`). Run `bun node_modules/.bin/vulcan config codemod rules-tree --write`.
- Gitignored rule files: any file under `.agents/rules/` matched by `.gitignore` fails. The message suggests adding `!/<path-prefix>/` (for example, a `build/` ignore rule catches the `build` rule group).
- Stale `AGENTS.md` reference: if `AGENTS.md` contains `base/rules.md`, doctor fails and tells you to point it at `node_modules/@venizia/vulcan/base/rules/` (using the `rules-tree` codemod for table rows and `project sync` for generated blocks).

### rule-ids

Error and warning.
Checks rule references in `.agents/rules/` and legacy rule ID aliases in the config.

```text
$ bun node_modules/.bin/vulcan project doctor
  [rule-ids] .agents/rules: V-Z-99 is not a base rule - give the extension a bare ID
vulcan project doctor: 1 violation(s)
```

- Error (unknown ID): a `V-` reference in `.agents/rules/` that the base does not carry fails.
- Error (missing pack): if the ID belongs to a rule pack you did not enable, the message says `<id> is in the <pack> pack - add '<pack>' to agent.packs in the config`.
- Warning (config aliases): checks `rules`, `agent.digest.oftenDropped`, and `guard.writes.commands` for earlier or aliased rule IDs. An alias still works and warns with the new ID to write. When both the alias and canonical ID (or two aliases for the same canonical ID) appear under `rules`, the earlier one is reported as ignored.

### rule-slots

Error.
Triggers when a base rule slot lacks a choice, receives an invalid option, or `rules` configures a key that is not a slot.

```text
$ bun node_modules/.bin/vulcan project doctor
  [rule-slots] .configs/vulcan.config.mts: V-W02-001 needs a choice: rules: { 'V-W02-001': on-user-word | read-only }
vulcan project doctor: 1 violation(s)
```

- Invalid choice: reports `<id>: '<choice>' is not an option (<options>)`.
- Non-slot key (including bare IDs such as `W-01`): reports `<id> is not a slot - only <slots> take a choice`.

### skills

Error and warning.
Doctor runs three checks under `skills`: shipped-name collisions (error), skill linting (error), and trigger descriptions (warning).

```text
$ bun node_modules/.bin/vulcan project doctor
  [skills] .agents/skills/vulz-docs: 'vulz-docs' is a shipped skill - rename the project skill, for example to 'demo-app-docs'
vulcan project doctor: 1 violation(s)
```

A skill directory under `.agents/skills/` whose name matches a shipped skill reports `is a shipped skill`.
Any other name starting with `vulz-` reports `takes the 'vulz-' prefix of shipped skills`.

Skill linting checks `.agents/skills/` entries and reports missing or broken `SKILL.md` files, directory `SKILL.md`, a non-directory `.agents/skills`, symlink loops, unreadable files, and dead links (dead links into shipped skills suggest running `vulcan project sync` or removing them).

| Rule | Requirement | Fix |
| --- | --- | --- |
| Frontmatter syntax | Valid YAML frontmatter | Fix YAML error at the reported line in `SKILL.md` |
| Name format | Matches `^[a-z0-9-]{1,64}$`; no `claude` or `anthropic` | Update `name` in `SKILL.md` frontmatter |
| Description length | 1 to 1024 characters with no XML tags | Update `description` in frontmatter |
| Body line limit | `SKILL.md` body under 500 lines | Move detail into reference files |
| Contents list | Markdown files over 100 lines need a list in lines 1 to 30 | Add a contents list in the first 30 lines |
| Reference depth | Non-`SKILL.md` files must not link other `.md` files in the same skill | Link every reference directly from `SKILL.md` |
| Flat layout | Skills live directly under `.agents/skills/<name>` | Move nested skill directories up one level |
| Script requirements | Skills with scripts need a requirements section | Add `## Requirements` (or `## Prerequisites`) |

The contents-list check accepts `**Contents**`, `## Contents`, `### Contents`, or an okf generated-contents comment.
The script requirements message names `## Requirements` only, though `## Prerequisites` is also accepted.
The reference-depth message prints `links <target> - link every reference from SKILL.md, one level deep`.

```text
$ bun node_modules/.bin/vulcan project doctor
  [skills] .agents/skills/my-skill: SKILL.md: name 'My Skill' - at most 64 characters of a-z, 0-9 and hyphens, never 'claude' or 'anthropic'
vulcan project doctor: 1 violation(s)
```

Trigger warning: a skill whose description has no `"Use when"` part emits `warning [skills]`, because atlas cannot tell an agent when to load it.

### make

Error.
Triggers when `Makefile` misses the `vulcan.mk` include or any scanned Makefile defines a shipped target name.

```text
$ bun node_modules/.bin/vulcan project doctor
  [make] Makefile: 'okf-check' is a shipped target - give the project target another name
vulcan project doctor: 1 violation(s)
```

This check starts from `Makefile` only (unlike [`prepare`](./runtime-checks#prepare), which also checks `GNUmakefile` and `makefile`) and follows its recursive includes while ignoring paths under `node_modules`.
If the include line is missing, the message tells you to add `-include node_modules/@venizia/vulcan/base/make/vulcan.mk`.

### adapters

Error.
Triggers when generated agent adapter files, settings, or links do not match configuration for your chosen agents.

```text
$ bun node_modules/.bin/vulcan project doctor
  [adapters] CLAUDE.md: not synced yet - run 'bun node_modules/.bin/vulcan project sync' (make vulcan-sync) first
vulcan project doctor: 1 violation(s)
```

- Missing files: prints `not synced yet` once instead of repeating per file.
- Modified files: prints `stale (<status>) - run 'bun node_modules/.bin/vulcan project sync'`.
- Skipped files: prints the skip reason, or notes when a project skill shadows a shipped skill.

### manifest

Error.
Triggers when `.agents/local/vulcan.manifest.json`, `.agents/atlas.manifest.json`, or the temporary data-only copy `.agents/vulcan.manifest.json` is missing or out of date.

The temporary copy `.agents/vulcan.manifest.json` exists for older atlas readers that read a source manifest only at that path.
Run `vulcan project sync` and commit it alongside `.agents/atlas.manifest.json`.

- Non-publishing repo (no `knowledge.atlas.index.keys` and no tracked descriptor): checks only the local manifest. An untracked `.agents/atlas.manifest.json` or `.agents/vulcan.manifest.json` left by an earlier sync fails with `left from an earlier sync: a repository that publishes no package has no descriptor - run 'bun node_modules/.bin/vulcan project sync', which deletes it`.
- Tracked descriptor: makes the repository a source and checks the committed files without asking to untrack them.
- Git status unavailable (not a repo or broken index): treats the descriptor as tracked.

```text
$ bun node_modules/.bin/vulcan project doctor
  [manifest] .agents/atlas.manifest.json: stale against the config, or edited by hand - the manifest is generated, never edit it: edit .configs/vulcan.config.* and run 'bun node_modules/.bin/vulcan project sync' and commit it
vulcan project doctor: 1 violation(s)
```

Missing file messages:

- Committed file: `missing - run 'bun node_modules/.bin/vulcan project sync' and commit it`.
- Local manifest: `missing - run 'bun node_modules/.bin/vulcan project sync'`.
- Temporary copy (`.agents/vulcan.manifest.json`, `CREATED`/`REPLACED` only): appends ` (a temporary copy of the descriptor for atlas of 0.5.0-6 and before, removed in a later release)`.

### changelog-folders

Error.
Triggers when `knowledge.changelogs` contains version folders holding `log.md`, but the installed `@venizia/vulcan` predates `0.4.10-16` and its atlas ignores those folders.

The check is skipped when:

- `knowledge.changelogs` is unset;
- no version folder contains `log.md`;
- `node_modules/@venizia/vulcan/package.json` has no string `version`;
- `@venizia/vulcan` resolves inside the repository outside `node_modules` (a local workspace link).

Version comparison is prerelease-aware; the check fails when `Bun.semver.order(installed, '0.4.10-16') < 0`.

```text
  [changelog-folders] changelogs: holds version folders, but the installed @venizia/vulcan is 0.4.9: its atlas ignores them. Install 0.4.10-16 or later
```

Fix: upgrade `@venizia/vulcan` to `0.4.10-16` or later.

### tags

Error.
Triggers when a git tag matching `knowledge.atlas.tagPattern` names an undeclared package directory.

```text
$ bun node_modules/.bin/vulcan project doctor
  [tags] git tags: tag ghost-v1.0.0 reads as a release of 'ghost', which no package declares - declare it (retired: true if it is gone), add it as an alias, or ignore the tag (knowledge.atlas.ignoreTags)
vulcan project doctor: 1 violation(s)
```

The check is skipped when `knowledge.atlas.tagPattern` has no `<dir>` placeholder or the directory is not a git repository.
Fix by declaring the package under `packages` (use `retired: true` if removed), adding the directory to `aliases`, or adding the tag to `knowledge.atlas.ignoreTags`.

### style

Error, warning, and note.
Checks that packages declare `@venizia/dev-configs`, lint configs build on the shared style, `lint.toml` has no duplicate legacy configs, and the `lint` script hands `lint.toml` to Bun.

Doctor inspects `.configs/linters/lint.toml` and legacy `oxlint|eslint.config.(mts|ts|mjs|js|cjs)` files under `.configs/lints/` at the root, `packages/*`, and configured package paths.

```text
$ bun node_modules/.bin/vulcan project doctor
  [style] package.json: add @venizia/dev-configs as a devDependency - here, or at the root
vulcan project doctor: 1 violation(s)
```

On a prerelease CLI (version containing `-`), the suggested spec is `@venizia/dev-configs@next`.

Error messages:

- Missing dependency with lint configs: `add @venizia/dev-configs as a devDependency - here, or at the root` (or `@next` on prerelease).
- Missing dependency with no lint configs: `add @venizia/dev-configs as a devDependency` (no suffix; or `@next` on prerelease).
- `.toml` config not using shared style: `build on the shared style: name a preset of @venizia/dev-configs in config, or point config at a project file that imports it`.
- Legacy JS/TS config not importing shared style: `build on the shared style: import from @venizia/dev-configs`.

Warnings and notes under `style`:

- Duplicate lint config warning: files under `.configs/lints/` beside `.configs/linters/lint.toml` emit `warning [style]`, saying `bun lint` reads `lint.toml` only.
- Missing or non-standard `lint` script warning: a folder with `.configs/linters/lint.toml` needs `"lint": "bun --config=.configs/linters/lint.toml lint --no-script"`; otherwise doctor emits `warning [style]`. See [`format`](./repo-hygiene-checks#format) for the matching `fmt.toml` checks.
- Legacy layout note: oxlint or ESLint configs without `lint.toml` emit `info [style]` naming `.configs/linters/lint.toml`. See [`format`](./repo-hygiene-checks#format) for the matching `bunfig.toml` note.

### scaffold

Error.
Triggers when a workspaces project has no declared or derivable packages, or `.agents/knowledge/index.md` still holds the `vulcan:scaffold` marker.

```text
$ bun node_modules/.bin/vulcan project doctor
  [scaffold] .agents/knowledge/index.md: still the scaffold - describe the project, then delete the vulcan:scaffold line
vulcan project doctor: 1 violation(s)
```

When workspaces declare no packages and none can be derived, the config file reports `package.json declares workspaces but the config lists no packages and none could be derived - give each workspace member a package.json with a name, or add packages: [{ dir, name, path }] in release order`.

### apps

Error.
Checks that `project.layout` folders match `package.json` workspaces and that every active package lives in a listed layout folder.

Triggers when:

- A `backend`, `frontend`, or `shared` folder in `layout` is missing from `workspaces` (`<folder>/*`, `<folder>/**`, `./` forms, and globs matching a package there all count).
- A package lives outside every listed layout folder.

Folders listed under `project.layout.other` do not need to be workspaces, and packages inside them are allowed.
Projects without `layout` skip this check.
Retired packages are not checked.
Library packages (type `lib`) do not need a layout folder, but a workspace glob must cover their folder.

```text
$ bun node_modules/.bin/vulcan project doctor
  [apps] .configs/vulcan.config.mts: package core-api lives at apps/core-api, outside every layout folder (services, web)
```

### config-defaults

Note.
Reports how many values in `.configs/vulcan.config.mts` repeat the shipped defaults or rule-pack configs.
Run `vulcan config diff` to list them by path, then delete the repeated entries.

### config-order

Note.
Reports top-level keys of `.configs/vulcan.config.mts` that are not in canonical order and names the keys that would move.
Run [`vulcan config format`](/references/commands/config#format) to reorder them.

A config that cannot be ordered because of a spread or computed key emits no note.
If reading or parsing throws an error, doctor emits `info [config-order]` saying `the order of the keys was not checked: ...`.

### config-modules

Warning.
Also printed by `vulcan project sync`.
Guards protect `.configs/vulcan.config.*` and modules under `.configs/` that it imports, and nothing else.

Doctor warns for any value import (`import type` and `export type` are skipped) that escapes protection:

- The config file itself is a symlink pointing outside `.configs/`.
- A module reached outside `.configs/` at any depth via relative import, alias (`tsconfig.json` `paths` or `package.json` `imports`), or symlink.
- A local package (`dependencies`, `devDependencies`, `peerDependencies`, or `optionalDependencies`): workspace member, `file:`, `link:`, or `portal:` dependency (even when not installed).
- An alias pointing into `.configs/` (guards protect the file, but the import should be relative so guards read the same file runtime loads).
- A specifier that resolves to no file or installed package (`unknown`).
- A file that cannot be read or resolved.

`node:` builtins are allowed, and `.js`/`.mjs`/`.cjs` specifiers map to `.ts`/`.mts`/`.cts` source files when present.

Message endings by case:

- `unknown` and `local-package`: `move it under .configs/ so the guard protects it and import it by a relative path`.
- Module or symlinked config outside `.configs/`: `move the file under .configs/ so the guard protects it` (or `move it under .configs/ so the guard protects it`).
- Alias: `import it by a relative path, so the guard reads the same file the runtime loads`.
- Unresolved: `the guard cannot tell where it is`.
- Unreadable: `the guard cannot tell what it imports`.

### config-remove

Warning.
Reports a `remove` entry that matches no item in the merged array (either never present or dropped by shipped layers).
Delete the entry or fix its name; run `vulcan config effective` to inspect the merged arrays.

### workspace-packages

Warning.
Has two forms:

1. **Missing workspace member:** when root `package.json` declares `workspaces` and the config sets an explicit `packages` list, any non-private workspace member not in `packages` (and not covered by a `retired` entry) warns. Add the member or delete `packages` so it is derived. Members with `"private": true` are skipped.

```text
  warning [workspace-packages] .configs/vulcan.config.mts: 2 workspace member(s) of the root package.json are not in packages: @x/okf (packages/okf), @x/site (apps/web/site). Add them, or delete `packages` so it is derived from the workspaces
```

2. **Invalid workspace member:** reports `workspace member(s) cannot be a package and are left out: ...` when a folder is not a valid `dir` (such as `apps/WebApp` or `packages/my_lib`) or `package.json` lacks a valid `name`. This form also runs for derived lists. Rename the folder or package, or write `packages` with the `dir` you want.
