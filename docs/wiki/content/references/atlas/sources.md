---
title: atlas sources
description: Configure external repository sources, cache locations, and authentication for atlas.
---

# atlas sources

This page shows you how to declare external repository sources for atlas, where their caches live, and how atlas picks the docs version it serves. Read it when you add a source to a Vulcan project, or when atlas does not serve a source you declared.

atlas serves external project documentation alongside your repository.
Declare external repositories under `knowledge.atlas.sources` in `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    atlas: {
      sources: [
        { name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' },
      ],
    },
  },
} satisfies VulcanConfigType;
```

To update the project manifest, run `vulcan project sync`:

```bash
bun node_modules/.bin/vulcan project sync
```

| Field | Type | Default | Meaning |
|---|---|---|---|
| `name` | `string` | required | Source identifier reported in citations and search hits |
| `repo` | `string` | required | GitHub `owner/repo` path or git URL over `https`, `ssh` or `file` |
| `ref` | `string` | `'develop'` | Git branch name, tag, or commit hash to fetch |
| `pin` | `'installed'` or `'ref'` | `'installed'` | `installed` reads the docs at the release tag of the version the project has installed; `ref` always reads `ref` |

A `name` is made of letters, digits, `_`, `.` and `-`, and starts with a letter or a digit.
A `repo` and a `ref` must not start with `-`.

A `repo` with an `http://` or `git://` URL (clear text) is refused.
So is a `scheme::` remote helper (it runs a command).

## What a source may be, and how much atlas takes

Every git call of atlas runs with `GIT_ALLOW_PROTOCOL=https:ssh:file`, so git uses only `https`, `ssh` and a repository on this machine (`file://` or a path), whatever the machine's own git configuration allows.

`http://` and `git://` carry the repository in clear text with no authentication, and `ext::` and `fd::` run a command. A source that names one is refused before git is called, and the message names the source and says to use https or ssh.

