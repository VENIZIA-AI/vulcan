<p align="center">
  <a href="https://vulcan.venizia.ai/guides/core-concepts/atlas">
    <img src="https://vulcan.venizia.ai/readme/vulcan-atlas.webp" alt="@venizia/vulcan-atlas - Search your wiki, changelogs and knowledge from any agent." width="100%">
  </a>
</p>

<h1><sub><sup>@venizia/vulcan-atlas</sup></sub></h1>

[![npm](https://img.shields.io/npm/v/@venizia/vulcan-atlas.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan-atlas) [![License: MIT](https://img.shields.io/badge/License-MIT-3DA639.svg?style=flat-square)](LICENSE.md) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.5.0-f472b6.svg?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)

An MCP server that lets a coding agent search and read a project's wiki, changelogs and knowledge
bundle, and look up exported symbols, versions and changes. Every hit carries an id the agent can read in
full and cite.

## Register it

You do not import it: an MCP client starts it over stdio. In a project set up with VULCAN, `vulcan
project sync` writes this entry to `.mcp.json`:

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

Without a VULCAN project, name the sources to serve:

```json
{
  "mcpServers": {
    "atlas": {
      "command": "bun",
      "args": ["x", "@venizia/vulcan-atlas", "mcp", "--source", "VENIZIA-AI/ignis@develop"]
    }
  }
}
```

To see the tools without a client, run `bun node_modules/.bin/vulcan atlas tools`.

## The tools

| Tool | An agent uses it to |
|---|---|
| `search`, `get` | Find the section that answers a question, then read it in full |
| `symbol` | Get the real signature, import path and source line of an export |
| `version`, `changes` | See which packages are behind, and what changed between two releases |
| `migrate` | Plan what an app must change to move between two releases, newer or older |
| `presets` | Get the exact command that creates a new app or package |

Inputs and replies: [atlas tools](https://vulcan.venizia.ai/references/atlas/tools).

## What it reads

- **Your project**, through its committed manifest (`.agents/atlas.manifest.json`, written by `vulcan project sync`). It indexes again before a call when a file changed.
- **Other repositories** you list, at the release you have installed, private ones included: [sources](https://vulcan.venizia.ai/references/atlas/sources).
- **A signed prebuilt index**, when a repository publishes one; otherwise it builds the index here: [prebuilt index](https://vulcan.venizia.ai/references/atlas/prebuilt-index).

atlas ships code only, no documents. With no project and no `--source` it exits 2.

## Good to know

- It needs Bun: its search index is an in-memory `bun:sqlite` FTS5 table, and its dependency `@venizia/vulcan-okf` ships TypeScript sources, which Node cannot load.
- It depends on no MCP SDK (it speaks JSON-RPC over stdio itself) and on no IGNIS package. It is a development tool, not part of an application's runtime.
- The symbol reader reads the project's built `.d.ts`, so build first.

Every command, flag and exit code: [atlas](https://vulcan.venizia.ai/references/atlas/), [the server](https://vulcan.venizia.ai/references/atlas/server) and [the API reference pages it writes](https://vulcan.venizia.ai/references/atlas/api-reference).

MIT licensed - see [LICENSE.md](LICENSE.md).

---

<p align="center">
  <a href="https://venizia.ai">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://venizia.ai/assets/logo-white.svg">
      <img src="https://venizia.ai/assets/logo.svg" alt="VENIZIA" height="28">
    </picture>
  </a>
  <br>
  <sub><code>@venizia/vulcan-atlas</code> is part of VULCAN, built and maintained by <a href="https://venizia.ai">VENIZIA</a>.</sub>
</p>
