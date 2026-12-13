---
title: "Use atlas with a private project"
description: "Search the docs and code of your own private repositories with atlas."
---

# Use atlas with a private project

Goal: your agent searches the docs and code of your own private repositories.

## What you need

- Git on the machine with credentials that can read the private repository. Atlas never prompts.
- The source repository must commit `.agents/atlas.manifest.json`. A repository without that file is not served.
  To get the file, see [step 1](#_1-let-the-source-repository-publish).

> [!NOTE]
> The output shown comes from the source code and the reference pages, not from a fresh run.

## Commands

### 1. Let the source repository publish

Skip this when the repository already commits `.agents/atlas.manifest.json`. In the source repository:

```bash
bun node_modules/.bin/vulcan atlas index keygen
```

It prints a public key and keeps the private key in `.agents/local/atlas-index.key`. Put the public key in
`knowledge.atlas.index.keys`, run `bun node_modules/.bin/vulcan project sync`, and commit
`.agents/atlas.manifest.json`. Publishing a built index from CI is optional:
[publish your index](/guides/core-concepts/atlas#publish-your-index-so-the-projects-that-read-yours-do-not-build-it).

### 2. Add the source to your config

In `.configs/vulcan/knowledge.mts` add:

```ts
export const knowledge = {
  atlas: { sources: [{ name: 'core', repo: 'git@github.com:acme/core.git', ref: 'develop' }] },
} satisfies VulcanConfig.KnowledgeType;
```

Keep any sources already there.

### 3. Sync the project

```bash
bun node_modules/.bin/vulcan project sync
```

The command writes the source into the manifest files.

### 4. Pull the atlas

```bash
bun node_modules/.bin/vulcan atlas pull --source core
```

You should see:

```
pull: core <8-char sha> (<mode>)
```

### 5. Check the atlas tools

```bash
bun node_modules/.bin/vulcan atlas tools
```

You should see a list: search, get, symbol, version, changes, migrate, presets.

### 6. Use it

Restart the agent session and ask it to search.

## Cache and tokens

- Cache lives in `.agents/local/cache/` inside the project.
- `GITHUB_TOKEN` or `gh auth token` is read only when git is missing (tarball) or for a signed prebuilt index.
- Tokens are never logged.

## Common errors and fixes

| You see | Fix |
| --- | --- |
| `vulcan-atlas: source 'core' is not served - <reason>` | Read the reason in the message. |
| `... is unreachable and has no cache` | Check access: `git ls-remote <repo>`. |
| `... has no .agents/atlas.manifest.json` | Maintainers run `vulcan project sync` and commit it. |
| `... uses an http:// URL, which is clear text` | Use https or ssh instead. |
| `no release history: <name> was fetched without git` | Install git, pull again. |

## See also

- [Atlas sources reference](/references/atlas/sources)
- [Core concepts: atlas](/guides/core-concepts/atlas)