The tarball of a GitHub source, and an npm package read for its declarations, are read up to `knowledge.atlas.limits.download` bytes (1 MiB to 1 GiB; default 128 MiB; set it in [the config](/references/configuration/knowledge#knowledge-atlas)). A response that announces a larger length is refused before its body is read. One that sends more than it announced is cut off at the limit; nothing is kept.

The ref advertisement of a remote is held to 16 MiB, with no setting.

## Which version of the docs

A project runs one installed version of a source's packages. But `ref` is usually a branch that holds code and docs no release has.

So the docs atlas serves for a source (`search`, `get`, the wiki, the knowledge bundle, the changelogs) are read at the **release tag of the newest installed package** of that source. `symbol` already reads the installed `.d.ts`.

An agent therefore does not learn an export or a convention that the installed version lacks.

How it is decided, at every start:

1. atlas resolves `ref` first: its manifest names the packages, its release table says which release each version is.
2. It reads `node_modules/<package>/package.json` for each package of the source, at the project root and beside each package the project declares (a monorepo app installs its framework under `services/<app>/node_modules`). The newest by release order among those with a recorded release decides; with `@acme/api` 1.0.0 and `@acme/db` 0.5.0 installed, and `db-v0.5.0` the later commit, the docs are at `db-v0.5.0`.
3. The tag is built from the source's `tagPattern` (`<dir>-v<version>`) and its commit is pulled like any ref; it is cached, and a tag never changes, so the second start is a cache hit.
4. `version` and `changes` still read the release table of `ref`, so they report releases newer than the installed one and an upgrade is still visible.

atlas serves `ref` instead, and says why in the status line of the server's `instructions`, when:

| Case | Reason shown |
|---|---|
| None of the source's packages is installed | `none of its packages is installed here` |
| An installed package is a `file:` or workspace link | `<name> is linked (a file: or workspace package), not a release` |
| The installed version has no recorded release (a prerelease with no tag, a local build) | `no release of <name> <version> is recorded` |
| The release table of `ref` cannot be read | `no release table to read the installed version from` |
| The tag pattern cannot name the tag of the installed release | `tagPattern <pattern> cannot name the tag of <name> <version>` |
| The tag cannot be fetched | `could not read <tag>: ...` |
| `pin: 'ref'` | `pin is ref` |

A running server looks at its sources again when a tool is called and the [refresh](/references/atlas/server#staying-current-while-the-server-runs) interval has passed since its last look. The interval is five minutes by default; the environment variable `VULCAN_ATLAS_REFRESH_SECONDS` sets it in seconds, and `0` turns the refresh off. After the installed version changed, such as after `bun update`, such a look swaps the docs to the new version's tag, with no restart.

Set `pin: 'ref'` on a source when you want its newest docs whatever is installed:

```ts
sources: [{ name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop', pin: 'ref' }],
```

## Where to declare sources

You can declare external sources in two places:

- Project configuration: Add sources under `knowledge.atlas.sources`. `vulcan project sync` writes them to `.agents/atlas.manifest.json`.
- Command line flag: Pass `--source <value>` or `--source=<value>` when starting atlas.

The `--source` flag accepts an `owner/repo` path or a git URL.
The `@<ref>` suffix is optional and defaults to `develop`.
The source name is the repository base name without `.git` (`ignis` for `VENIZIA-AI/ignis`).

In a project, atlas serves the current repository live and adds every declared source.

Outside a project, atlas reads only `--source` flags.
If you start atlas outside a project with no sources, atlas prints a usage error and halts with exit code 2.

## How atlas fetches sources

- When git is installed, atlas creates a partial clone with a sparse checkout.
- Files are cached under `.agents/local/cache/atlas/v1/` in the project (gitignored). Outside a project the cache goes under the root directory's `.agents/local/cache/` (the working directory unless `--root` is given).
- `--cache-dir <dir>` (on `mcp`, `pull`, `tools`, `status` and `migrate plan`) puts the cache in another directory. A relative path is taken from that root.
- atlas reads and writes nothing under your home or config folders.
- atlas checks out `.agents` to read the manifest, then checks out declared knowledge directories.

### Tarball fallback

When git is not installed, atlas downloads a tarball archive.

The tarball fallback exists only for GitHub repositories in `owner/repo` form.
A git URL source needs git on the machine.

The tarball download contains no git history.
Without git history, the `version` tool and `changes` queries by package fail:

```text
no release history: <name> was fetched without git
```

The `changes` tool still filters dated changelog entries by calendar date.

## Freshness and offline cache

### The search index and its format

atlas builds the search index once per commit SHA.
Subsequent starts on the same commit use the cached index.

Each cached index records the format it was built at, in a `format` file beside it.
When an atlas version changes what an index holds, its format number changes.
A cached index of the old format, or one with no `format` file, is built again on the next start that can reach the remote.

### What atlas checks at startup

On startup, atlas checks whether the remote reference moved.
If the reference moved to a newer commit, atlas pulls the new commit.
If new tags appear on the same commit, atlas updates release records without re-indexing markdown files.

### What the cache keeps

The cache keeps the newest 3 commits per source.
It also keeps the commit of each of the newest 5 refs it served.
A ref file under `refs/` is rewritten each time its ref is served; the sixth oldest is removed, and its commit with it on the next pull.

### When the remote is unreachable

When the remote repository is unreachable, atlas serves the commit last served for that ref.
atlas never serves another ref's cache.

An unreachable remote serves only a cache built at the current index format.
With none, the source is unavailable.

A cached set whose release table holds no changelog entry, although its commit holds some, is not served: the next start pulls it again.

atlas tells the client at startup:

```text
- <name>: <origin> at <sha> - OFFLINE: the remote was unreachable, this is the newest cache, not the ref's current commit
```

## Prebuilt index

A repository can publish the search index of each commit, signed, so the projects that read it as a source skip building it.
atlas uses such an index for a source when all of these hold:

- the source is a GitHub `owner/repo` and atlas reads it with git;
- the source's manifest lists public keys under `knowledge.atlas.index.keys`;
- you did not pass `--no-prebuilt`.

Then atlas looks for the pair of the commit it resolved on the release `atlas-index` of that repository: `<sha>.atlas.json` (the signed envelope) and `<sha>.atlas.gz` (the gzipped index).

It reads a token only now: `GITHUB_TOKEN` or else `gh auth token`.
It sends the token to the GitHub API host and to no other host.
The asset itself is a redirect to a storage host; that request carries no token.
atlas uses the asset URL of the API, never `browser_download_url`, which does not accept a token.

Before it opens a byte of the index, atlas checks, in this order:

1. one of the listed keys verified the signature of the envelope;
2. the envelope names this commit, this repository and this atlas's index format;
3. the gz is within its size limit and its sha256 is the digest the envelope names;
4. it decompresses to exactly the size the envelope names;
5. the result opens as an index and holds chunks.

Only then is the pair installed, the same way a local build is.

When the remote's tags are the ones the pair was built with, its release table is used too, and the changelog directory is not checked out; otherwise the release table is computed here and only the index is the downloaded one.

Any failure is a miss, never an error.
atlas prints one line on standard error and builds the index itself:

```text
[prebuilt] the prebuilt index is not used, building it here | source: ignis | commit: 50a00944 | reason: no-pair (<sha>.atlas.json is not on the release)
```

| Reason | Meaning |
|---|---|
| `no-release` | The repository has no release `atlas-index` |
| `no-pair` | The release has no pair for this commit (CI may still be running) |
| `unreachable` | A request failed, timed out or answered an error |
| `foreign-url` | An asset URL pointed at a host other than the API host |
| `malformed` | The envelope is not the shape of one |
| `signature` | No listed key verifies the envelope |
| `sha`, `repo`, `format` | The envelope is for another commit, another repository or another index format |
| `too-large` | The envelope, the gz or the index it announces is over its limit |
| `digest` | The gz is not the one the envelope names |
| `size` | The index is not the size the envelope names |
| `unreadable` | The index does not open, or has no chunks |

A start from a source whose index was downloaded says so, and keeps saying so from the cache:

```text
- <name>: <origin> at <sha> - index: prebuilt, built by atlas <version>
```

`pull` downloads the pair again unless you pass `--warm`, which fetches only what the cache lacks.
`--no-prebuilt` turns the download off for `mcp`, `tools`, `pull` and `migrate plan`.
`knowledge.atlas.prebuilt: false` turns it off too.

A source without keys, and a source reached by a git URL or by tarball, is built here as before.

For a private repository, the token must be able to read the repository's releases.
A classic token with the `repo` scope, which is what `gh auth token` gives, was checked against a private repository: it lists the release, downloads the asset and gets 404 without the token.
A fine-grained token was not checked.

## Pre-fetching with pull

To pre-fetch all external sources, run `vulcan atlas pull`:

```bash
bun node_modules/.bin/vulcan atlas pull
```

To fetch a single source, pass `--source <name>`:

```bash
bun node_modules/.bin/vulcan atlas pull --source ignis
```

`pull` forces a fresh fetch and rebuild unless you pass `--warm`.

In a project, `pull` never pulls the project itself.

On success, `pull` prints one line per source:

```text
pull: <name> <8-char sha> (<mode>)
```

If the named source is not declared, atlas prints an error followed by the usage line and exits with code 2:

```text
vulcan-atlas: pull: no source named '<name>' - known sources: <list>
```

If a source cannot be fetched, `pull` fails and exits with code 1.

## Private repositories

With git installed, git authenticates with the machine's own credentials and never prompts.

atlas reads `GITHUB_TOKEN`, else `gh auth token`, in two cases: on the tarball path when git is absent, and when it downloads a [prebuilt index](#prebuilt-index).

Tokens travel exclusively in HTTP request headers.
atlas never prints, echoes, or logs authentication tokens.

## Symbols of a source

When resolving symbols from external sources, atlas checks two locations:

- Installed dependencies: atlas inspects packages installed in your local `node_modules`.
- Cached declarations: When fetched with git, `pull` caches `.d.ts` declarations from npm for each package's newest release.

A tarball source has no release history, so it has no cached published symbols.
Only packages installed in your `node_modules` provide symbols for a tarball source.

On a cache-hit start, atlas retries the npm lookup in the background if `pull` found nothing.

If a package is neither installed in `node_modules` nor published on npm, atlas reports:

```text
none of its packages is installed here or on npm
```

## Other atlas keys

| Option | Type | Default | Meaning |
|---|---|---|---|
| `tagPattern` | `string` | `'<dir>-v<version>'` | Tag template containing `<version>` and optional `<dir>`, `<issue>` and `<date>` |
| `legacyTagPatterns` | `string[]` | `undefined` | Templates of an earlier tag layout, read after `tagPattern`; a tag one of them reads is a release too |
| `index.keys` | `string[]` | `undefined` | The public keys (base64, 32 raw bytes) whose signature a prebuilt index of this project must carry |
| `prebuilt` | `boolean` | `true` | `false` turns off the download of a prebuilt index for this project's sources |
| `ignoreTags` | `string[]` | `undefined` | Globs of tags to ignore. Read by `vulcan project doctor` (`[tags]`) and by atlas when it computes releases |

### Template placeholders

Release tag templates support the following placeholders:

- `<version>`: Release version string. Every tag template must include `<version>`.
- `<dir>`: Package directory key from the `project.packages` list. Omit `<dir>` for release trains that tag once (`v<version>`).
- `<issue>`: The issue number of the release commit, when the template names it.
- `<date>`: The release date, when the template names it.

## When a source is not served

When serving MCP or running `tools`, an invalid or unreachable source does not halt atlas.
atlas sets the source aside, prints a notice to standard error, and serves the remaining sources:

```text
vulcan-atlas: source '<name>' is not served - <reason>
```

A source is not served when it hits any of these conditions:

- Unreachable with no cache: `atlas: source '<name>' (<repo>@<ref>) is unreachable and has no cache`
- Missing ref on remote: `atlas: source '<name>' (<repo>@<ref>) - the remote has no branch or tag '<ref>'`
- `http://`, `git://` or `ext::` repository: `atlas: source '<name>' (<repo>@<ref>) uses an http:// URL, which is clear text - use https or ssh`
- Tarball over `knowledge.atlas.limits.download`: `atlas: the tarball of <owner>/<repo> at <sha> is over knowledge.atlas.limits.download (<bytes> bytes) - raise it in the vulcan config if the source is meant to be that large`
- Git URL without git: `atlas: source '<name>' (<repo>@<ref>) needs git on this machine - only an owner/repo source has a tarball path`
- Short commit hash without git: `atlas: source '<name>' (<repo>@<ref>) - a short commit hash needs git on this machine; give all 40 characters`
- Missing manifest: ``atlas: source '<name>' (<repo>@<ref>) has no .agents/atlas.manifest.json - its maintainers run `vulcan project sync` and commit it``
- Changelog entries lost: `atlas: source '<name>' (<repo>@<ref>) commits <n> dated entries in <folder>, but the checkout holds none, so its release table holds no changelog entry` or `... has <n> dated entries in <folder>, but its release table holds none`
- Incompatible manifest: `atlas: the manifest is schemaVersion <n>; @venizia/vulcan-atlas reads 1 - upgrade @venizia/vulcan`

If every source is unavailable and no local project exists, atlas halts with exit code 2:

```text
vulcan-atlas: nothing to serve - every source is unavailable (above)
```

## See also

- [atlas reference](/references/atlas/)
- [atlas tools](/references/atlas/tools)
- [Configuration](/references/configuration/)
