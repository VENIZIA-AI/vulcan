---
title: "Use atlas with a private project"
description: Search the docs and code of your own private repositories with atlas.
---

# Use atlas with a private project

Prerequisites: git with credentials that can read the private repository (atlas never prompts), and `.agents/atlas.manifest.json` committed in that source repository.

## Commands

### 1. Let the source repository publish

Skip if the repository already commits `.agents/atlas.manifest.json`. In the source repository:

```bash
bun node_modules/.bin/vulcan atlas index keygen
```

This prints a public key and writes the private key to gitignored `.agents/local/atlas-index.key`. Add the public key to `knowledge.atlas.index.keys`, run `vulcan project sync`, and commit `.agents/atlas.manifest.json`. Optional CI prebuilt index: [publish your index](/guides/core-concepts/atlas#publish-your-index-so-the-projects-that-read-yours-do-not-build-it).

### 2. Configure, sync, and pull

In `.configs/vulcan/knowledge.mts` (keep any existing sources):

```ts
import type { VulcanConfig } from '@venizia/vulcan';

export const knowledge = {
  atlas: { sources: [{ name: 'core', repo: 'git@github.com:acme/core.git', ref: 'develop' }] },
} satisfies VulcanConfig.KnowledgeType;
```

```bash
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan atlas pull --source core
```

Expect `pull: core <8-char sha> (<mode>)`. Restart your agent session and search.

## Cache and tokens

- Cache lives in `.agents/local/cache/` inside the project.
- `GITHUB_TOKEN` or `gh auth token` is read only when git is missing (tarball mode) or for a signed prebuilt index.
- Tokens are never logged.

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `vulcan-atlas: source 'core' is not served - <reason>` | Follow the reason in the message |
| `... is unreachable and has no cache` | Check access with `git ls-remote <repo>` |
| `... has no .agents/atlas.manifest.json` | Source maintainers run `vulcan project sync` and commit it |
| `... uses an http:// URL, which is clear text` | Use `https://` or SSH instead |
| `no release history: <name> was fetched without git` | Install git and pull again |

## See also

- [Atlas sources reference](/references/atlas/sources)
- [Core concepts: atlas](/guides/core-concepts/atlas)
