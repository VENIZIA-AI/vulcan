---
title: Work items
description: Understand the work item, a unit of work a person can read and a fresh agent can do, and what VULCAN ships for it.
---

# Work items

A work item is a unit of work written for two readers: a person who wants to know what changes and why, and a fresh agent holding only the item and `.agents/knowledge/`.

```text
Report the build version on the health route

## Category
enhancement

## Summary
The health route also returns the service version.

## Current behaviour
The health route returns 200 with an empty body.

## Desired behaviour
Returns 200 with the configured version, or `unknown` when unset (status stays 200).

## Key interfaces
- `GET /health` route and response type (`version`).
- Application config key holding the version.

## Acceptance criteria
- [ ] C1 WHEN a client calls `GET /health` THEN the body holds the configured version (http)
- [ ] C2 WHEN no version is configured THEN the body holds `unknown` (test)
- [ ] C3 WHEN no version is configured THEN the status is still 200 (test)

## Out of scope
- Dependency checks; any other route.

## Blocked by
none

## Parent
The health route card.
```

## The structure

One title line (what changes and for whom), followed by these nine headings in this exact spelling and order. Write the body in `agent.owner.language` (English when unset).

| Heading | Holds |
| --- | --- |
| Category | `bug`, `enhancement` or `chore` |
| Summary | Outcome in one or two sentences |
| Current behaviour | What happens now |
| Desired behaviour | Expected behaviour, including edge and error cases |
| Key interfaces | Types, routes, commands, config keys (no file paths or line numbers) |
| Acceptance criteria | Checklist: one `WHEN ... THEN ...` behaviour per item with its probe |
| Out of scope | What must not change, including related neighbours |
| Blocked by | Items that truly gate this one, or `none` |
| Parent | Card or item this slice belongs to, or `none` |

## The writing rules

- Name types, routes and commands, never file paths or line numbers (code moves while items wait).
- Describe observable behaviour, not which branch to edit.
- Give every criterion a probe (for example `http`, `test`, `cli`); "works correctly" is not a criterion.
- Split criteria that join two checks with "and".
- Use terms from `.agents/knowledge/`.

Before handing an item to an agent, run the self-check in `node_modules/@venizia/vulcan/base/references/work-item.md` (listed in the [skills reference](/references/skills)). If a decision is missing, the item needs a human.

## How plans use items

`vulz-plan` splits plans into vertical slices. In lane L (or with multiple slices), it writes each slice as a work item whose acceptance criteria reuse the card's claim ids.

## What VULCAN ships, and what it does not

VULCAN ships a tracker-neutral template and the `vulz-plan` skill. It does **not** ship a tracker adapter, label strings, or commands to create or move these items in a tracker (`vulcan flow` and the board's "Work items" pane track flows, which are different).

Ready-for-agent state belongs to your tracker. With a tracker, publish items through your tooling; without one, save one file per item in `.agents/specs/` next to the card.

## See also

- [Skills reference](/references/skills)
- [The owner and the reply shape](/guides/core-concepts/owner-and-replies)
