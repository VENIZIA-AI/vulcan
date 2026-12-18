---
title: Knowledge bundle
description: Store project facts in the Open Knowledge Format, validate them with okf, and keep them fresh.
---

# Knowledge bundle

The knowledge bundle holds the facts and constraints the code does not show.
Project facts live as small markdown files under `.agents/knowledge/` in the Open Knowledge Format (OKF).
For a step-by-step walkthrough, see [First day with VULCAN](/guides/get-started/first-day).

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

Links can use bundle-absolute paths with a leading slash and the `.md` extension, such as `[Invoicing](/billing/invoicing.md)`.

## What goes where

The knowledge bundle lives at `.agents/knowledge/` by default:

| Path | Purpose | Rules |
|---|---|---|
| `index.md` | Root bundle entry point | Carries no frontmatter except `okf_version` at root |
| `<section>/<name>.md` | Curated concepts | Requires YAML frontmatter with a non-empty `type` |
| `reference/` | Generated reference pages | Derived from source code by `vulcan okf gen` |

## Checking it

Run `vulcan okf check` to validate conformance to the Open Knowledge Format v0.2 specification, and add `--strict` for the project house rules.
Both forms exit with code 0 on success and exit with code 1 on errors. Warnings do not change the exit code.

| Command | What a failure looks like |
|---|---|
| `vulcan okf check` | `.agents/knowledge/overview/example.md: §11.2 missing or empty top-level type` |
| `vulcan okf check --strict` | `.agents/knowledge/overview/example.md: broken link -> /overview/missing.md` |

What each one checks:

- `vulcan okf check` validates OKF conformance. Every concept needs parseable frontmatter with a non-empty `type`. `index.md` carries no frontmatter except `okf_version` at the root. Soft guidance (status, timestamps, actors) prints as warnings and does not fail.
- `vulcan okf check --strict` adds eight groups of house rules: broken links, style (hyphens and brand casing), structural coverage, managed regions, generated pages, contents lists, changelog package declarations and code in the wiki. It also prints warnings about wiki tables and `docs-code: off` regions, which never fail it. The brand rule applies only to an all-capitals brand of two or more letters.

## Generated pages

`vulcan okf gen` derives reference pages from source code through renderers, which write whole pages or parts of pages.
Whole pages come only from the renderers listed in `knowledge.okf.renderers` (default `[]`).
The command also fills the [regions](/references/okf/renderers#regions) listed in `knowledge.okf.regions`; a region may use a built-in renderer that `renderers` does not list. It writes contents lists even when neither is configured.

To enable `makefile-targets`, add this line inside the `knowledge` object (`.configs/vulcan/knowledge.mts` in a project made by `init`):

```ts
okf: { renderers: ['makefile-targets'] }
```

Only pages whose renderer calls `page.note` carry this notice:

```md
> Generated from source - do not edit; run `make okf-gen`.
```

The built-in renderers that write pages add it (`packages-table` fills only a region).
A custom module writes its whole content, so it decides whether to add the notice.
A built-in renderer may add a link to a related concept after the notice.
Regions get no notice.

For built-in renderers and custom modules, see [okf renderers](/references/okf/renderers).

## Coverage

`vulcan okf coverage` audits curated concepts against directory axes configured under `knowledge.okf.coverage`.
An axis is a named directory pattern in that key; each directory it matches, except excluded or denylisted ones, needs a concept.
With no axes configured (default `[]`), the report prints `structural: 0/0  100%` because zero directories are expected.
For axis configuration and threshold gates, see the [okf reference](/references/okf/).

## Keeping it in step

Rule `V-P00-001`: when a fact changes, update `.agents/knowledge/` in the same change.

To audit concepts against repository code, ask your agent to audit the knowledge bundle.
The `vulz-docs` skill does it.

The skill treats source code as ground truth.
Every finding cites a `file:line` witness.
The skill reports confirmed changes and does not commit edits.

The audit starts by running `vulcan okf gen`.

Before finishing, the skill runs closing gates:

1. `vulcan project doctor`
2. `vulcan okf check --strict`
3. the project's docs build, when it has one

Then the skill runs `vulcan okf coverage --min 100`.

## See also

- [First day with VULCAN](/guides/get-started/first-day)
- [The okf reference](/references/okf/)
- [okf renderers](/references/okf/renderers)
