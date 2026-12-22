<p align="center">
  <a href="https://vulcan.venizia.ai">
    <img src="docs/wiki/content/public/readme/vulcan.webp" alt="VULCAN - Guide your coding agents. VULCAN forges the contract." width="100%">
  </a>
</p>

<h1 align="center"><sub><sup>VULCAN</sup></sub></h1>

<div align="center">

[![Docs](https://img.shields.io/badge/Docs-vulcan.venizia.ai-2563EB.svg?style=flat-square)](https://vulcan.venizia.ai)
[![npm](https://img.shields.io/npm/v/@venizia/vulcan.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan)
[![License: MIT](https://img.shields.io/badge/License-MIT-3DA639.svg?style=flat-square)](LICENSE.md)
[![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.5.0-f472b6.svg?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6.svg?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[Documentation](https://vulcan.venizia.ai) &#8226;
[Adopt VULCAN](https://vulcan.venizia.ai/guides/get-started/adopt-vulcan) &#8226;
[References](https://vulcan.venizia.ai/references/) &#8226;
[Changelog](https://vulcan.venizia.ai/changelogs/)

</div>

VULCAN is the rules and workflow center for the coding agents in your repository. One pinned
devDependency and one config file give every project the same rules, guards, skills, project knowledge
and search.

## Install

```bash
bun add -d --exact \
  @venizia/vulcan@next \
  @venizia/dev-configs@next
bun node_modules/.bin/vulcan project init
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor
```

`doctor` fails with `[scaffold]` until you describe the project in `.agents/knowledge/index.md` and
delete the `vulcan:scaffold` line; it is the first item `init` lists under `left to do`.

VULCAN needs Bun 1.5.0 or newer. Always run `bun node_modules/.bin/vulcan`: the unscoped npm name
`vulcan` belongs to an unrelated package.

| You have | Start with |
|---|---|
| An existing project | [Adopt VULCAN](https://vulcan.venizia.ai/guides/get-started/adopt-vulcan) |
| Nothing yet | `bun x @venizia/vulcan@next project init --preset ignis@next`: [start a new project](https://vulcan.venizia.ai/guides/scenarios/new-project) |

## A guard at work

A guard is a hook that runs before the agent acts. This one reads a force-push to `main` and refuses it:

```bash
echo '{"tool_name":"Bash","tool_input":{"command":"git push --force origin main"}}' \
  | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
```

The agent gets `"permissionDecision": "deny"` with this reason:

```text
This command is refused by the base rules:
  - V-W00-001: force-pushing to 'main'

Hand the exact command to the owner instead (V-W00-001); VULCAN_GUARDS=off switches the guards off for a session.
```

The guards stop accidental commands; they are not a sandbox.

## What you get

- **48 base rules**, one file each, and the ones not to skip in `AGENTS.md`: [rules and slots](https://vulcan.venizia.ai/guides/core-concepts/rules-and-slots).
- **Guards** that ask or refuse before a database write, a deploy or a force-push: [hooks and guards](https://vulcan.venizia.ai/guides/core-concepts/hooks-and-guards).
- **11 skills** an agent loads when the task fits, and a work item format: [skills](https://vulcan.venizia.ai/references/skills), [work items](https://vulcan.venizia.ai/guides/core-concepts/work-items).
- **Replies that follow the reader**, in the owner's language: [the owner and the reply shape](https://vulcan.venizia.ai/guides/core-concepts/owner-and-replies).
- **A knowledge bundle and a search server** for your docs and symbols: [knowledge bundle](https://vulcan.venizia.ai/guides/core-concepts/knowledge-bundle), [atlas](https://vulcan.venizia.ai/guides/core-concepts/atlas).
- **Seven coding agents**: Claude Code, omp, pi, Antigravity, Codex, Cursor and Copilot. The guards are not yet verified on the last three: [coding agents](https://vulcan.venizia.ai/references/agents).

It is not a tooling OS: it does not build, deploy or run your code.

> [!NOTE]
> The stable line is 0.5. VULCAN is before 1.0, so the config and the commands can still change. Read the
> [changelog](https://vulcan.venizia.ai/changelogs/) before upgrading.

## Packages

All of them carry the same version. A project depends on `@venizia/vulcan`, and adds the board when it wants the page.

| Package | What it is | npm |
|---|---|---|
| [`@venizia/vulcan`](packages/cli/) | The `vulcan` CLI and the shipped base: rules, skills, hooks, templates | [![npm](https://img.shields.io/npm/v/@venizia/vulcan.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan) |
| [`@venizia/vulcan-atlas`](packages/atlas/) | An MCP server that searches a project's wiki, changelogs and knowledge | [![npm](https://img.shields.io/npm/v/@venizia/vulcan-atlas.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan-atlas) |
| [`@venizia/vulcan-okf`](packages/okf/) | Knowledge-bundle tooling for the [Open Knowledge Format](https://github.com/GoogleCloudPlatform/open-knowledge-format) v0.2 | [![npm](https://img.shields.io/npm/v/@venizia/vulcan-okf.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan-okf) |
| [`@venizia/vulcan-board`](packages/board/) | The board: the pieces of work of your agents on one page | [![npm](https://img.shields.io/npm/v/@venizia/vulcan-board.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan-board) |

## Contributing

Pull requests target `develop`. Read [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
and [SECURITY.md](SECURITY.md); agents start at [`AGENTS.md`](AGENTS.md).

MIT licensed - see [LICENSE.md](LICENSE.md).
Questions: [GitHub Issues](https://github.com/VENIZIA-AI/vulcan/issues) &#8226; developer@venizia.ai

---

<p align="center">
  <a href="https://venizia.ai">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://venizia.ai/assets/logo-white.svg">
      <img src="https://venizia.ai/assets/logo.svg" alt="VENIZIA" height="28">
    </picture>
  </a>
  <br>
  <sub>VULCAN is built and maintained by <a href="https://venizia.ai">VENIZIA</a>.</sub>
</p>
