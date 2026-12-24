---
title: vulcan check layout
description: Check tracked source files for plural role suffixes, mixed folders, utility names, mixed-case acronyms, and long files.
---

# vulcan check layout

Scans git-tracked source files (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`) in the project's source roots and reports findings. `vulcan project doctor` runs this same check as `file-layout`.

```bash
bun node_modules/.bin/vulcan check layout [--write-baseline | --prune-baseline]
```

Run from the project root. Output prints one `warning` (new) or `info` (baselined or stale) line per item on stderr, plus a summary count.

## Source roots

- Every non-retired package path in `project.packages`.
- Every `backend`, `frontend`, and `shared` folder in `project.layout` (never `other`).
- If neither is set, every outermost folder named `src`.
- Symlink targets are not read (no `long-file` check), though their names are still checked.

## Rules

| Rule | Finding | Fails exit code |
| --- | --- | --- |
| `plural-suffix` | Role part between stem and extension (3+ letters) ends in `s` and is not allowed. | Yes |
| `mixed-folder` | Folder under a root (or root itself) has `minSubfolders`+ subfolders with tracked files (including `__tests__`) beside loose files other than `index.ts`/`index.tsx`. | Yes |
| `utility-name` | File named `utility`/`utilities`/`util`/`utils`, with one as its role part (`x.util.ts`), or inside a folder of that name (any case). | Yes |
| `acronym-name` | Non-test file exports a name spelling `API`, `GRPC`, `HTTP`, `IPC`, `JSON`, `SQL`, `UID`, or `URL` in mixed case (e.g. `HttpSender`). | Yes |
| `long-file` | Non-generated, non-test file exceeds `maxLines`. | No (warning only) |

- **Plural exceptions:** `access`, `alias`, `analysis`, `canvas`, `class`, `css`, `process`, `status`, `stories`, plus `check.layout.pluralAllow`. Irregular singulars: `aliases`, `analyses`, `classes`, `indices`, `processes`, `statuses`.
- **Tests (exempt from `long-file` and `acronym-name`):** under `__tests__/` or named `*.test.*` / `*.spec.*`.
- **Generated (exempt from `long-file`):** opening comment block (first 10 lines before non-comment) says `generated` or `do not edit` (any case), or matches `check.layout.generated`.

Configure defaults in [`check.layout`](/references/configuration/check#check-layout): `maxLines` (`600`), `minSubfolders` (`3`), `pluralAllow` (`[]`), `generated` (`[]`).

## The baseline

Commit `.configs/vulcan/layout/baseline.json` (protected by guards) to adopt the check without fixing existing findings first.

- `--write-baseline`: writes all current findings as `{ "rule", "path" }` sorted by path and exits `0`.
- `--prune-baseline`: removes stale entries, adds none, and still reports/exits `1` on new non-`long-file` findings.
- Invalid baseline entries stop the check.
- A legacy `.configs/layout-baseline.json` is not read and stops the check until moved:

```sh
mkdir -p .configs/vulcan/layout && mv .configs/layout-baseline.json .configs/vulcan/layout/baseline.json
```

## Exit codes

- `0`: all open findings are baselined or `long-file` warnings; or `--write-baseline` succeeded. Stale entries never change the exit code.
- `1`: at least one non-baselined `plural-suffix`, `mixed-folder`, `utility-name`, or `acronym-name` finding; or config/baseline error, outside a git work tree, or `git ls-files` failed (over 5 s or 256 MiB).
- `2`: bad arguments (more than one flag or unknown flag).

## See also

- [`vulcan project doctor`](/references/commands/doctor/repo-hygiene-checks#file-layout)
- [Configuration](/references/configuration/check#check-layout)
