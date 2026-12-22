<h1 align="center">
  <a href="https://vulcan.venizia.ai/guides/core-concepts/knowledge-bundle">
    <img src="https://vulcan.venizia.ai/readme/vulcan-okf.webp" alt="@venizia/vulcan-okf - Generate, check and measure the knowledge bundle of a project." width="100%">
  </a>
</h1>

[![npm](https://img.shields.io/npm/v/@venizia/vulcan-okf.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan-okf) [![License: MIT](https://img.shields.io/badge/License-MIT-3DA639.svg?style=flat-square)](LICENSE.md) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.5.0-f472b6.svg?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)

Some facts about a project are not in its code: why a rule exists, how money is rounded, what must never
change. A coding agent cannot guess them.

A knowledge bundle keeps them as short Markdown pages in `.agents/knowledge/`, in the
[Open Knowledge Format](https://github.com/GoogleCloudPlatform/open-knowledge-format) (OKF) v0.2. This
package checks those pages, generates the ones that can come from the code, and reports what is missing.

## A page

```md
---
type: Concept
title: Invoicing service
description: How the service bills and delivers invoices.
---

# Invoicing service

The service bills in euros and numbers invoices
per calendar year.
```

## Run it

It comes with [`@venizia/vulcan`](https://www.npmjs.com/package/@venizia/vulcan); you do not install it
yourself. In a project set up with VULCAN:

```bash
bun node_modules/.bin/vulcan okf check --strict
```

| Command | What it does |
|---|---|
| `okf check` | Checks the pages against the format. Errors fail, warnings do not |
| `okf check --strict` | Also checks links, writing style, missing pages and pages out of date |
| `okf gen` | Writes again every page and part that comes from the code |
| `okf coverage` | Reports how much of the code has a page; `--min 80` fails below 80 percent |

[Every rule and message](https://vulcan.venizia.ai/references/okf/).

## Pages that come from the code

`gen` writes whole pages, by default under `reference/`, and marked parts inside pages you write:

```md
<!-- okf:generated:packages start -->
<!-- okf:generated:packages end -->
```

Do not edit either by hand: the next `gen` replaces it. If one page cannot be made, `gen` stops before it
writes anything.

Built-in renderers list the packages, the make targets and the source folders. For a fact of your own,
write a small module: `collect` reads the fact once, and the page, the marked part and the coverage all use
it, so they always agree. [Renderers](https://vulcan.venizia.ai/references/okf/renderers) has a complete example.

## Read next

- [Knowledge bundle](https://vulcan.venizia.ai/guides/core-concepts/knowledge-bundle): what belongs in it and how it stays fresh
- [`@venizia/vulcan-atlas`](https://www.npmjs.com/package/@venizia/vulcan-atlas): lets an agent search the pages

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
  <sub><code>@venizia/vulcan-okf</code> is part of VULCAN, built and maintained by <a href="https://venizia.ai">VENIZIA</a>.</sub>
</p>
