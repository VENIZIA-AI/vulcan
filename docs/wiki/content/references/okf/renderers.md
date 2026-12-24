---
title: okf renderers
description: Configure built-in and custom renderers, managed regions, coverage axes, contents lists, and brand in okf.
---

# okf renderers

Configure generation under `knowledge.okf` in `.configs/vulcan.config.mts`, then run `bun node_modules/.bin/vulcan okf gen`. For config keys and defaults, see [knowledge configuration](/references/configuration/knowledge#knowledge-okf).

## Built-in renderers

| Id | Output | Reads from | Options (`default`) |
|---|---|---|---|
| `source-map` | `reference/source-map.md` | `packages` (else `packages/*`), skips retired, missing `src`, `__tests__`, empty subsystems, `denylist` | `path`, `seeAlso` (`overview/monorepo-layout.md`) |
| `makefile-targets` | `reference/makefile-targets.md` | `make -pRrq` (`make/help.mk` or `##` descriptions); empty without `Makefile` | `path`, `seeAlso` (`process/build-system.md`) |
| `binding-keys` | `reference/binding-keys.md` | DI binding classes in `options.source` (empty if file missing) | `source` (required), `path`, `description`, `seeAlso` (`conventions/binding-key-namespaces.md`) |
| `packages-table` | Region only | Package manifests and directories | None |

`makefile-targets` fails if `make` is missing or errors. `binding-keys` requires the object form `{ id: 'binding-keys', options: { source: '...' } }` or fails with `okf: renderer binding-keys needs options.source`.

Generated pages include `type: Reference`, `generated: { by: process:okf-gen }`, a do-not-edit banner, and `seeAlso` (when the target exists).

## Custom renderers

Register `{ id: 'probe', module: '.agents/okf/probe.ts' }` in `knowledge.okf.renderers` and default-export `defineRenderer(...)` from `@venizia/vulcan/okf`. Only `id` and `collect` are required:

```ts
import { defineRenderer } from '@venizia/vulcan/okf';

export default defineRenderer({
  id: 'probe',
  collect: ({ context }) => {
    return context.source.listDirs({ dir: '.agents' });
  },
  render: ({ context, facts }) => {
    return {
      path: 'reference/probe.md',
      content:
        context.page.header({ title: 'Probe', description: 'Smoke.', resource: '.agents', tags: ['reference'] }) +
        `${facts.length} directories.\n`,
    };
  },
});
```

- `context`: `root`, `bundle`, `options`, `source` (`listDirs`, `sourceFiles`), `page` (`header`, `note`).
- Optional hooks: `render({ context, facts })`, `region({ context, facts })`, `coverage({ facts })`.
- Config `id` must match module `id`; duplicate `id`s fail. Reusing a built-in `id` replaces it and logs a warning to stderr.

## Regions

Each `knowledge.okf.regions` entry takes `id`, `file` (relative to `knowledge.bundle`), and `renderer` (entries missing any string field are dropped silently). An unlisted `renderer` must be a built-in (run with empty options). Missing target files are skipped with a warning.

```md
<!-- okf:generated:<id> start -->
Managed content here.
<!-- okf:generated:<id> end -->
```

Errors: missing, duplicate, or reversed markers; reserved id `'contents'`; or renderer without a `region` method.

## Coverage axes

| Option | Type | Default | Meaning |
|---|---|---|---|
| `name` | `string` | required | Axis name and target concept subfolder |
| `path` | `string` | required | Glob from repository root |
| `exclude` | `string[]` | `[]` | Exclusion globs from repository root |
| `denylist` | `string[]` | `[]` | Directory names dropped from this axis only |

A directory counts as covered when `/<name>/<directory>.md` exists or any concept lists it in `resource:`. An axis matching zero directories fails `okf coverage` and `okf check --strict`.

## Contents lists

`knowledge.okf.contents.files` (default `['AGENTS.md']`) accepts paths or globs from the repo root (missing files are skipped silently). Files over `100` lines with `##` headings get a list after frontmatter and `# ` title; files at or under `100` lines have markers removed. Anchor edge cases vs GitHub: double-backtick padding stays as hyphens, undefined `[text][label]` keeps `text`, and raw tags like `<T>` stay in anchors.

## brand

Defaults to the root `package.json` name without scope or `-workspace`, upper-cased (fallback: directory name). When all-caps and `2+` letters, `okf check --strict` flags title-case spellings and `packages-table` normalizes copied descriptions.

## See also

- [okf](/references/okf/)
- [knowledge configuration](/references/configuration/knowledge#knowledge-okf)
