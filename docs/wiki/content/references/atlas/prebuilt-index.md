---
title: The prebuilt index
description: "Signed atlas index files published per commit: format, building, signing, CI publishing, limits, and key rotation."
---

# The prebuilt index

A repository can publish a signed search index for each commit on its GitHub release `atlas-index` (a pre-release, never latest). Projects reading it as a [source](/references/atlas/sources#prebuilt-index) download the pair and skip local indexing.

## The files

| File | Holds |
|---|---|
| `<sha>.atlas.gz` | Gzip of `index.sqlite` only (no archive, links, or entry paths) |
| `<sha>.atlas.json` | Envelope `{ payload, signature }` (base64 signed bytes and ed25519 signature) |

Payload fields: `format` (index format), `sha` (commit), `repo` (lowercase `owner/name`), `atlas` and `builtAt` (informational), `bytes` (decompressed size), `digest` (sha256 of gz), `tags` (tag fingerprint), `history` (whether checkout was full), and `releases` (release table).

The index builds from tracked files in a scratch worktree under `.agents/tmp/`, so untracked or edited files never enter it.

## Building and signing

`vulcan atlas index --out <dir>` builds and signs the pair for `HEAD`.

| Flag | Type | Default | Meaning |
|---|---|---|---|
| `--out <dir>` | Path | required | Output folder inside the project |
| `--key-env <name>` | String | `ATLAS_INDEX_KEY` | Env variable holding the private key |
| `--repo <owner/name>` | String | `GITHUB_REPOSITORY`, else GitHub `origin` | Repository the pair is valid for |
| `--root <dir>` | Path | Working directory | Repository to index |

Missing signing key exits `1` and writes nothing; missing `--out` exits `2`. On a shallow checkout, `history` is set to `false` so readers compute the release table locally.

`vulcan atlas index keygen` (optional `--root <dir>`) writes an ed25519 private key to `.agents/local/atlas-index.key` (mode `0600`) only while `.agents/local/atlas-index.key` is gitignored (inside a git repo), never overwrites an existing key, and prints only the public key and secret setup command.

## Publishing from CI

`vulcan atlas index publish` (flags: `--key-env`, `--ref`, `--root`) builds and uploads the pair to release `atlas-index` of `GITHUB_REPOSITORY`. Use the composite action `VENIZIA-AI/vulcan/.github/actions/atlas-index`:

```yaml
on:
  push:
    branches: [main, develop]

permissions:
  contents: write

jobs:
  atlas-index:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: oven-sh/setup-bun@v2
      - run: bun install
      - uses: VENIZIA-AI/vulcan/.github/actions/atlas-index@<tag or commit>
        env:
          ATLAS_INDEX_KEY: ${{ secrets.ATLAS_INDEX_KEY }}
```

The job requires `contents: write`, full history (`fetch-depth: 0`), and `ATLAS_INDEX_KEY`. Unlike `index --out`, `publish` refuses shallow checkouts.

| Action input | Default | Meaning |
|---|---|---|
| `key-env` | `ATLAS_INDEX_KEY` | Env variable holding the private key |
| `ref` | None | Tag or branch instead of `HEAD` (`workflow_dispatch` only) |

The action runs `bun run vulcan atlas index publish` and uploads only when: the event is `push` or `workflow_dispatch` (never pull requests); the ref is the default branch, `develop`, a tag on one of them (never `atlas-index`), or a valid manual `ref`; and `ATLAS_INDEX_KEY`, `GITHUB_REPOSITORY`, and `GITHUB_TOKEN` are non-empty. Otherwise it skips silently with exit `0` and prints why.

Steps: build and sign, create `atlas-index` pre-release if missing, delete any older pair for the same commit, upload gz then envelope, and prune old pairs.

**Upload security:** every URL uses `GITHUB_REPOSITORY` (no override input). Uploads require host `uploads.github.com` (or the API host for non-GitHub hosts), path prefix `/repos/<GITHUB_REPOSITORY>/releases/`, and `redirect: 'error'` so tokens never follow redirects.

### Manual publish for workflow-pushed commits

Commits pushed with the Actions token do not trigger `on: push`. Add a `workflow_dispatch` `ref` input and pass `with: { ref: inputs.ref }` to the action, then run:

```bash
gh workflow run <workflow>.yml --ref develop -f ref=<tag-or-branch>
```

- Only `workflow_dispatch` runs accept `ref`.
- `ref` must be a plain tag or branch name (hashes, `HEAD`, `refs/` paths, options, and expressions like `develop~1` are rejected before git runs).
- Commits outside the default branch and `develop` are rejected.
- `ref` builds in a scratch worktree without checking it out.

### Retention

- Newest `20` branch-head pairs are kept (oldest dropped past `20`, even under `300` total).
- Tag pairs fill the remaining slots up to `300` pairs total (oldest dropped first).
- Incomplete pairs are kept `24` hours, then removed.
- Non-pair release assets are never touched.

## Verification and limits

Before opening any byte, readers verify in order: (1) signature against a listed key, (2) matching commit, repo, and format, (3) gz size limit and sha256 digest, (4) exact decompressed `bytes`, and (5) index opens with chunks. For miss reasons, see [atlas sources](/references/atlas/sources#prebuilt-index).

| Limit | Value | Notes |
|---|---|---|
| Envelope size | `8 MiB` | Max `<sha>.atlas.json` body |
| Announced index size | `512 MiB` | Checked in `payload.bytes` before downloading gz |
| Compressed index size | `128 MiB` | Max `<sha>.atlas.gz` body |
| Redirects | `3` | Max hops per request (`redirect: 'manual'`; strips `Authorization` off-host and refuses non-`https:` redirects) |
| Request timeout | `30 s` | Per listing, envelope, or gz request |
| Asset listing | `2,000` assets | `20` pages of `100` assets |

Fine-grained tokens and release listings with several hundred assets are not tested.

## Keys and rotation

Each repository uses a 32-byte raw ed25519 key pair (public keys base64-encoded in `knowledge.atlas.index.keys`). Readers read keys from the manifest of the configured ref, including when serving a pinned older tag; no keys means local builds only.

To rotate: generate a new key pair, update the `ATLAS_INDEX_KEY` secret, replace the list (or keep both during overlap), run `vulcan project sync`, and commit. Pairs signed only by a removed key fail immediately until republished.

## Trust boundary

A signature proves the repository's CI built the pair. Someone with push access can change the key list and sign new pairs; someone who can only edit release assets cannot forge one. The index holds repository documentation text, so if the repository becomes public, its release becomes public too.
