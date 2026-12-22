<h1 align="center">
  <a href="https://vulcan.venizia.ai/guides/core-concepts/atlas">
    <img src="https://vulcan.venizia.ai/readme/vulcan-atlas.webp" alt="@venizia/vulcan-atlas - Search your wiki, changelogs and knowledge from any agent." width="100%">
  </a>
</h1>

[![npm](https://img.shields.io/npm/v/@venizia/vulcan-atlas.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan-atlas) [![License: MIT](https://img.shields.io/badge/License-MIT-3DA639.svg?style=flat-square)](LICENSE.md) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.5.0-f472b6.svg?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)

A coding agent often answers from memory, and its memory does not hold your project: it guesses a
function's name, or uses an API that the last release removed.

atlas lets the agent look it up instead. It is a search server, over the
[Model Context Protocol](https://modelcontextprotocol.io) (MCP), for a project's docs, changelogs and
exported code. Each result says where it came from.

## Set it up

**With VULCAN** there is nothing to do: [`@venizia/vulcan`](https://www.npmjs.com/package/@venizia/vulcan)
installs atlas, and `vulcan project sync` registers it with your agent.

**On its own**, add it to your agent's MCP settings and name a GitHub repository to search:

```json
{
  "mcpServers": {
    "atlas": {
      "command": "bun",
      "args": [
        "x", "@venizia/vulcan-atlas", "mcp",
        "--source", "VENIZIA-AI/ignis@develop"
      ]
    }
  }
}
```

You need [Bun](https://bun.sh) 1.5.0 or newer; atlas does not run on Node.

## What the agent can ask

| Tool | It answers |
|---|---|
| `search`, `get` | Which page explains this? Then the whole section |
| `symbol` | What is the real signature of this export, and where do I import it from? |
| `version`, `changes` | Which packages are behind, and what changed between two releases? |
| `migrate` | What must this app change to move to another release? |
| `presets` | Which command creates a new app or package? |

You do not call these yourself: the agent does, when the question fits.
[Every input and reply](https://vulcan.venizia.ai/references/atlas/tools).

## What it searches

- **Your project**: its wiki, changelogs, knowledge pages, release tags and exported types. It reads the built `.d.ts` files, so build first.
- **The projects you build on**, at the version you have installed, private ones too: [sources](https://vulcan.venizia.ai/references/atlas/sources).

A repository can publish a signed index of itself, so others start faster:
[prebuilt index](https://vulcan.venizia.ai/references/atlas/prebuilt-index).

It is a tool for development, not part of your application, and it depends on no framework and no MCP
SDK.

## Read next

- [How atlas works](https://vulcan.venizia.ai/guides/core-concepts/atlas)
- [The server](https://vulcan.venizia.ai/references/atlas/server): commands, flags and environment variables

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
