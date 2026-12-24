---
title: atlas sources
description: Configure external repository sources, version pinning, caches, prebuilt indexes, and authentication for atlas.
---

# atlas sources

Declare external repositories under `knowledge.atlas.sources` in `.configs/vulcan.config.mts`, then run `bun node_modules/.bin/vulcan project sync`. For full config validation rules, see [knowledge configuration](/references/configuration/knowledge#knowledge-atlas-sources).

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    atlas: {
      sources: [{ name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' }],
    },
  },
} satisfies VulcanConfigType;
```

| Field | Default | Meaning |
|---|---|---|
| `name` | required | Source ID (`/^[A-Za-z0-9][\w.-]*$/`) |
| `repo` | required | `owner/repo` or `https`/`ssh`/`file` git URL |
| `ref` | `'develop'` | Branch, tag, or commit reference |
| `pin` | `'installed'` | Read docs at newest installed tag (`'installed'`) or at `ref` (`'ref'`) |

## Security and limits

Every git call runs with `GIT_ALLOW_PROTOCOL=https:ssh:file` and `GIT_TERMINAL_PROMPT=0` (never prompts for credentials).
Clear-text `http://` and `git://` URLs and command-executing helpers (`ext::`, `fd::`, any `scheme::`) are refused before git runs.
GitHub tarballs and npm declaration downloads are capped at `knowledge.atlas.limits.download` (`1 MiB` to `1 GiB`, default `128 MiB`).
Remote ref advertisements are capped at `16 MiB` (not configurable).

## Which version of the docs

With `pin: 'installed'` (default), atlas resolves `ref` to read the manifest and release table, checks installed `node_modules/<pkg>/package.json` versions (root and monorepo apps), and pulls the newest installed release tag built from `tagPattern`. `version` and `changes` still read `ref` so newer releases stay visible.

atlas falls back to `ref` and notes why in `instructions` when:

| Case | Reason shown |
|---|---|
| No source package installed | `none of its packages is installed here` |
| `file:` or workspace link | `<name> is linked (a file: or workspace package), not a release` |
| Unreleased version | `no release of <name> <version> is recorded` |
| Unreadable release table | `no release table to read the installed version from` |
| `tagPattern` mismatch | `tagPattern <pattern> cannot name the tag of <name> <version>` |
| Tag fetch failed | `could not read <tag>: ...` |
| `pin: 'ref'` | `pin is ref` |

A running server re-checks sources periodically; see [Staying current](/references/atlas/server#staying-current-while-the-server-runs).

## Fetching and cache

- **With git:** partial clone with sparse checkout under `.agents/local/cache/atlas/v1/` (override with `--cache-dir`). Nothing is written to home or config folders.
- **Without git (tarball fallback):** GitHub `owner/repo` only. Has no git history, so `version` and package `changes` fail with `no release history: <name> was fetched without git` (date-window `changes` still works).

Indexes build once per commit SHA with a `format` file; old-format indexes rebuild on the next online start.
The cache keeps the newest `3` commits per source and the commit of each of the newest `5` refs served.
When offline, atlas serves only the last current-format cache for that exact ref (never another ref) and warns `OFFLINE`.
A cache missing changelog entries when its commit has some is skipped and re-pulled.

## Prebuilt index

For a GitHub `owner/repo` read with git whose manifest lists `knowledge.atlas.index.keys` (unless `--no-prebuilt` or `prebuilt: false`), atlas downloads `<sha>.atlas.json` and `<sha>.atlas.gz` from release `atlas-index` using `GITHUB_TOKEN` (else `gh auth token`).
The token is sent only to the GitHub API host, never to redirected asset storage; atlas uses the API asset URL, not `browser_download_url`.

For the verification order, format, limits, and CI publishing, see [the prebuilt index](/references/atlas/prebuilt-index). Any failure logs `[prebuilt] ... reason: <reason>` to stderr and builds locally:

| Reason | Meaning |
|---|---|
| `no-release` / `no-pair` | Release `atlas-index` or commit pair is missing |
| `unreachable` / `foreign-url` | Request failed, or asset URL pointed outside the API host |
| `malformed` / `signature` | Bad envelope shape, or no listed key verifies it |
| `sha`, `repo`, `format` | Envelope does not match commit, repo, or index format |
| `too-large`, `digest`, `size` | Size limit, sha256, or decompressed size mismatch |
| `unreadable` | Index fails to open or has no chunks |

## Pre-fetching and auth

- `vulcan atlas pull` forces a fresh fetch unless `--warm` is passed. Unknown source exits `2`; fetch failure exits `1`. It never pulls the current project itself. For flags, see [Pull](/references/atlas/server#pull).
- Git uses local credentials without prompting. `GITHUB_TOKEN` or `gh auth token` is read only for tarball fallback and prebuilt downloads, sent only in headers, and never logged. Private repositories require a token that can read their releases.
- Symbols come from local `node_modules`, else npm `.d.ts` declarations cached by `pull` (tarball sources have none).

## Other atlas keys

`tagPattern`, `legacyTagPatterns`, `index.keys`, `prebuilt`, and `ignoreTags` are documented in [knowledge configuration](/references/configuration/knowledge#knowledge-atlas).

## When a source is not served

Invalid or unreachable sources are skipped with `vulcan-atlas: source '<name>' is not served - <reason>`: unreachable with no cache, missing ref, refused URL (`http://`, `git://`, `scheme::`), tarball over `knowledge.atlas.limits.download`, git URL or short SHA without git, missing `.agents/atlas.manifest.json`, lost changelog entries, or incompatible `schemaVersion`.
If no source and no local project remain, atlas exits `2`.

## See also

- [atlas](/references/atlas/)
- [atlas server](/references/atlas/server)
- [Prebuilt index](/references/atlas/prebuilt-index)
