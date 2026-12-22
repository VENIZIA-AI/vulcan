<p align="center">
  <a href="https://vulcan.venizia.ai/references/commands/board">
    <img src="https://vulcan.venizia.ai/readme/vulcan-board.webp" alt="@venizia/vulcan-board - See every piece of work of your agents on one page." width="100%">
  </a>
</p>

<h1><sub><sup>@venizia/vulcan-board</sup></sub></h1>

[![npm](https://img.shields.io/npm/v/@venizia/vulcan-board.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan-board) [![License: MIT](https://img.shields.io/badge/License-MIT-3DA639.svg?style=flat-square)](LICENSE.md) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.5.0-f472b6.svg?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)

The VULCAN board: the flows of a project, from its event log and its pull requests. Bun-only.

Install it beside `@venizia/vulcan`, at the same version:

```bash
bun add -d --exact \
  @venizia/vulcan-board@<the version of @venizia/vulcan>
```

You run it through `vulcan`, never on its own:

| Command | What it does |
|---|---|
| `bun node_modules/.bin/vulcan board show` | Writes the board as one HTML file, by default `.agents/local/reports/board.html` |
| `bun node_modules/.bin/vulcan board serve` | Serves the board on 127.0.0.1 and pushes new events to the open page, until Ctrl+C |

The board reads `.agents/local/vulz.db` and never changes it.

- Every flag, the live page and starting it with a session: [vulcan board show](https://vulcan.venizia.ai/references/commands/board).
- Its title, logo and owner: [board configuration](https://vulcan.venizia.ai/references/configuration/board).
- How flows get on it: [the board and flows](https://vulcan.venizia.ai/guides/scenarios/board-and-flows).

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
  <sub><code>@venizia/vulcan-board</code> is part of VULCAN, built and maintained by <a href="https://venizia.ai">VENIZIA</a>.</sub>
</p>
