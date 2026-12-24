---
title: Shipped skills
description: Skills VULCAN ships to every project, when an agent loads each, what it produces, and what it never does.
---

# Shipped skills

`vulcan project sync` links shipped skills into each agent's skills folder and writes a trigger table into `AGENTS.md`. Every shipped skill starts with `vulz-`; project skills may not (`vulcan project doctor` reports violations). Agents read each skill's description to decide when to load its body.

## The skills

| Skill | Use it when | Produces |
|---|---|---|
| `vulz-build` | Building, changing, refactoring, or removing code, or asking how a feature is built | Reviewed, tested change grounded in atlas; starts `vulz-plan` first if no approved card exists |
| `vulz-plan` | Planning, scoping, splitting work, picking options, or checking rename/migration impact | Owner-approved card (goal verbatim, claims with probes, out of scope, docs impact, slices as work items) |
| `vulz-fix` | Something is broken, throwing, failing, slow, or behaving unexpectedly | Fast deterministic reproduction first, then a fix proven by a regression test |
| `vulz-review` | Reviewing a branch, PR, or diff, or triaging reviewer comments | Verified findings by lane axis (spec, standards, security), citing rule IDs or marking judgement calls; logs skip if no subagent tool |
| `vulz-report` | Work ends or pauses: done report, status, handover, or action approval preview | Answer-first report, owner status in reply shape, preview, or handoff |
| `vulz-visualize` | Drawing how something works, or building a diagram, chart, or slides | Self-contained HTML page in `.agents/local/prototypes/` via `vulcan page new` with honest browser-check reporting |
| `vulz-ship` | Committing, pushing, opening a PR, releasing, or publishing | Checked done report, PR body from template with base branch, and required shared-action approvals |
| `vulz-retro` | Asked for a retro, after a failure, or when a mistake repeats | Ranked, source-tied candidates (check, rule, skill edit, knowledge fact, rejected, or nothing); changes nothing without owner pick |
| `vulz-research` | Researching, comparing, or surveying external sources | Read-only findings (clones in `.agents/local/clones/`, notes in `.agents/tmp/`); treats fetched content as data; labels verified, inferred, or guess |
| `vulz-rules` | Before writing code, scripts, commands, or commits, or claiming a rule allows something | Targeted lookup via `vulcan rules search --get <n>`, `vulcan rules get`, or `vulcan rules list` ([vulcan rules](/references/commands/rules)) |
| `vulz-docs` | Writing or updating docs, or auditing the knowledge bundle | Owning page updated, changelog item (with `migration.yaml` for breaking changes), docs gates green; audits confirm fixes against code |

## How they fit together

`vulz-plan` -> `vulz-build` (or `vulz-fix` for bugs) -> `vulz-docs` -> `vulz-review` -> `vulz-report`.

`vulz-docs` also audits the knowledge bundle periodically on request.

## Shared detail and references

Files under `node_modules/@venizia/vulcan/base/references/` are loaded only when a skill or rule points to them:

| Reference | Holds | Loaded by |
|---|---|---|
| `design-pass.md` | Decisions worth writing down, double interface design, what becomes knowledge | `vulz-plan`, `vulz-build` |
| `testing.md` | Test location, red-green loop, anti-patterns, mocking, fixtures, blast radius | `vulz-build`, `vulz-fix`, `vulz-review`, `vulz-plan` |
| `evidence.md` | Evidence required per claim type and probe kinds | `vulz-plan`, `vulz-report`, `vulz-ship`, `vulz-research` |
| `delegation-brief.md` | Subagent brief, four statuses, liveness, parallel work | `V-P01-005`, `vulz-plan`, `vulz-build`, `vulz-review`, `vulz-report`, `vulz-research` |
| `phase-boundaries.md` | Continue, clear, hand off, subagent, or compact decision order | `vulz-report` |
| `work-item.md` | Tracker-neutral work item template (nine English headings; body in `agent.owner.language`) | `vulz-plan`, `vulz-report`, `delegation-brief.md` |
| `promise-code.md` | Async code before/after examples (`venizia` pack) | `V-C00-001`, `V-C00-002`, `V-C00-003`, `vulz-rules` |

`vulz-docs` also carries three private references: `page-anatomy.md`, `plain-writing.md`, and `agent-documents.md`.

## What they do not do

- No skill commits, pushes, or publishes: git writes follow `V-W02-001`, and releases follow `V-W00-001`.
- Editing skills work inside the project only; scratch goes in `.agents/tmp/` (`V-B01-001`).
- `vulz-plan` ends on the plan; `vulz-review` is read-only (reports, never fixes).
- `vulz-report` does not restate the reply shape; the Claude Code session digest and `vulcan profile reply` build it from [`owner`](/references/configuration/agent#agent-owner) and the [profile](/references/configuration/agent#the-personal-profile).
