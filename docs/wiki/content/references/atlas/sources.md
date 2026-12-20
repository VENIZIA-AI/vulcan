---
title: atlas sources
description: Configure external repository sources, version pinning, caches, prebuilt indexes, and authentication for atlas.
---

# atlas sources

Declare external repositories under `knowledge.atlas.sources` in `.configs/vulcan.config.mts`, then run `bun node_modules/.bin/vulcan project sync`:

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

| Field | Type | Default | Meaning |
|---|---|---|---|
| `name` | `string` | required | Letters, digits, `_`, `.`, `-`; must start with a letter or digit |
| `repo` | `string` | required | GitHub `owner/repo` or `https`/`ssh`/`file` URL (must not start with `-`) |
| `ref` | `string` | `'develop'` | Branch, tag, or commit hash (must not start with `-`) |
| `pin` | `'installed'` or `'ref'` | `'installed'` | `installed` reads docs at the newest installed release tag; `ref` always reads `ref` |

## Security and limits

Every git call runs with `GIT_ALLOW_PROTOCOL=https:ssh:file`. Clear-text `http://`/`git://` and command-executing helpers (`ext::`, `fd::`) are refused before git runs. GitHub tarballs and npm declaration downloads are capped at `knowledge.atlas.limits.download` (1 MiB to 1 GiB, default 128 MiB); remote ref advertisements are capped at 16 MiB (not configurable).

## Which version of the docs

With `pin: 'installed'`, atlas resolves `ref` to read the manifest and release table, reads each source package's installed `node_modules/<pkg>/package.json` (root and monorepo apps), and pulls the tag of the newest release found (built from `tagPattern`). `version` and `changes` still read `ref` so newer releases remain visible.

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

A running server re-checks sources every 5 minutes by default (`VULCAN_ATLAS_REFRESH_SECONDS`, `0` disables) and swaps docs automatically after an install/update. Set `pin: 'ref'` to always serve the newest docs.

## Where to declare and how atlas fetches

Declare sources in `knowledge.atlas.sources` (written to `.agents/atlas.manifest.json` by `sync`) or pass `--source <owner/repo|url>[@<ref>]` on the CLI (defaults to `develop`; the source name is the repository base name without `.git`). Outside a project with no `--source`, atlas exits with code 2.

- **With git:** partial clone with sparse checkout cached under `.agents/local/cache/atlas/v1/` (or `--cache-dir <dir>` on `mcp`, `pull`, `tools`, `status`, `migrate plan`). Nothing is written to home/config folders.
- **Without git (tarball fallback):** works only for GitHub `owner/repo`. Has no git history, so `version` and package `changes` fail with `no release history: <name> was fetched without git` (`changes` by date still works).

## Freshness and offline cache

Indexes are built once per commit SHA with a `format` file; old-format indexes are rebuilt on the next online start. The cache keeps the newest 3 commits per source and the commit of each of the newest 5 refs served. If a remote is unreachable, atlas serves only the last current-format cache for that exact ref (never another ref) and warns `- <name>: <origin> at <sha> - OFFLINE: ...`. A cache missing changelog entries when its commit has some is skipped and re-pulled.

## Prebuilt index

For a GitHub `owner/repo` read with git whose manifest lists `knowledge.atlas.index.keys` (unless `--no-prebuilt` or `knowledge.atlas.prebuilt: false`), atlas downloads `<sha>.atlas.json` and `<sha>.atlas.gz` from release `atlas-index` using `GITHUB_TOKEN` (else `gh auth token`). The token is sent only to the GitHub API host (never to redirected asset storage; uses the API asset URL, not `browser_download_url`).

Before opening any byte, atlas verifies: (1) signature against a listed key, (2) matching commit, repo, and index format, (3) gz size limit and sha256 digest, (4) exact decompressed size, and (5) index opens with chunks. Any failure logs `[prebuilt] ... reason: <reason>` to stderr and builds locally:

| Reason | Meaning |
|---|---|
| `no-release` / `no-pair` | Release `atlas-index` or commit pair is missing |
| `unreachable` / `foreign-url` | Request failed, or asset URL pointed outside the API host |
| `malformed` / `signature` | Bad envelope shape, or no listed key verifies it |
| `sha`, `repo`, `format` | Envelope does not match commit, repo, or index format |
| `too-large`, `digest`, `size` | Size limit, sha256, or decompressed size mismatch |
| `unreadable` | Index fails to open or has no chunks |

## Pre-fetching and auth

- `bun node_modules/.bin/vulcan atlas pull [--source <name>] [--warm]` forces a fresh fetch/rebuild (unless `--warm`). Unknown source exits 2; fetch failure exits 1. Never pulls the current project itself. For a private repository the token must be able to read its releases.
- With git, git uses local credentials and never prompts. `GITHUB_TOKEN` / `gh auth token` is read only for tarball fallback and prebuilt index downloads, sent only in headers, and never logged.
- Symbols come from local `node_modules`, else npm `.d.ts` declarations cached by `pull` (tarball sources have none). Missing from both reports `none of its packages is installed here or on npm`.

## Other atlas keys

| Option | Type | Default | Meaning |
|---|---|---|---|
| `tagPattern` | `string` | `'<dir>-v<version>'` | Tag template (`<version>` required; optional `<dir>`, `<issue>`, `<date>`) |
| `legacyTagPatterns` | `string[]` | `undefined` | Earlier tag templates read after `tagPattern` |
| `index.keys` | `string[]` | `undefined` | Base64 32-byte public keys for prebuilt index verification |
| `prebuilt` | `boolean` | `true` | `false` disables prebuilt index downloads |
| `ignoreTags` | `string[]` | `undefined` | Tag globs ignored by doctor (`[tags]`) and release computation |

## When a source is not served

Invalid or unreachable sources are skipped with `vulcan-atlas: source '<name>' is not served - <reason>`: unreachable with no cache, missing ref, clear-text/command-helper URL (`http://`, `git://`, `ext::`), tarball over `knowledge.atlas.limits.download`, git URL or short SHA without git, missing `.agents/atlas.manifest.json`, lost changelog entries, or incompatible `schemaVersion`. If no source and no local project remain, atlas exits 2 (`vulcan-atlas: nothing to serve - every source is unavailable (above)`).

## See also

- [atlas reference](/references/atlas/)
- [atlas tools](/references/atlas/tools)
- [Configuration](/references/configuration/)
