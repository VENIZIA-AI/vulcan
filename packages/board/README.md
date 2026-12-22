<h1 align="center">
  <a href="https://vulcan.venizia.ai/references/commands/board">
    <img src="https://vulcan.venizia.ai/readme/vulcan-board.webp" alt="@venizia/vulcan-board - See every piece of work of your agents on one page." width="100%">
  </a>
</h1>

[![npm](https://img.shields.io/npm/v/@venizia/vulcan-board.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan-board) [![License: MIT](https://img.shields.io/badge/License-MIT-3DA639.svg?style=flat-square)](LICENSE.md) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.5.0-f472b6.svg?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)

When several coding agents work in one repository, it is hard to see who does what, what is finished and
what waits for you.

The board shows it on one page. Each piece of work is a flow: a title, its steps, a state such as
`doing` or `waiting`, and its pull requests.

## Install

The board is an extra for a project that already uses
[`@venizia/vulcan`](https://www.npmjs.com/package/@venizia/vulcan). Give both the same version:

```bash
bun add -d --exact \
  @venizia/vulcan-board@<version of @venizia/vulcan>
```

## Open it

```bash
bun node_modules/.bin/vulcan board show --open
```

| Command | What it does |
|---|---|
| `board show` | Writes the board as one HTML file in `.agents/local/reports/` |
| `board serve` | Keeps a live page on your own machine that updates as the agents work, until Ctrl+C |

The board only reads: it never changes the log of your project, `.agents/local/vulz.db`.

## Put work on it

```bash
bun node_modules/.bin/vulcan flow add \
  --title "Sign in with a token" \
  --step "Token" --step "Tests"
```

[Track work with the board and flows](https://vulcan.venizia.ai/guides/scenarios/board-and-flows) shows the rest: start a
flow, finish a step, ask the owner a question.

## Read next

- [`board show` and `board serve`](https://vulcan.venizia.ai/references/commands/board): every flag, and how to start the page with a session
- [Board configuration](https://vulcan.venizia.ai/references/configuration/board): the title, logo and owner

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
