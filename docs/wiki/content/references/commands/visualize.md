---
title: vulcan page new
description: Render one self-contained static HTML page from a JSON spec inside .agents/local/prototypes/.
---

# vulcan page new

`vulcan page new <spec.json>` validates a JSON spec and writes one offline, self-contained HTML page to `.agents/local/prototypes/<name>.html` (never published; no network, font files, icon fonts, or external images). Run it from the project root.

| Command | Action |
| --- | --- |
| `vulcan page new <spec.json>` | Render page named from `<spec.json>` |
| `vulcan page new <spec.json> --out <name>` | Render with explicit name |
| `vulcan page schema` | Print the spec's JSON Schema (no project required) |

Page names drop directory/extension, lowercase, collapse non-`[a-z0-9-]` runs to `-`, truncate to 64 chars, and trim outer dashes. If empty, exits `1`.

## Validation and safety checks

Before writing, the command checks:

- **Spec:** schema shape, limits, unique IDs, valid arrow/step/link targets, one box per cell, scores matching criteria, chart values matching labels.
- **Security:** escapes all spec text, adds a CSP allowing only its own single style block and two executable scripts, blocks disallowed tags/attributes/inline styles/handlers, and allows only `https:` or same-page links.
- **Contrast:** checks the accent against light and dark backgrounds (fails if insufficient).
- **Size:** warns over **80 KB**, refuses over **150 KB** (typical page: 30 to 60 KB).
- **Prose:** warns on sentences over **30 words** (splits on `.`, `!`, `?`, `;`, `:`; skips `lines`, `href`, `chrome`, `source`, `accent`, `accentDark`, `accentText`, and decision `detail`).

Writes are atomic: a failed render never overwrites an existing page. The output path prints to stdout; warnings, size, checks run, and a reminder that **no browser check ran at 390 and 1280 px** print to stderr.

## Spec kinds

Parts render in fixed order inside a 960 px column (1120 px for figures). See [`vulz-visualize`](/references/skills) for authoring guidance.

- **Status and handoff:** status header, numbered actions, decision cards (2 to 3 options, exactly 1 recommended), step rows (done muted, next tinted, states with icon + screen-reader word), and `sections` (lists of >8 items of <=40 chars use two columns above 860 px).
- **Flow and architecture:** boxes and labeled arrows on a grid or layers. Flow adds Play/Pause (when arrows and >1 step exist) and step-highlight buttons; architecture has no Play button or box state words.
- **Compare:** two approaches in one figure (added edges heavy solid `+`, removed dotted `-`). Refused if no edge differs.
- **Sources and terms:** `source` requires `repo`, 40-char `commit`, relative `path` (no leading `~`, `..`, `://`, or `%`), and optional `lines`. Unused `terms` warn; duplicate `terms` fail.
- **Sequence, lifecycle, tree:** participant lanes, state machines, and trees up to 4 levels deep.
- **Comparison:** criterion scores (1 to 5), totals, pros/cons, exactly 1 recommended option.
- **Idea map, explainer, timeline, decision record:** idea clusters, numbered steps on a rail, dated items, and context/options/decision/consequences.
- **Findings:** KPI tiles plus bar, line, donut, stack, meter, and table charts. Auto-selects line (>=3 date/time labels), stat line (<=3 values), or sorted bars (folds >8 bars into top 7 + `Other` unless all labels start with a number or bound like `<10`). Stacks fold after 5 series into `Other`; donuts >5 parts become ranked bars. Non-table charts include a table view.
- **Before and after:** two-column diff with `+`/`-` highlights.

## Display, theme, and language

- Light/dark follows system with a remembered toggle. Narrow screens fall back from figures to lists; wide figures always show as lists on screen and as figures in print.
- Pages with `strip`, steps, actions, or decisions are read-only; all other pages add a **Present** slide mode (hidden <=520 px; supports `?present=1`, arrow keys, Space, Page Up/Down, Home/End, Escape).
- **Accent priority:** (1) spec `accent` (`accentDark`/`accentText` apply only with `accent`); (2) project [`theme`](/references/configuration/common#common-theme) from `.agents/local/vulcan.manifest.json`, falling back to `.agents/atlas.manifest.json` only if the local file is missing or unreadable as a small regular file (bad JSON or missing `theme` does **not** fall back); (3) `venizia` preset.
- **Language:** follows your [profile](/references/commands/profile), else English (specs cannot override). Built-in labels cover English and Vietnamese; override other languages via `chrome`.

## Exit codes

| Code | When |
| --- | --- |
| `0` | Page (or schema) written |
| `1` | Missing/unreadable spec, invalid JSON or spec, bad/duplicate `--out`, empty cleaned name, missing/symlinked `.agents/local/` (run `vulcan project sync` first), symlinked/non-directory `prototypes/`, or write error |
