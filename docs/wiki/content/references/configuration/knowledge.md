---
title: knowledge configuration
description: Reference for knowledge, knowledge.okf, and knowledge.atlas.
difficulty: intermediate
---

# knowledge configuration

The `knowledge` group configures the knowledge bundle, wiki, changelogs, OKF tools, and Atlas indexing.
Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## knowledge

`knowledge` sets project paths for knowledge bundles and docs. `vulcan project sync` writes these paths to `.agents/local/vulcan.manifest.json`, and in publishing repositories also to `.agents/atlas.manifest.json`.

`vulcan project doctor` checks that `bundle` exists under `[layout]`. Atlas reads `bundle`, `wiki`, and `changelogs` from the manifest.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `bundle` | `string` | `'.agents/knowledge'` | Open Knowledge Format bundle folder |
| `wiki` | `string` | `undefined` | Documentation wiki content folder |
| `changelogs` | `string` | `undefined` | Changelog files folder |
| `migrationFrom` | `string` (`YYYY-MM-DD` or `X.Y.Z`) | `undefined` | Cutover for migration blocks or version folders |
| `codemodCommand` | `string[]` | `['devz', 'codemod']` | Command that runs project migration codemods |
| `datedUntil` | `string` (`YYYY-MM-DD`) | `undefined` | Last allowed date on a dated changelog file |
| `siteUrl` | `string` | `undefined` | Project wiki URL for `vulcan migrate plan` links |

- `migrationFrom`: with a version (`X.Y.Z`), all dated files are skipped as history (except `datedUntil` checks) and version folders are checked by `vulcan check changelog`. With a date (`YYYY-MM-DD`), dated entries earlier than `migrationFrom` are skipped (except `datedUntil` checks).
- `codemodCommand`: requires at least 1 entry. Each entry must match `/^[a-z0-9][a-z0-9._-]*$/i`.
- `siteUrl`: must use `https://` (`http://` is allowed on loopback hosts: `localhost`, `*.localhost`, `127.0.0.1`, and `[::1]`). Credentials, query strings, fragments, whitespace, control characters, soft hyphens, zero-width marks, and bidirectional marks are refused, and trailing `/` characters are stripped.

Example `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    bundle: '.agents/knowledge',
    wiki: 'docs/wiki/content',
    changelogs: 'docs/wiki/content/changelogs',
  },
} satisfies VulcanConfigType;
```

## knowledge.okf

`knowledge.okf` configures renderers, regions, coverage tracking, and the brand spelling for `vulcan okf` commands.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `renderers` | `Array<string \| object>` | `[]` | Built-in renderer IDs or custom modules |
| `regions` | `Array<object>` | `[]` | Targets for generated markdown blocks |
| `coverage` | `Array<object>` | `[]` | Directory axes checked for coverage |
| `denylist` | `string[]` | `[]` | Directory names excluded across every axis |
| `contents` | `object` | `{ files: ['AGENTS.md'] }` | Files receiving generated contents tables over 100 lines |
| `brand` | `string` | unscoped root name, uppercase | Project name spelling for `okf check --strict` |

Removed keys `knowledge.okf.viz` and `knowledge.okf.sections` are refused on config load. Delete them; the brand setting now lives at `knowledge.okf.brand`.

### knowledge.okf.renderers

Each entry is a string ID or an object:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `id` | `string` | required | Built-in renderer name or custom ID |
| `module` | `string` | `undefined` | Module path exporting the custom renderer |
| `options` | `Record<string, unknown>` | `{}` | Options passed to the renderer function |

### knowledge.okf.regions

Each region binds a generated markdown block to a renderer:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `id` | `string` | required | Region identifier (uniqueness is not enforced; `'contents'` is reserved) |
| `file` | `string` | required | Target file path relative to repo root |
| `renderer` | `string` | required | Renderer identifier that generates the block |

### knowledge.okf.coverage

Each entry defines a directory axis checked for concept coverage:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `name` | `string` | required | Name for the coverage axis (uniqueness is not enforced) |
| `path` | `string` | required | Directory path or pattern to scan |
| `exclude` | `string[]` | `[]` | Root-relative globs excluded from this axis |
| `denylist` | `string[]` | `[]` | Directory names excluded from this axis only |

### knowledge.okf.contents

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `files` | `string[]` | `['AGENTS.md']` | Files or globs receiving generated tables |

### knowledge.okf.brand

When `brand` is 2 or more ASCII uppercase letters (`/^[A-Z]{2,}$/`, for example `VULCAN`), `okf check --strict` flags its title-case spelling (`Vulcan`) in prose (code spans and blocks are stripped). When unset, it derives from the root `package.json` name (or the root directory name if absent or unnamed), strips any leading `@scope/` and trailing `-workspace`, and upper-cases the result.

