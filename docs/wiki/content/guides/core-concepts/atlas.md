---
title: Serving project knowledge with atlas
description: Give your agent search over your project docs, knowledge and code, and over the projects it builds on.
---

# Serving project knowledge with atlas

atlas is an MCP server: a server that speaks the Model Context Protocol (MCP). It indexes your wiki, changelogs and knowledge bundle, and reads your exported symbols and release history.

`vulcan project sync` writes the `.mcp.json` entry for Claude Code, omp and Copilot CLI. Other agents get an entry in their own file:

```json
{
  "mcpServers": {
    "atlas": {
      "command": "bun",
      "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."]
    }
  }
}
```

The agent receives seven tools: `search`, `get`, `symbol`, `version`, `changes`, `migrate` and `presets`. You do not need to tell the agent to use them: the server instructions, tool descriptions, `AGENTS.md` atlas block and base rule `V-P00-002` tell it to look facts up in atlas instead of memory.

## Before you start

- For `symbol`, build your packages first. atlas reads their exported `.d.ts` declaration files.
- For `version` and `changes`, tag your releases in git. Put changelog entries in dated `YYYY-MM-DD-<slug>.md` files or version folders named after the version, each with `log.md` (and `migration.yaml` for migration blocks). See [atlas sources](/references/atlas/sources#other-atlas-keys) for tag patterns.
- Give each dated file `packages:` frontmatter. Without it the file is still recorded, but it matches no package query, so migration plans miss it.

`vulcan atlas` loads your config and renders the manifest fresh on every run, so atlas does not need `vulcan project sync` first. Sync writes `.agents/local/vulcan.manifest.json`. In a repository that publishes (it lists index keys, or git tracks `.agents/atlas.manifest.json`), sync also writes the committed `.agents/atlas.manifest.json`.

For a step-by-step walkthrough of `search`, `get` and chunk identifiers, see [First day with VULCAN](/guides/get-started/first-day).

## Read another project too

Add external sources to `knowledge.atlas.sources` in `.configs/vulcan.config.mts`:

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

Restart the agent session: a running server reads its sources only at startup. Without git on the machine, a GitHub `owner/repo` source is fetched as a tarball with no release history.

The cache lives in `.agents/local/cache/` (gitignored). `--cache-dir <dir>` moves it; a relative path starts at `--root`. See [atlas sources](/references/atlas/sources) for cache layouts, authentication and source settings.

## When a result is empty

Most empty results come from missing `.d.ts` files, missing git tags, missing changelogs or running outside a project (which exits with code 2). Four cases surprise people:

- **npm symbols:** atlas fetches them only for the newest release in the source's release table. With no release (always true for a tarball source), it never asks npm. Publishing alone is not enough: the source also needs a fetched release tag.
- **Fetched without git:** installing git later does not replace the cached copy of the same commit. Run `vulcan atlas pull` or move the ref to replace it.
- **Changelog entries:** only `YYYY-MM-DD-<slug>.md` files and version folders create entries. Adding `packages:` frontmatter to a differently named file creates no entry.
- **No project docs:** atlas does not read `node_modules` for documentation. A project with no docs of its own gets no doc results until you declare a source.

See [atlas reference](/references/atlas/) for the exact empty-result messages and fixes.

## Verify

Run `bun node_modules/.bin/vulcan atlas tools` to verify the tools and descriptions atlas serves. It waits for remote sources to fetch and index first, and it is only a setup check (your agent is not served by that run). Most descriptions name your project; `get` does not.

For a real check, restart the agent session and ask it to search.

## Publish your index, so the projects that read yours do not build it

A repository that others read as a source can publish a signed copy of its index, one per commit. Consumers that list it as a GitHub `owner/repo` source and fetch it with git download and verify that copy instead of building it. A miss or failed check falls back to building it locally.

1. **Make a key pair.** `bun node_modules/.bin/vulcan atlas index keygen` writes the private key to `.agents/local/atlas-index.key` (mode `0600`, only while `.agents/local/` is gitignored) and prints the public key.
2. **Store the private key as an Actions secret, then delete the file.** `gh secret set ATLAS_INDEX_KEY < .agents/local/atlas-index.key`, then `rm .agents/local/atlas-index.key`. Protect the default branch and `develop` with pull-request rules: the workflow holding the key runs from those branches.
3. **List the public key in the config.** Set `knowledge.atlas.index.keys` to `['<the public key>']` in `.configs/vulcan.config.mts`, run `vulcan project sync`, and commit the manifest.
4. **Add the workflow.** Use the workflow in [the prebuilt index reference](/references/atlas/prebuilt-index#publishing-from-ci): push to the default branch or `develop`, `contents: write`, `fetch-depth: 0`, and `VENIZIA-AI/vulcan/.github/actions/atlas-index` pinned to a commit.
5. **Check the release.** After the first push, the `atlas-index` release holds `<sha>.atlas.json` and `<sha>.atlas.gz`.

Consumers need only their usual token: for a private repository, `GITHUB_TOKEN` or `gh auth token` (classic `repo` scope was checked; fine-grained tokens were not). They can disable the download with `knowledge.atlas.prebuilt: false` or `--no-prebuilt`. See [the prebuilt index](/references/atlas/prebuilt-index) for files, checks and key rotation.

## See also

- [The prebuilt index](/references/atlas/prebuilt-index)
- [atlas tools](/references/atlas/tools)
- [atlas sources](/references/atlas/sources)
