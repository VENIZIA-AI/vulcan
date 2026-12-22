<p align="center">
  <a href="https://vulcan.venizia.ai/guides/core-concepts/knowledge-bundle">
    <img src="https://vulcan.venizia.ai/readme/vulcan-okf.webp" alt="@venizia/vulcan-okf - Generate, check and measure the knowledge bundle of a project." width="100%">
  </a>
</p>

<h1><sub><sup>@venizia/vulcan-okf</sup></sub></h1>

[![npm](https://img.shields.io/npm/v/@venizia/vulcan-okf.svg?style=flat-square&color=cb3837)](https://www.npmjs.com/package/@venizia/vulcan-okf) [![License: MIT](https://img.shields.io/badge/License-MIT-3DA639.svg?style=flat-square)](LICENSE.md) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.5.0-f472b6.svg?style=flat-square&logo=bun&logoColor=white)](https://bun.sh)

The generator, the conformance gate and the coverage report for a project's knowledge bundle in
`.agents/knowledge/`, in the [Open Knowledge Format](https://github.com/GoogleCloudPlatform/open-knowledge-format)
v0.2. `@venizia/vulcan-atlas` serves the bundle over MCP.

## Run it

It comes with `@venizia/vulcan` and reads the project it runs in:

```bash
bun node_modules/.bin/vulcan okf gen
bun node_modules/.bin/vulcan okf check --strict
```

| Command | What it does |
|---|---|
| `check` | OKF v0.2 conformance, exactly the spec. Errors fail; warnings print and never fail |
| `check --strict` | `check` plus the house rules: every link resolves, docs style, structural coverage, freshness |
| `gen` | Regenerates all source-derived content; with nothing to change it prints `gen: up to date` |
| `coverage [--min <n>]` | Reports the bundle against the source; `--min` fails below `<n>` percent |

Every rule it checks, with its message: [okf](https://vulcan.venizia.ai/references/okf/).

## Generated and hand-written

Two parts of a bundle come from source. Never edit either by hand:

1. **Whole pages**, one or more per renderer in `knowledge.okf.renderers`, by default under `reference/`.
2. **Managed regions** inside a page you write, between `<!-- okf:generated:<id> start -->` and `<!-- okf:generated:<id> end -->`.

A long file an agent reads also gets a generated contents list near its top. The id `contents` is reserved
for it: a region with that name stops `gen`. `reference/public-surface.md` is written by `vulcan atlas
surface gen`, and `gen` leaves it whole.

Your own fact becomes a renderer with `defineRenderer` from `@venizia/vulcan/okf`:
[renderers](https://vulcan.venizia.ai/references/okf/renderers) shows a complete module and the built-in ones.
`collect` reads the fact once, and `render`, `region` and `coverage` all use it, so the numbers agree. A
`render` that returns an array writes one page per entry.

## Good to know

- Links are bundle-absolute (`/x.md`, recommended) or relative. Links inside code are examples, never edges.
- Files may use LF or CRLF line endings.
- `gen` renders everything in memory first: a renderer that throws, a path outside the bundle or two renderers on one path stop it before anything is written.

## Where the code is

| Path | Role |
|---|---|
| `src/entry/cli.ts` | The `vulcan-okf` entry and command runner |
| `src/index.ts` | The public API: the OKF v0.2 conformance layer |
| `src/source/` | Source scanning and the shared fact collectors, one per fact, used by `gen` and `coverage` |
| `src/generate/`, `src/check/`, `src/coverage-report/` | The three commands |
| `src/bundle/lib.ts`, `src/spec/` | The bundle loader, and the conformance rules: pure, never throw |
| `src/project/`, `src/common/config.ts` | What is specific to a project, and the constants that hold for every one |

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