Example `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    okf: {
      renderers: ['source-map', { id: 'custom-docs', module: '.agents/okf/custom.ts' }],
      regions: [
        { id: 'packages-table', file: 'overview/monorepo-layout.md', renderer: 'packages-table' },
      ],
      coverage: [{ name: 'packages', path: 'packages/*' }],
    },
  },
} satisfies VulcanConfigType;
```

For built-in options and custom generators, see the [renderers reference](/references/okf/renderers).

## knowledge.atlas

`knowledge.atlas` configures release tags, external sources, index signing keys, and download limits. `vulcan project sync` writes `release: { tagPattern, ignoreTags }` and `sources` to `.agents/local/vulcan.manifest.json`, and in publishing repositories also to `.agents/atlas.manifest.json`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `tagPattern` | `string` | `'<dir>-v<version>'` | Tag template with `<version>` and optional `<dir>` |
| `legacyTagPatterns` | `string[]` | `undefined` | Earlier tag templates ([details](#knowledge-atlas-legacytagpatterns)) |
| `sources` | `Array<object>` | `[]` | External repositories indexed by Atlas |
| `ignoreTags` | `string[]` | `undefined` | Glob patterns of git tags skipped by checks |
| `index.keys` | `string[]` | `[]` | Public keys allowed to sign a prebuilt index |
| `prebuilt` | `boolean` | `true` | `false` disables prebuilt index downloads |
| `limits.download` | `number` | `134217728` (128 MiB) | Maximum bytes read from one downloaded tarball |

- `tagPattern`: allows only `<dir>`, `<version>`, `<issue>`, and `<date>`. Any other `<word>` is refused.
- `index.keys`: each entry must be the strict canonical base64 encoding of 32 bytes, matching `vulcan atlas index keygen`.
- `limits.download`: integer from `1048576` (1 MiB) to `1073741824` (1 GiB). Applies to GitHub source tarballs and npm declaration tarballs; larger downloads are refused.

### knowledge.atlas.legacyTagPatterns

After renaming release tags, `legacyTagPatterns` keeps older tags readable as releases. Atlas and the changelog check try `tagPattern` first, then each legacy template. A tag matched by `tagPattern` is not checked against legacy templates.

A legacy template matches only tags whose version starts with a digit. This prevents `v<version>` from reading `vulcan-v0.4.8` as `ulcan-v0.4.8`.

A release read via a legacy template keeps its original tag name. Unlike `ignoreTags`, matched tags count as releases. The `[tags]` doctor check reads `tagPattern` only.

Example `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    atlas: {
      tagPattern: 'vulcan-v<version>',
      legacyTagPatterns: ['v<version>'],
    },
  },
} satisfies VulcanConfigType;
```

### knowledge.atlas.index and prebuilt

`index.keys`, `prebuilt`, and `limits.download` are written to the manifest under `atlas: { index: { keys }, prebuilt, limits: { download } }` only when set — for `prebuilt`, only `prebuilt: false` is written (explicit `true` is omitted, and Atlas allows downloads by default unless `prebuilt === false`). Atlas reads `limits.download` from that block.

An invalid base64 key fails when the config loads. Listing keys lets consumers trust the signed prebuilt index published by CI; replace the list to rotate keys. See [the prebuilt index](/references/atlas/prebuilt-index).

### knowledge.atlas.tagPattern and the tags check

`tagPattern` must include `<version>`. `<dir>` is optional; leave it out for a single release train such as `v<version>`. Using `<package>` fails with a message instructing you to use `<dir>`.

`vulcan project doctor` skips `[tags]` when `tagPattern` omits `<dir>`. Otherwise, `[tags]` flags any parsed tag naming a package that no `packages` entry declares by `dir` or alias:

```text
$ bun node_modules/.bin/vulcan project doctor
  [tags] git tags: tag ghost-v1.0.0 reads as a release of 'ghost', which no package declares - declare it (retired: true if it is gone), add it as an alias, or ignore the tag (knowledge.atlas.ignoreTags)
vulcan project doctor: 1 violation(s)
```

The command exits with code `1`.

### knowledge.atlas.sources

External repositories indexed by Atlas:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `name` | `string` | required | Source ID matching `/^[A-Za-z0-9][\w.-]*$/` |
| `repo` | `string` | required | `owner/repo` or git URL (`https` or `ssh`) |
| `ref` | `string` | `'develop'` | Branch, tag, or commit reference |
| `pin` | `'installed' \| 'ref'` | `'installed'` | Read docs at installed tag or at `ref` |

- `repo` and `ref` must not start with `-`.
- `repo` also refuses `http://`, `git://`, and remote-helper URLs (`scheme::`).
- `installed` reads docs at the release tag of the newest installed package; `ref` always reads at `ref`. See [Which version of the docs](/references/atlas/sources#which-version-of-the-docs).

Example `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    atlas: {
      tagPattern: '<dir>-v<version>',
      sources: [{ name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' }],
      ignoreTags: ['legacy-*'],
    },
  },
} satisfies VulcanConfigType;
```

For full source setup, see the [atlas sources reference](/references/atlas/sources).
