---
title: knowledge configuration
description: Reference for knowledge, knowledge.okf, and knowledge.atlas.
difficulty: intermediate
---

# knowledge configuration

The `knowledge` group configures the knowledge bundle, wiki, changelogs, OKF tools, and Atlas indexing. Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## knowledge {#knowledge}

`vulcan project sync` writes these paths to `.agents/local/vulcan.manifest.json`, and in publishing repos also to `.agents/atlas.manifest.json`. Doctor checks `bundle` under `[layout]`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `bundle` | `string` | `'.agents/knowledge'` | OKF bundle folder |
| `wiki` | `string` | unset | Wiki content folder |
| `changelogs` | `string` | unset | Changelog files folder |
| `migrationFrom` | `YYYY-MM-DD` or `X.Y.Z` | unset | Cutover for migration blocks or version folders |
| `codemodCommand` | `string[]` | `['devz', 'codemod']` | Command running migration codemods |
| `datedUntil` | `YYYY-MM-DD` | unset | Last allowed date on a dated changelog file |
| `siteUrl` | `string` | unset | Wiki base URL for `vulcan migrate plan` links |

- `migrationFrom`: `X.Y.Z` skips all dated files as history (except `datedUntil`) and checks version folders; `YYYY-MM-DD` skips earlier dated entries.
- `codemodCommand`: non-empty; each token matches `/^[a-z0-9][a-z0-9._-]*$/i`.
- `siteUrl`: requires `https://` (`http://` allowed only on `localhost`, `*.localhost`, `127.0.0.1`, `[::1]`). Refuses credentials, query strings, fragments, whitespace, control/zero-width/bidi characters, and soft hyphens; strips trailing `/`.

## knowledge.okf

Configures `vulcan okf` ([renderers reference](/references/okf/renderers)). Removed keys `viz` and `sections` are refused; brand moved to `knowledge.okf.brand`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `renderers` | `Array<string \| { id, module?, options? }>` | `[]` | Built-in IDs or custom module paths (`options` defaults to `{}`) |
| `regions` | `Array<{ id, file, renderer }>` | `[]` | Generated markdown blocks (`file` resolves relative to `knowledge.bundle`; `id` uniqueness not enforced; `'contents'` reserved) |
| `coverage` | `Array<{ name, path, exclude?, denylist? }>` | `[]` | Axes scanned for coverage (`name` uniqueness not enforced; `exclude`/`denylist` default `[]`) |
| `denylist` | `string[]` | `[]` | Directory names excluded across every axis |
| `contents.files` | `string[]` | `['AGENTS.md']` | Files or globs (relative to repo root) receiving generated contents tables over 100 lines |
| `brand` | `string` | unscoped root name, uppercased | Brand spelling checked by `okf check --strict` |

When `brand` matches `/^[A-Z]{2,}$/`, `okf check --strict` flags its title-case form in prose (code spans/blocks excluded).

## knowledge.atlas

`vulcan project sync` writes `release: { tagPattern, ignoreTags }` and `sources` to `.agents/local/vulcan.manifest.json`, and in publishing repos also to `.agents/atlas.manifest.json`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `tagPattern` | `string` | `'<dir>-v<version>'` | Release tag template (`<version>` required; `<dir>` optional) |
| `legacyTagPatterns` | `string[]` | unset | Earlier tag templates kept readable as releases |
| `sources` | `Array<object>` | `[]` | External repositories indexed by Atlas |
| `ignoreTags` | `string[]` | unset | Tag globs skipped by checks |
| `index.keys` | `string[]` | `[]` | Ed25519 public keys (strict canonical base64, 32 bytes) for prebuilt indexes |
| `prebuilt` | `boolean` | `true` | `false` disables prebuilt index downloads |
| `limits.download` | `number` | `134217728` (128 MiB) | Max tarball download bytes (`1048576` to `1073741824`) |

- **`tagPattern`:** Allows only `<dir>`, `<version>`, `<issue>`, and `<date>`; `<package>` fails with a message pointing to `<dir>`. When `<dir>` is present, doctor's `[tags]` check fails (exit `1`) on tags matching no declared `dir` or alias; when `<dir>` is omitted, `[tags]` is skipped.
- **`legacyTagPatterns`:** Tried after `tagPattern` by Atlas and changelog checks (never by `[tags]`). Matches only tags whose version starts with a digit, preserving the original tag name.
- **`index.keys`, `prebuilt`, `limits.download`:** Written under `atlas` in the manifest only when set; for `prebuilt`, only `prebuilt: false` is written. See [prebuilt index](/references/atlas/prebuilt-index).

### knowledge.atlas.sources {#knowledge-atlas-sources}

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `name` | `string` | required | Source ID matching `/^[A-Za-z0-9][\w.-]*$/` |
| `repo` | `string` | required | `owner/repo` or `https`/`ssh`/`file` git URL |
| `ref` | `string` | `'develop'` | Branch, tag, or commit reference |
| `pin` | `'installed' \| 'ref'` | `'installed'` | Docs read at newest installed tag or at `ref` |

`repo` and `ref` must not start with `-`. `repo` refuses `http://`, `git://`, and remote-helper URLs (`scheme::`). For full setup, see [atlas sources](/references/atlas/sources).

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    bundle: '.agents/knowledge',
    atlas: {
      tagPattern: 'vulcan-v<version>',
      legacyTagPatterns: ['v<version>'],
      sources: [{ name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' }],
    },
  },
} satisfies VulcanConfigType;
```
