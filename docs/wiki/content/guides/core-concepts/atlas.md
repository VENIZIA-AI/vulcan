---
title: Serving project knowledge with atlas
description: Give your agent search over your project docs, knowledge and code, and over the projects it builds on.
---

# Serving project knowledge with atlas

atlas is an MCP server: a server that speaks the Model Context Protocol (MCP). It indexes your wiki, changelogs and knowledge bundle. It reads your exported symbols and release history.

`vulcan project sync` writes the `.mcp.json` entry for the agents that read it (Claude Code, omp, Copilot CLI), and the other agents get an entry in their own file. Check the `.mcp.json` entry:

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

The agent receives seven tools: `search`, `get`, `symbol`, `version`, `changes`, `migrate` and `presets`.

You do not need to tell the agent to use them. The server's instructions and the tool descriptions say when to call each one. The instructions name this project and every source it reads. `AGENTS.md` also holds an atlas block. The base rule `V-P00-002` says facts come from atlas, not from memory.

## Before you start

Before you use atlas, confirm these preconditions:

- To use `symbol`, build your packages first. atlas reads their exported `.d.ts` declaration files.
- To use `version` and `changes`, tag your releases in git. Your changelog directory must hold dated files named `YYYY-MM-DD-<slug>.md`, or version folders named after the version, each with a `log.md` (and a `migration.yaml` for its migration blocks). For tag templates, see [atlas sources](/references/atlas/sources#other-atlas-keys).

Give each dated file `packages:` frontmatter. Without it the file is still recorded, but it matches no query about a package, so a migration plan misses it.

atlas reads a manifest: a generated file that carries what atlas needs from your configuration. The `vulcan atlas` command loads the configuration file and renders the manifest fresh on every run, so atlas itself does not need `vulcan project sync` first.

Sync writes `.agents/local/vulcan.manifest.json`. In a repository that publishes (it lists index keys, or git tracks `.agents/atlas.manifest.json`) it also writes the committed `.agents/atlas.manifest.json`.

## Ask a question

To find information, the agent calls `search` with a query. The sample is the raw reply; whole lines are dropped, the `initialize` reply among them:

```text
{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\"total\":1,\"returned\":1,\"hits\":[{\"id\":\"okf:overview/what-is-demo-app.md#\",\"corpus\":\"knowledge\",\"title\":\"What demo-app is\",\"headingPath\":\"What demo-app is\",\"anchor\":\"\",\"score\":-0.9779894330587897,\"snippet\":\"# What demo-app is\\n\\ndemo-app turns an order into an invoice ... \",\"source\":\"demo-app\"}]}"}]}}
```

To read the section or full document, pass the identifier to `get`.
Whole lines are dropped:

```text
{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\"id\":\"okf:overview/what-is-demo-app.md\",\"title\":\"What demo-app is\",\"headingPath\":\"What demo-app is\",\"body\":\"# What demo-app is\\n\\ndemo-app turns an order into an invoice. The invoice is numbered per calendar year and mailed as a PDF.\"}"}]}}
```

For a step-by-step walk-through of queries and chunk identifiers, see [First day with VULCAN](/guides/get-started/first-day).

## Read another project too

To search across another project, add it to `knowledge.atlas.sources` in `.configs/vulcan.config.mts` (configuration fragment):

```ts
atlas: {
  sources: [
    { name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' },
  ],
},
```

Restart the agent session: a running server reads its sources when it starts. `vulcan project sync` records the source in the generated manifest files.
Without git on the machine, a GitHub `owner/repo` source comes as a tarball with no release history.
The cache lives inside the project, in `.agents/local/cache/` (gitignored); `--cache-dir <dir>` puts it elsewhere. A relative path starts at the `--root` folder. With the default location, atlas writes nothing outside the project directory.
For cache layouts, authentication, and source settings, see [atlas sources](/references/atlas/sources).

## When a result is empty

When atlas cannot find data, look for one of these messages:

| You see | Meaning | Fix |
|---|---|---|
| `no symbols - build the packages first: atlas reads their exports' .d.ts` | The packages lack built `.d.ts` declaration files. | Build your packages before calling `symbol`. |
| `none of its packages is installed here or on npm` | Not installed here, and no npm symbols are cached for it. | Install the package. |
| `no releases: no tag matches <pattern> in this ref's history` | No git tags match the configured tag pattern in this branch. | Tag releases matching `tagPattern`, or update the pattern. |
| `no release history: <name> was fetched without git` | The source was fetched as a tarball, without git history. | Install git, then run `vulcan atlas pull`. |
| `no dated changelog entries ...` | No entry was found, or no changelog directory is declared. | Add a dated file or a version folder to the changelog directory, or set `knowledge.changelogs`. |
| `vulcan-atlas: nothing to serve at <dir>` | The directory has no manifest and no sources were provided. atlas exits with code 2. | Run atlas in a project, or pass `--source <owner/repo>@<ref>`. |

Three rows need more detail:

- npm symbols: atlas takes them only for the newest release in the source's release table. With no release (always so for a tarball source) it never asks npm. Publishing the package alone does not help: the source also needs a release tag that atlas has fetched.
- Fetched without git: installing git alone is not enough, because the cached copy of the same commit is still served. A pull, or a moved ref, replaces it.
- Changelog entries: an entry comes from a `YYYY-MM-DD-<slug>.md` file or a version folder. The message asks for `packages:` frontmatter; adding it to a file with another name creates no entry.

A project with no documentation of its own gets no documentation results until you declare a source. atlas does not read `node_modules` for documentation.

## Verify

To view the tools atlas provides, run `vulcan atlas tools`:

```text
$ bun node_modules/.bin/vulcan atlas tools
search   When the user asks how something works in demo-app, how to build something in it, or about this project's conventions, search here before you answer from memory
get      After `search`, read the hit here before you rely on it
symbol   Before you import or call an export of demo-app, get its real signature, import path and source line here instead of recalling it
version  When a version, an upgrade or an installed @venizia/* package comes up in demo-app, check here
changes  When the user asks what changed, what a release added or what breaks on upgrade in demo-app, list the entries here
migrate  When the user asks what to change to upgrade or roll back a @venizia/* package, or how to move an app between two versions of demo-app, plan it here before you answer
presets  When you are asked to create a new app or package in demo-app, ask here which preset and which exact command to use before you write any file
```

The list holds only the first sentence of each description.

`vulcan atlas tools` is a setup check, and your agent is not served by that run. With remote sources, it first waits for them to be fetched and indexed, so it may take a while.

Most of the descriptions name your project, here `demo-app`; `get` does not.
For a real check, restart the agent session and ask it to search.

## Publish your index, so the projects that read yours do not build it

A repository that others read as a source can publish a signed copy of its index, one per commit. A project that lists it as a GitHub `owner/repo` source, and reads it with git, then downloads that copy, checks it, and skips building it; a miss or a failed check builds it as before. Set it up once:

1. **Make a key pair.** `bun node_modules/.bin/vulcan atlas index keygen` writes the private key to `.agents/local/atlas-index.key` (mode 0600, only while `.agents/local/` is gitignored) and prints the public key.
2. **Store the private key as an Actions secret, then delete the file.** `gh secret set ATLAS_INDEX_KEY < .agents/local/atlas-index.key`, then `rm .agents/local/atlas-index.key`. The key lives nowhere else. Protect the default branch and `develop` (a pull request to change them): the workflow that holds the key runs from those branches.
3. **List the public key in the config.** In `.configs/vulcan.config.mts`, set `knowledge.atlas.index.keys` to `['<the public key>']`, then `vulcan project sync` and commit the manifest.
4. **Add the workflow.** Use the workflow in [the prebuilt index reference](/references/atlas/prebuilt-index#publishing-from-ci): a push to the default branch or `develop`, `contents: write`, a checkout with `fetch-depth: 0`, and the action `VENIZIA-AI/vulcan/.github/actions/atlas-index`, pinned to a commit.
5. **Check the release.** After the first push, the release `atlas-index` of the repository holds `<sha>.atlas.json` and `<sha>.atlas.gz`.

The projects that read yours need nothing but their usual token: for a private repository, `GITHUB_TOKEN` or `gh auth token` (a classic token with the `repo` scope was checked; a fine-grained token was not). They can turn the download off with `knowledge.atlas.prebuilt: false` or `--no-prebuilt`.
The files, the checks and rotating a key are in [the prebuilt index](/references/atlas/prebuilt-index).

## See also

- [The prebuilt index](/references/atlas/prebuilt-index)
- [atlas reference](/references/atlas/)
- [atlas tools](/references/atlas/tools)
- [atlas sources](/references/atlas/sources)
