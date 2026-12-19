---
title: The prebuilt index
description: "The signed copy of an atlas index that a repository publishes per commit and another project downloads: files, checks, keys, CI publishing, and limits."
---

# The prebuilt index

This page is the reference for the prebuilt index: the files it publishes, building and signing, publishing from CI, reader checks, keys, and limits. Read it when you publish an index from CI or need to know what a reader accepts and why.

A repository can publish the search index of each commit, signed. A project that reads it as a [source](/references/atlas/sources#prebuilt-index) downloads that copy and skips building it.

To set one up, follow [the guide](/guides/core-concepts/atlas#publish-your-index-so-the-projects-that-read-yours-do-not-build-it). No server is involved: GitHub stores and serves the files, and atlas is the only thing that reads them.

## The files

One pair per commit, on the release `atlas-index` of the repository (a pre-release, never the latest release):

| File | Holds |
|---|---|
| `<sha>.atlas.gz` | The gzip of `index.sqlite`, and nothing else |
| `<sha>.atlas.json` | The envelope `{ payload, signature }` |

The gz holds no archive, so there are no entry names, links, or paths to defend against. In the envelope, `payload` is the base64 of the exact bytes that were signed, and `signature` is the base64 of the ed25519 signature over them.

The payload:

| Field | Meaning |
|---|---|
| `format` | The index format of the atlas that built it |
| `sha` | The commit it was built from |
| `repo` | `owner/name`, lowercase |
| `atlas`, `builtAt` | The building version and time; informational |
| `bytes` | The size of the decompressed index |
| `digest` | The sha256 of the gz |
| `tags` | The fingerprint of the repository's tags when it was built |
| `history` | Whether the checkout had the whole history |
| `releases` | The release table |

The index is built from the tracked files of the commit in a scratch worktree under `.agents/tmp/`, so untracked, ignored, or edited files never reach it. The rows match what `vulcan atlas pull` builds for the same commit.

## Building and signing

`vulcan atlas index --out <dir>` builds and signs the pair for `HEAD` of the repository it runs in.

| Flag | Type | Default | Meaning |
|---|---|---|---|
| `--out <dir>` | Path | required | Output folder inside the project for the pair |
| `--key-env <name>` | String | `ATLAS_INDEX_KEY` | Environment variable holding the private key |
| `--repo <owner/name>` | String | `GITHUB_REPOSITORY`, else GitHub `origin` | Repository the pair is valid for |
| `--root <dir>` | Path | Working directory | Repository to index |

Without a signing key in the configured env variable, the command writes nothing and exits `1`. Without `--out`, it exits `2` (usage error).

When run directly on a shallow checkout, the command sets `history: false` in the envelope payload. A reader then computes the release table itself.

`vulcan atlas index keygen` (also accepting `--root <dir>`) generates an ed25519 key pair:

- It writes the private key to `.agents/local/atlas-index.key` (mode `0600`) only while `.agents/local/` is gitignored.
- It never overwrites an existing key.
- It prints only the public key and the command to store the private key as `ATLAS_INDEX_KEY`.

```text
$ bun node_modules/.bin/vulcan atlas index keygen
private key: .agents/local/atlas-index.key (mode 0600, stays on this machine)
store it as the Actions secret: gh secret set ATLAS_INDEX_KEY < .agents/local/atlas-index.key
then remove the file: rm .agents/local/atlas-index.key
public key, for knowledge.atlas.index.keys in the vulcan config: <base64-public-key>
```

## Publishing from CI

`vulcan atlas index publish` builds the pair for `HEAD` and attaches it to the release `atlas-index` of `GITHUB_REPOSITORY`. The composite action `VENIZIA-AI/vulcan/.github/actions/atlas-index` runs it in one step after your project install:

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

The job needs `contents: write`, full git history (`fetch-depth: 0`), and the private key secret `ATLAS_INDEX_KEY`. Unlike direct `vulcan atlas index --out <dir>`, `publish` refuses shallow checkouts because its release table would be incomplete.

| Action input | Type | Default | Meaning |
|---|---|---|---|
| `key-env` | String | `ATLAS_INDEX_KEY` | Environment variable holding the private key |
| `ref` | String | `''` | Tag or branch commit to publish on a manual run |

| CLI flag (`index publish`) | Type | Default | Meaning |
|---|---|---|---|
| `--key-env <name>` | String | `ATLAS_INDEX_KEY` | Environment variable holding the private key |
| `--ref <tag-or-branch>` | String | None | Tag or branch to publish instead of `HEAD` (manual run only) |
| `--root <dir>` | Path | Working directory | Repository to index |

The action runs `bun run vulcan atlas index publish --key-env "$ATLAS_KEY_ENV"` (adding `--ref "$ATLAS_REF"` when `ref` is set), so `bun run vulcan` must work in the job.

It publishes only when all of these hold; otherwise it uploads nothing, prints the reason, and succeeds:

- The event is `push` or `workflow_dispatch`, never a pull request or another event.
- The ref is the default branch, `develop`, a tag whose commit is on one of them (never `atlas-index` itself), or a valid `ref` on a manual run.
- The key variable is non-empty, and both `GITHUB_REPOSITORY` and `GITHUB_TOKEN` are set.

When it publishes, it runs these steps in order:

1. Build and sign the pair.
2. Create the `atlas-index` pre-release if missing (not marked latest; its tag is never moved).
3. Delete any older pair for the same commit.
4. Upload the gz, then the envelope.
5. Prune old pairs.

Every URL is built from `GITHUB_REPOSITORY`, and the action has no input to target another repository. The upload host must be `uploads.github.com` when the API host is `api.github.com`, or the API host itself otherwise. The publisher also verifies that the upload path starts with `/repos/<GITHUB_REPOSITORY>/releases/` and sets `redirect: 'error'` so tokens never follow redirects.

### A pair a push never made

A push made with the Actions token (such as a release commit and tag pushed by a release workflow) does not trigger another workflow, so it gets no pair from `on: push`.

You can publish that commit manually by adding a `workflow_dispatch` input and passing it to the action:

```yaml
on:
  workflow_dispatch:
    inputs:
      ref:
        description: Tag or branch to publish instead of HEAD
        type: string
        required: false
        default: ''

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
        with:
          ref: ${{ inputs.ref }}
        env:
          ATLAS_INDEX_KEY: ${{ secrets.ATLAS_INDEX_KEY }}
```

Run it from the default branch or `develop`:

```bash
gh workflow run <workflow>.yml --ref develop -f ref=<tag-or-branch>
```

You can also pass `with: { ref: <the tag> }` in a later step of the same `workflow_dispatch` job after it pushes.

- Only a `workflow_dispatch` run may pass `ref`.
- `ref` must be the plain name of a tag or branch in the checkout. Commit hashes, `HEAD`, `refs/` paths, options, and revision expressions like `develop~1` are rejected before git runs.
- Commits on neither the default branch nor `develop` are rejected.
- `ref` is never checked out; the pair is built in a scratch worktree of its commit.

### Retention

Retention rules are fixed:

- Keep the newest `20` branch-head pairs (oldest branch-head pairs are removed past `20`, even under `300` total).
- Release-tag pairs fill the remaining slots up to `300` pairs total; past `300`, the oldest tag pairs are removed first.
- Incomplete pairs (one file missing) are kept for `24` hours, then removed.
- Non-pair assets on the release are never touched.
- Readers that find no pair build the index locally, so an old pinned release is slower, not broken.

## What a reader checks

Before it opens a byte, in this order:

1. A listed key verified the signature.
2. The payload names this commit, this repository, and this atlas index format.
3. The gz is within its size limit and matches the digest in the payload.
4. It decompresses to exactly `bytes`.
5. The index opens and holds chunks.

The full list of miss reasons is in [the atlas sources reference](/references/atlas/sources#prebuilt-index).

A pair for another commit, repository, or format is never used. Replaying an old pair for the same commit produces identical content by construction, and a pair for a different commit fails the `sha` check.

| Limit | Value | Notes |
|---|---|---|
| Envelope size | `8 MiB` | Max `<sha>.atlas.json` body |
| Announced index size | `512 MiB` | `payload.bytes` checked before downloading gz |
| Compressed index size | `128 MiB` | Max `<sha>.atlas.gz` body |
| Redirects | `3` | Max redirect hops followed per request |
| Request timeout | `30 s` | Timeout per request (listing, envelope, gz) |
| Asset listing | `2,000` assets | `20` pages of `100` assets each |

## The keys

Each repository uses an ed25519 key pair. Public keys are 32 raw bytes, base64-encoded.

- **The private key** lives only as the Actions secret `ATLAS_INDEX_KEY`. `vulcan atlas index keygen` writes it under `.agents/local/` only while gitignored, never overwrites an existing key, and prints only the public key.
- **The public keys** are listed in `knowledge.atlas.index.keys` in config and written to the manifest. A reader takes keys from the manifest of the ref it serves, including for a pinned older tag.
- **No keys, no download.** A repository whose manifest lists no keys is always built locally by its readers.

### Rotating a key

To rotate a key:

1. Generate a new key pair.
2. Store the new private key as the Actions secret `ATLAS_INDEX_KEY`.
3. Replace the list, or add the new key beside the old one during the overlap.
4. Run `vulcan project sync` and commit.

Pairs signed only by a removed key stop verifying immediately. Readers build locally until CI republishes the commit with the new key; old release tags are not re-signed.

## The limit of the trust

A signature proves that the repository's CI built the pair. Someone with push access can change the key list and sign new pairs, but they already have code write access. Someone who can only modify release assets cannot forge a pair without the private key.

The index contains the repository's own documentation text and is published only to that repository's release. If the repository becomes public, its release becomes public as well.

## What was and was not checked

- Verified: a classic token with the `repo` scope reads a private repository's release and downloads its asset through the API (returning `404` without the token).
- Verified: the reader uses `redirect: 'manual'` and explicitly omits `Authorization` whenever the request URL host differs from the API base host.
- Verified: an atlas release from before the key block reads a manifest that carries it and serves the project unchanged.
- Not tested: fine-grained tokens.
- Not tested: release listings with several hundred assets.
