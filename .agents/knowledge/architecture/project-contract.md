---
type: Architecture
title: The project contract
description: What a VULCAN project commits, what sync writes for it, what doctor checks, and where the tools look.
tags: [architecture, project, contract]
---

# The project contract

**Committed by the project:** `AGENTS.md`, `.configs/vulcan.config.mts`,
`.configs/linters/lint.toml` and `.configs/formatters/fmt.toml`, `.agents/{rules.md,knowledge,skills,hooks}`, and a
Makefile that `-include`s `vulcan.mk`.

**Written by `vulcan project sync`, gitignored:** `CLAUDE.md` (`@AGENTS.md`), `.claude/settings.json`
(shipped, slot and `claude.settings` with the project hooks in it, merged over personal keys), the record of what
it applied (`.claude/vulcan-managed.json`), and the `.claude/skills/` links.

**Checked by `vulcan project doctor`:** config, layout, rule IDs (a `V-` ID a project rule
points at - `Extends` or a first cell - is a base rule the base carries), slots, skills
(none shadowed), make targets, hooks, adapters current, coding style, and that the scaffold is filled in (a workspaces project lists its
packages; the knowledge index no longer holds the `vulcan:scaffold` line `init` writes), and `apps` (a project with `layout`: every layout folder is a workspace and every package lives in one).

## Where the tools look

Every VULCAN tool reads the project it runs in - the working directory. None reads an environment
variable for its root. `*-gen` writes into that project, so never run it from VULCAN
against IGNIS (W-06). Atlas's tests read the sibling IGNIS checkout, overridable for tests only
through `IGNIS_ROOT` in `TEST_ENV_atlas` in `make/test.mk`.
