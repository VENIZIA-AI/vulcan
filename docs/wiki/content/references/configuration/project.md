---
title: project configuration
description: Reference for project.name, project.key, project.layout, project.presets, and project.packages.
difficulty: intermediate
---

# project configuration

The `project` group identifies the repository, its flow key, layout folders, recorded presets, and monorepo packages. Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## project.name

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `name` | `string` | root package name | Project ID in `.agents/atlas.manifest.json`, Atlas results, and `<name>-atlas` |

When omitted, uses the root `package.json` name without `@scope/` and `-workspace`, else the lowercased root directory name. Must match `/^[a-z0-9][a-z0-9-]*$/`.

## project.key

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `key` | `string` | unset | Flow ID prefix (`VULZ-<key>-<number>`) matching `/^[A-Z0-9]{2,8}$/` |

Set once at project start (`vulcan project init` writes it from `--key`, a prompt, or the project name). Doctor warns when the event log is on and `key` is missing.

## project.layout {#project-layout}

Records app folders written by `vulcan project init` and `vulcan package add`. Strict object; unknown keys fail validation.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `backend` | `string \| string[]` | unset | Backend app folder(s) |
| `frontend` | `string \| string[]` | unset | Frontend app folder(s) |
| `shared` | `string \| string[]` | unset | Shared code folder(s) |
| `other` | `string \| string[]` | unset | Unmanaged folders (docs, third-party code, tests) |

Every folder path must follow one rule (also used by `vulcan package add` and [`common.local.tmp`](/references/configuration/common#common-local)):

- 1 to 4 `/`-joined segments matching `/^[a-z0-9][a-z0-9-]*$/`
- No `..`, `.`, leading/trailing `/`, `\`, empty segment, or `node_modules`
- Unique within and across keys, with no nesting (`frontends` and `frontends/apps` cannot coexist); overlap checks run only on syntactically valid folders

Packages in `other` pass doctor's [`apps`](/references/commands/doctor/project-checks#apps) check and are never targeted by `vulcan package add`. Every `backend`, `frontend`, and `shared` folder must be a workspace, and every package must live in a listed folder.

## project.presets

Records each `--preset` once so agents can reproduce `vulcan package add`:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `spec` | `string` | required | Exact `--preset` value (non-empty; format and uniqueness not enforced) |
| `side` | `'backend' \| 'frontend'` | required | Side of the preset's app kind (`shared` keeps the app kind's side) |
| `summary` | `string` | required | One-sentence app kind summary |
| `lib` | `string` | unset | Lib kind summary |
| `shared` | `string` | unset | Shared kind summary |

Lives in the `vulcan:apps` block (`presets: apps.presets`). `vulcan package add` refuses a block missing `presets`. `vulcan project sync` writes `layout` and `presets` to `.agents/local/vulcan.manifest.json`.

## project.packages {#project-packages}

Lists monorepo packages in release order. When omitted (or `undefined`), VULCAN derives it from root `package.json` `workspaces` (array or `{ packages }` object).

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `dir` | `string` | required | Unique key matching `/^[a-z0-9][a-z0-9.-]*$/` (not necessarily folder name) |
| `name` | `string` | required | Lowercase npm name (`a-z`, digits, `. _ ~ -`), optional `@scope/`, max 214 chars |
| `path` | `string` | `packages/<dir>` | Repo-relative package folder |
| `aliases` | `string[]` | `[]` | Extra `<dir>` names accepted in release tags |
| `retired` | `boolean` | `false` | Keeps historical releases readable; allows `path` reuse |
| `type` | `'app' \| 'lib'` | unset | Managed by `vulcan package add --lib` / `--shared`; do not set by hand |
| `presetType` | `'lib' \| 'shared'` | unset | Managed preset kind for `type: 'lib'` (unset means `'lib'`) |

Derivation rules when omitted:

- Entries are `{ dir, name, path }` ordered by path, with `dir` = `path` with `/` replaced by `-`.
- Patterns run in order; `!pattern` excludes earlier matches.
- In git repos, only members with a tracked `package.json` count; outside git, walks folders skipping `node_modules` and dot folders.
- Root-escaping patterns or duplicate `dir`/`name` fail config load. Members with invalid names or incompatible folder paths are skipped and reported by doctor.

Validation and behavior:

- `dir` and `name` must be globally unique; `path` must be unique among active entries (`retired: false`). `name` disallows leading `.` or `_` (at start or after `@scope/`).
- Writing `packages` (even `[]`) disables derivation; doctor warns about unlisted workspace members and reports `[scaffold]` if `workspaces` is set with no packages.
- Write `packages` explicitly before your first release if tagging per package (`<dir>-v<version>` uses `dir`).
- The schema is strict. An older VULCAN cannot read `presetType` or `presets[].shared`. Upgrade the project's VULCAN before you record a shared package.

`vulcan project sync` writes `packages` to `.agents/local/vulcan.manifest.json`, and in publishing repos also to `.agents/atlas.manifest.json`.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    name: 'shop-service',
    key: 'ACME',
    layout: { backend: 'services', other: ['docs'] },
    packages: [
      { dir: 'core', name: '@acme/core' },
      { dir: 'server', name: '@acme/server', path: 'services/server', aliases: ['api'] },
    ],
  },
} satisfies VulcanConfigType;
```
