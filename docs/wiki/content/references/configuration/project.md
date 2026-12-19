---
title: project configuration
description: Reference for project.name, project.key, project.layout, project.presets, and project.packages.
difficulty: intermediate
---

# project configuration

The `project` group identifies the repository, its flow key, its app layout folders, the presets it uses, and its monorepo packages.
Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## project.name

The `name` property assigns the project identifier written to `.agents/atlas.manifest.json`.
It appears as the `source` of every atlas result and names the server `<name>-atlas`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `name` | `string` | root package name | Project identifier for the manifest and atlas results |

When you omit `name`, VULCAN uses the root `package.json` name without scope and without `-workspace`.
When `package.json` has no name, VULCAN uses the root directory name, lower-cased.
The value must match `/^[a-z0-9][a-z0-9-]*$/` (lowercase letters, digits, and hyphens, starting with a letter or digit).

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    name: 'shop-service',
  },
} satisfies VulcanConfigType;
```

## project.key

The `key` property sets the prefix for flow IDs: `VULZ-<key>-<number>`, such as `VULZ-ACME-15`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `key` | `string` | unset | Flow key prefix matching `/^[A-Z0-9]{2,8}$/` |

Set `key` once when the project starts.
`vulcan project init` writes it from `--key`, a terminal prompt, or the project name.
The event log and board read it from the manifest.
`vulcan project doctor` warns when the event log is enabled and `key` is missing.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    key: 'ACME',
  },
} satisfies VulcanConfigType;
```

## project.layout

The `layout` object records the folders that hold your apps.
`vulcan project init` and `vulcan package add` write it from the names you supply; you can also edit it by hand.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `backend` | `string` or `string[]` | unset | Folder or folders for backend apps |
| `frontend` | `string` or `string[]` | unset | Folder or folders for frontend apps |
| `shared` | `string` or `string[]` | unset | Folder or folders for code shared between apps |
| `other` | `string` or `string[]` | unset | Folders the layout does not manage (docs, third-party code, tests) |

Each value is a folder path or a non-empty list of paths. The object is strict, so unknown keys fail validation.
Every folder path follows one rule across both the schema and `vulcan package add`:

- 1 to 4 segments joined by `/`, each matching `/^[a-z0-9][a-z0-9-]*$/` (for example `frontends/apps`).
- No `..`, no `.`, no leading or trailing `/`, no backslash, no empty segment, and no `node_modules`.
- Unique within each key and across all four keys, with no folder nested inside another (`frontends` and `frontends/apps` cannot both appear). Overlap checks run only on folders that pass the segment rules above.

A package inside `other` passes [`doctor`](/references/commands/doctor/project-checks#apps) and is never targeted by `vulcan package add`.
A package outside every listed folder is still reported.
`vulcan project doctor` runs the [`apps`](/references/commands/doctor/project-checks#apps) check against `layout`: every `backend`, `frontend`, and `shared` folder must be a workspace, and every package must live in a listed folder.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    layout: {
      backend: 'backends',
      frontend: ['frontends/apps', 'frontends/guests', 'frontends/public'],
      shared: 'frontends/kits',
      other: ['frontends/tools', 'third-parties', 'docs', 'qc'],
    },
  },
} satisfies VulcanConfigType;
```

## project.presets

`vulcan project init --preset` and `vulcan package add --preset` record the preset each app came from so agents can reproduce the command.
Each preset is recorded once regardless of how many apps it creates.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `spec` | `string` | required | Exact value passed to `--preset` (non-empty; format and uniqueness are not enforced by the schema) |
| `side` | `'backend'` or `'frontend'` | required | Side of the preset's app kind |
| `summary` | `string` | required | One-sentence summary of the app kind |
| `lib` | `string` | unset | Summary of the lib kind, when the preset supports libraries |
| `shared` | `string` | unset | Summary of the shared kind, when the preset supports shared packages |

The shared kind has no side of its own: `side` remains the app kind's side.
The entries live in the `vulcan:apps` block managed by `init` and `add`, and the config reads them with `presets: apps.presets`.
`vulcan package add` refuses a block missing the `presets` list.
`vulcan project sync` writes `layout` and `presets` into `.agents/local/vulcan.manifest.json` for atlas.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    layout: { backend: 'services' },
    presets: [{ spec: 'ignis', side: 'backend', summary: 'An IGNIS API on Bun.' }],
  },
} satisfies VulcanConfigType;
```

## project.packages

The `packages` array lists monorepo packages in release order.
When you omit `packages` (or set it to `undefined`), VULCAN derives it from the root `package.json` `workspaces` (array or `{ packages }` object) and each member's `package.json`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `dir` | `string` | required | Unique package key (not necessarily folder name); matches `/^[a-z0-9][a-z0-9.-]*$/` |
| `name` | `string` | required | Lowercase npm package name, optional `@scope/`, max 214 chars |
| `path` | `string` | `packages/<dir>` | Package folder relative to the repository root |
| `aliases` | `string[]` | `[]` | Extra names accepted as `<dir>` in a release tag |
| `retired` | `boolean` | `false` | Marks a retired package so historical releases stay readable |
| `type` | `'app'` or `'lib'` | unset | Set to `'lib'` by `vulcan package add --lib` or `--shared`; unset for apps |
| `presetType` | `'lib'` or `'shared'` | unset | Preset kind for a `type: 'lib'` package; unset means `'lib'` |

Derivation rules when `packages` is omitted:

- Each derived entry is `{ dir, name, path }`, where `dir` is `path` with `/` replaced by `-`, ordered by path.
- Patterns run in order; a `!pattern` excludes earlier matches.
- In a git repository, only members with a tracked `package.json` count (`git add` new members first).
- Outside git, folders are scanned without entering `node_modules` or dot folders.
- A pattern escaping the root, or two members yielding the same `dir` or `name`, fails loading with an error.
- Members with an invalid `name` or a folder incompatible with `dir` (uppercase, underscore, leading `.` or `-`) are skipped and reported by `vulcan project doctor`.

Validation rules on written entries:

- `dir` disallows a leading `.` or `-` (must start with a lowercase letter or digit).
- `name` is lowercase (`a-z`, digits, `. _ ~ -`) and disallows a leading `.` or `_` (both at the start and right after `@scope/`).
- `dir` and `name` must be unique across all entries.
- `path` (defaulting to `packages/<dir>`) must be unique across active entries (`retired: false`).

If you tag per package, write `packages` explicitly before the first release: the default `tagPattern` (`<dir>-v<version>`) uses `dir` as the tag prefix.
Writing `packages` (even as `[]`) overrides derivation completely; `vulcan project doctor` warns about workspace members absent from a written list.
`vulcan package add` writes `type` and `presetType` automatically; do not set them by hand.
The schema is strict. A VULCAN that does not know `presetType` and the `shared` summary cannot read a config that holds them. Upgrade the project's VULCAN before you record a shared package.

`vulcan project sync` writes `packages` into `.agents/local/vulcan.manifest.json`, and into `.agents/atlas.manifest.json` in repositories that publish.
`vulcan project doctor` reports `[scaffold]` if `workspaces` is declared while `packages` is empty with nothing derived, and runs `[tags]` against package dirs and aliases.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    packages: [
      { dir: 'core', name: '@venizia/core' },
      { dir: 'server', name: '@venizia/server', path: 'services/server', aliases: ['api'] },
      { dir: 'legacy-worker', name: '@venizia/worker', retired: true },
    ],
  },
} satisfies VulcanConfigType;
```
