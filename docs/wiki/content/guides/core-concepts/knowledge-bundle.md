---
title: Knowledge bundle
description: Store project facts in the Open Knowledge Format, validate them with okf, and keep them fresh.
---

# Knowledge bundle

The knowledge bundle holds the facts and constraints the code does not show, stored as small markdown files under `.agents/knowledge/` in the Open Knowledge Format (OKF). For a step-by-step walkthrough, see [First day with VULCAN](/guides/get-started/first-day).

## What a concept looks like

Every concept file requires parseable YAML frontmatter with a non-empty `type`:

```md
---
type: Concept
title: Invoicing service
description: How the service bills and delivers invoices.
---

# Invoicing service

The service bills in euros and numbers invoices per calendar year.
```

Links can use bundle-absolute paths with a leading slash and `.md`, such as `[Invoicing](/billing/invoicing.md)`.

| Path | Purpose | Rules |
|---|---|---|
| `index.md` | Root bundle entry point | No frontmatter except `okf_version` at the root |
| `<section>/<name>.md` | Curated concepts | YAML frontmatter with a non-empty `type` |
| `reference/` | Generated reference pages | Written by `vulcan okf gen` |

## Checking it

Both check modes exit with code `0` on success and `1` on errors. Warnings print without changing the exit code.

- **`vulcan okf check`:** validates OKF v0.2 conformance (frontmatter `type`, `index.md` restriction). Soft guidance (status, timestamps, actors) prints as warnings.
- **`vulcan okf check --strict`:** adds eight groups of house rules: broken links, style (hyphens and brand casing), structural coverage, managed regions, generated pages, contents lists, changelog package declarations and code in the wiki. Warnings about wiki tables and `docs-code: off` regions never fail it. The brand rule applies only to an all-capitals brand of two or more letters.

## Generated pages

`vulcan okf gen` writes reference pages and regions from source code:

- Whole pages come only from renderers listed in `knowledge.okf.renderers` (default `[]`).
- [Regions](/references/okf/renderers#regions) come from `knowledge.okf.regions`, and may use a built-in renderer not listed in `renderers`.
- Contents lists are updated even when neither is configured.

Only pages whose renderer calls `page.note` carry the generated-from-source notice. Built-in page renderers add it (`packages-table` fills only a region); custom modules decide for themselves. Regions get no notice. See [okf renderers](/references/okf/renderers) for built-in renderers and custom modules.

## Coverage

`vulcan okf coverage` audits curated concepts against directory axes in `knowledge.okf.coverage`. Each matched directory (except excluded or denylisted ones) needs a concept. With no axes configured (default `[]`), it prints `structural: 0/0  100%` because zero directories are expected. See the [okf reference](/references/okf/) for axis config and threshold gates.

## Keeping it in step

Rule `V-P00-001`: when a fact changes, update `.agents/knowledge/` in the same change.

To audit concepts against source code, ask your agent to use the `vulz-docs` skill. It treats source code as ground truth, cites `file:line` witnesses and never commits edits. It starts with `vulcan okf gen`, runs `vulcan project doctor`, `vulcan okf check --strict` and the project's docs build (when present), then runs `vulcan okf coverage --min 100`.

## See also

- [First day with VULCAN](/guides/get-started/first-day)
- [The okf reference](/references/okf/)
- [okf renderers](/references/okf/renderers)
