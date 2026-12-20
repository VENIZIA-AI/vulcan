---
title: okf renderers
description: Configure built-in and custom renderers, managed regions, coverage axes, contents lists, and brand in okf.
---

# okf renderers

Configure generation under `knowledge.okf` in `.configs/vulcan.config.mts`, then run `bun node_modules/.bin/vulcan okf gen`.

| Option | Type | Default | Meaning |
|---|---|---|---|
| `renderers` | `Array<string \| object>` | `[]` | Built-in IDs or `{ id, module, options }` objects |
| `regions` | `Array<object>` | `[]` | `{ id, file, renderer }` entries for managed blocks |
| `coverage` | `Array<object>` | `[]` | Directory axes checked for concept coverage |
| `denylist` | `string[]` | `[]` | Directory names dropped across all coverage axes |
| `contents` | `object` | `{ files: ['AGENTS.md'] }` | Files/globs getting a table of contents over 100 lines |
| `brand` | `string` | root package name, unscoped, upper-cased | Canonical brand spelling |

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    okf: {
      renderers: ['source-map', 'makefile-targets'],
      regions: [{ id: 'packages-table', file: 'overview/repository-layout.md', renderer: 'packages-table' }],
      coverage: [{ name: 'packages', path: 'packages/*' }],
    },
  },
} satisfies VulcanConfigType;
```

## Built-in renderers

| Id | Output | Reads from | Options (defaults) |
|---|---|---|---|
| `source-map` | `reference/source-map.md` | `project.packages` (else `packages/*`), skips retired, missing `src`, `__tests__`, empty subsystems, `denylist` | `path`, `seeAlso` (`overview/monorepo-layout.md`) |
| `makefile-targets` | `reference/makefile-targets.md` | `make -pRrq` (descriptions from `make/help.mk` or `##`); empty if no `Makefile` | `path`, `seeAlso` (`process/build-system.md`) |
| `binding-keys` | `reference/binding-keys.md` | DI binding classes in `options.source` (required; empty if file missing) | `source` (required), `path`, `description`, `seeAlso` (`conventions/binding-key-namespaces.md`) |
| `packages-table` | Region only | Package manifests and directories (links each to its concept) | None |

`makefile-targets` fails with `okf: make is not on PATH` or `okf: make failed: ...` when make is missing or fails. `binding-keys` without `options.source` fails with `okf: renderer binding-keys needs options.source`; its default `description` is `Every dependency-injection binding key declared in the kernel (generated).` It requires the object form:

```ts
{ id: 'binding-keys', options: { source: 'packages/kernel/src/keys.ts' } }
```

Generated pages begin with `type: Reference` frontmatter (`generated: { by: process:okf-gen }`) and `> Generated from source - do not edit; run \`make okf-gen\`.`, plus `seeAlso` (default target shown above when it exists in the bundle).

## Your own renderer

Register `{ id: 'probe', module: '.agents/okf/probe.ts' }` in `knowledge.okf.renderers` and default-export `defineRenderer(...)` from `@venizia/vulcan/okf`. Only `id` and `collect` are required; `render`, `region`, and `coverage` are optional:

```ts
import { defineRenderer } from '@venizia/vulcan/okf';

export default defineRenderer({
  id: 'probe',
  collect: ({ context }) => context.source.listDirs({ dir: '.agents' }),
  render: ({ context, facts }) => ({
    path: 'reference/probe.md',
    content:
      context.page.header({ title: 'Probe', description: 'Smoke.', resource: '.agents', tags: ['reference'] }) +
      `${facts.length} directories.\n`,
  }),
});
```

- `context`: `root`, `bundle`, `options`, `source` (`listDirs`, `sourceFiles`), `page` (`header`, `note`).
- Hooks: `collect({ context })`, `render({ context, facts })`, `region({ context, facts })`, `coverage({ facts }) => { name, count }`.
- Module `id` must match config `id`; duplicate `id`s error. Using a built-in `id` replaces it and logs `okf: module '<id>' replaces the built-in renderer`.

## Regions

Each `knowledge.okf.regions` entry takes `id`, `file` (relative to bundle), and `renderer` (required; omitted entries are dropped silently). An unlisted `renderer` must be a built-in (runs with empty options). Missing target files are skipped (`gen: skipped region '<id>' - <file> does not exist yet`).

```md
<!-- okf:generated:<id> start -->
Managed content here.
<!-- okf:generated:<id> end -->
```

Errors: missing markers, duplicate start/end marker, reversed markers, reserved id `'contents'`, or renderer with no `region` method (`okf: region '<id>' names renderer '<renderer>', which renders no region`).

## Coverage axes

| Option | Type | Default | Meaning |
|---|---|---|---|
| `name` | `string` | none | Axis name and target concept subfolder |
| `path` | `string` | none | Glob from repository root |
| `exclude` | `string[]` | `[]` | Exclusion globs from repository root |
| `denylist` | `string[]` | `[]` | Directory base names dropped from this axis only |

A directory is covered when `/<name>/<directory>.md` exists or any concept declares it in frontmatter `resource:`. An axis matching zero directories (or emptied by `exclude`/`denylist`) fails `okf coverage` and `okf check --strict`.

## Contents lists

`knowledge.okf.contents.files` (default `['AGENTS.md']`) accepts exact paths or globs (`* ? [ ] { }`) from repo root; missing files are skipped silently. Files over 100 lines (`wc -l`) with `##` headings receive a list right after frontmatter and `# ` title; files at or under 100 lines have existing markers removed. Blank-line formatting differences are ignored.

Known anchor limits vs GitHub: double-backtick padding stays as hyphens; undefined `[text][label]` keeps only `text`; raw tags like `<T>` stay in the anchor.

## brand

Set `knowledge.okf.brand` (default: root `package.json` name without scope or `-workspace`, upper-cased; fallback: directory name). When all-caps and 2+ letters, `okf check --strict` flags title-case spellings and `packages-table` normalizes copied descriptions.

## See also

- [okf](/references/okf/)
- [Configuration](/references/configuration/)
