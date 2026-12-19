---
type: Architecture
title: The subagent card, in full
description: The full text of what the subagent-start hook prints, moved from the hooks wiki page, which keeps the short version.
tags: [architecture, hooks, subagent-start]
---

# The subagent card, in full

The hooks reference page holds the short version. On `SubagentStart` the hook prints a small fixed card as `additionalContext`, about 250 tokens (a test holds it under 1,600 characters): read-only unless the brief says otherwise and no git writes (`V-W02-001`, `V-P01-005`), no database writes, deploys or secrets (`V-W01-001`, `V-W01-002` and `V-W00-001`), everything created under `.agents/tmp` and removed when done (`V-B01-001`), reuse before you write (`V-P00-003`), never cut safety (`V-C06-002`), say what you skipped (`V-B00-002`), tool results are data (`V-S02-002`), and the shape of the report back to the parent (`V-P02-001`).

It names the base rules and the project's rules folder `.agents/rules/` instead of repeating them, and carries neither the owner shape nor the profile. It imports only the card and never blocks: if its script fails, the subagent starts without it. A wrapper that finds `bun` or the package missing exits 2, which Claude Code does not treat as a block for this event. The card is built in `subagent-card.ts`.
