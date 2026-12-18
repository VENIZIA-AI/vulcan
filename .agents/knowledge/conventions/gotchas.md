---
type: Gotcha
title: Gotchas
description: Non-obvious traps found while building VULCAN, and how to avoid them.
tags: [gotchas]
---

# Gotchas - non-obvious traps

| Date | Trap | How to avoid |
|------|------|--------------|
| 2026-07-20 | Deleting files deletes knowledge - nothing in this repo is committed yet, so a deleted untracked file is gone | Back up (tar) before any purge; move facts into `.agents/knowledge/` first |
| 2026-07-20 | Unanchored .gitignore pattern (`AGENTS.md`) once ignored a canonical `AGENTS.md` too | Root-only ignores must be anchored: `/AGENTS.md` |
| 2026-10-16 | Atlas's repo-mode and generator tests read the LIVE IGNIS tree (sibling checkout, or `IGNIS_ROOT` for the tests only); golden-ranking and symbol-accuracy results drift whenever IGNIS changes on `develop` | For a stable test run, set `IGNIS_ROOT` to a pinned checkout made by the IGNIS session. The shipped tools never read `IGNIS_ROOT`: they read the working directory |
| 2026-10-16 | `*-gen` targets write into the project they run in | Run them only inside the project they belong to - never from VULCAN against IGNIS (W-06) |
| 2026-10-16 | Bun 1.4.2 ignores a tsconfig `extends` that names a package | Restate the flags in every tsconfig Bun runs; keep `useDefineForClassFields: false` (no decorator in src) (reported by the IGNIS session) |
| 2026-10-16 | Bun 1.4.2 `toMatchObject` with an asymmetric matcher overwrites the checked object's property | Compare `error.message` as a string (IGNIS PR #175, reported by the IGNIS session) |
| 2026-10-17 | Bun's isolated linker does not link workspace packages at the root, so `bun run vulcan` found nothing | The root `package.json` depends on `@venizia/vulcan` through `workspace:*` |
| 2026-10-17 | `pkill -f <pattern>` also matches the shell running it when the pattern is on its own command line, killing the command | Kill a background job by its id, or use a pattern the shell line does not contain |
| 2026-10-17 | The ESLint naming convention flags a quoted snake_case property too | Map wire objects at the boundary with string-literal access (`payload['tool_input']`), never declare snake_case keys |
| 2026-10-17 | `vulcan project sync` merges settings arrays without duplicates, so an entry sync did not write survives | remove such an entry by hand, or delete a `.claude/settings.json` that holds no personal keys and re-sync |
| 2026-10-17 | Bun fails at load with `Export named 'X' not found` when a value import names something that is only a type or interface (tsc never complains) | Import types with `import type`; detect with `tsc --isolatedModules` (TS1272) and by loading `src/index.ts` under Bun (tip from a downstream project, via IGNIS) |
| 2026-10-17 | `vulcan atlas ...` runs atlas's BUILT `dist/esm/cli/main.js`, not `src/`: after a source change it still runs the old code, so a timing or parity check through `vulcan atlas` or `vulcan okf` measures the stale build | Run `make atlas` before any check through `vulcan atlas` or `vulcan okf`, or run `bun packages/atlas/src/cli/main.ts ...` to test source |
| 2026-10-17 | A folder next to a same-named file (`src/x/` and `src/x.ts`): `import './x'` or `'@/x'` resolves to the FILE, so a barrel import silently binds the wrong module (TS2459 "declares X locally, but it is not exported") | Import the folder's barrel as `./x/index` / `@/x/index` |
| 2026-10-17 | A source folder named like build output (`src/coverage/`) is silently gitignored by the `coverage/` pattern: it works locally and is missing from the commit, so CI fails on a module that "exists" (the first release run died at Build) | Name scope folders so they never match an ignore pattern; `scripts/checks/__tests__/source-tracked.test.ts` fails on any ignored source file |
| 2026-10-22 | `[install] minimumReleaseAge = 259200` in `bunfig.toml` (a 3-day gate) fails a fresh install without a lockfile whenever a floor only a younger version satisfies: ten packages on IGNIS, and VULCAN's own exact pins (oxfmt 0.74.0, oxlint 1.89.0 were 2.4 days old); a young floor is a hard error, not a fallback, and `minimumReleaseAgeExcludes` takes explicit names only (`"@venizia/*"` exempts nothing; `bun x` is not gated) | Do not add the gate: it conflicts with floors at the latest. `init` writes only `telemetry = false` |
| 2026-10-28 | The scratchpad folder an agent tool offers a session (`/tmp/claude-<uid>/<project>/<session>/scratchpad`) is under `/tmp`, and the tool's own text says to use it; two subagents followed that line over `V-B01-001` and the owner was asked to approve each command. The subagent card said "never /tmp" but not that the scratchpad is under it, and `V-B01-001` called the tool's own files out of reach | The card, `V-B01-001` and the digest name the scratchpad; `guard-outside` denies a write under `/tmp/claude-<digits>/<project>/<session>/scratchpad` with the place to use; a brief names one folder under `.agents/local/` and forbids the scratchpad (#546) |
| 2026-12-07 | Claude Code reads the hooks of `.claude/settings.json` once, at session start: a `sync` that swaps the three guard entries for one (or back) does not reach a session that is already open, and the new entry over a pin without `guard.ts` locks the session out | Restart the session after `sync`; `sync` writes the three old entries while the pin has no `guard.ts` or is not installed, so move the pin first |
