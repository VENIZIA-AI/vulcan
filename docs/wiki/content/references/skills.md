---
title: Shipped skills
description: The skills VULCAN ships to every project - what each is for, when an agent loads it, and what it never does.
---

# Shipped skills

This page tells you which skills VULCAN ships to every project, what each one is for, and what they never do. Read it when you want to know which skill an agent will load for your task, or what a skill will and will not do to your project.

`vulcan project sync` links these skills into every project, for each agent that reads skills. A project cannot shadow their names (`vulcan project doctor` names a clash). Each one has a description an agent reads to decide when to load it, and a body that is loaded only then.

## The skills

### build-a-feature

- Use it when: You build, add or implement something, or ask how a feature would be built.
- Produces: A reviewed, tested change, every convention and API looked up in atlas, the diff checked against the rules.

### plan-a-change

- Use it when: You plan, scope or spec a change, weigh options before anyone builds, or the work is more than a small obvious edit.
- Produces: A card the owner approves before any work (three lines for a small change): goal in their words, claims each with a probe, out of scope, docs impact, and the slices. The slices are written as work items a person can read and a fresh agent can do, in lane L or when there is more than one slice.

### fix-a-bug

- Use it when: Something is broken, throwing, failing, slow or different from what it should do.
- Produces: A fast deterministic way to see the bug fail first, then a fix proven by a regression test.

### review-a-change

- Use it when: You review a change or pull request, or merge work that touches many files, the rules or security.
- Produces: Findings on separate axes chosen by lane (spec, standards, and security for a security-class change), each verified against the code and dispositioned. A rule finding names its rule id; any other finding is marked as a judgement call.

### report-back

- Use it when: You report, give a status, preview an action, put options and a question to the owner, or pass work on.
- Produces: A done report, an owner status in the project's reply shape, a preview before an action, or a handoff.

### visualize-work

- Use it when: You are asked to show, present, explain, diagram or compare something, or a page reads faster than Markdown.
- Produces: One small static HTML page in `.agents/local/prototypes/`, made by `vulcan page new` from a JSON spec, with the checks it ran and the browser check reported honestly.

### ship

- Use it when: Work is finished and about to be committed, pushed, opened as a pull request, released or handed over.
- Produces: The done checklist walked (lane M and above), a pull request body (smallest visual, before and after, rules checked, checks, door call), public claims backed by a probe, shared actions approved in the owner's words.

### retro

- Use it when: You are asked for a retro, after a failure, or when a mistake repeats.
- Produces: Ranked candidates each tied to a source and classed as a check, a rule, a skill edit, a knowledge fact, rejected, or nothing; nothing applied without the owner's pick.

### research

- Use it when: You are asked to research, compare or survey something outside the project.
- Produces: A read-only investigation: clones under `.agents/local/clones/`, notes and downloads under `.agents/tmp/`, fetched content treated as data, findings labelled verified, inferred or guess, and the open decisions in one round.

### docs-update

- Use it when: You update the wiki or the docs after a change, or sync or audit the knowledge bundle against the code.
- Produces: The page that owns the topic refreshed, or a new page when none does; a changelog entry when the change affects users of the published packages; the docs gates green. For an audit, the concepts checked against the code and the confirmed fixes applied.

### docs-writing

- Use it when: You write or edit a page, README, guide, reference or changelog entry, or simplify existing docs.
- Produces: Reader-first prose, self-audited against the skill's sentence rules and mechanical checks.

## How they fit together

A change runs through them in order, and each hands to the next:

1. `plan-a-change` writes the card. Its **Docs impact** line names the pages that change.
2. `build-a-feature` builds in vertical slices, with a docs slice next to the code slices.
3. `docs-update` delivers the docs before review.
4. `review-a-change` reviews as the lane asks.
5. `report-back` reports with the evidence.

`fix-a-bug` replaces the build with the loop-first path for a bug.

`docs-update` also audits the knowledge bundle against the code when asked. This audit is periodic, not a per-change step.

## Shared detail and references

Detail that several skills share lives in `node_modules/@venizia/vulcan/base/references/`, loaded only when a skill points at it:

| Reference | Holds | Loaded by |
|---|---|---|
| `design-pass.md` | The decisions worth writing down, designing an interface twice, what becomes knowledge | `plan-a-change`, `build-a-feature` step 3 |
| `testing.md` | Where a test lives, the red-green loop, anti-patterns, mocking, fixtures, blast radius | `build-a-feature` step 5, `fix-a-bug`, `review-a-change`, `plan-a-change` |
| `evidence.md` | The evidence each kind of claim needs, and the probe kinds a card names | `plan-a-change`, `report-back`, `ship`, `research` |
| `delegation-brief.md` | The brief a subagent gets, the four statuses, liveness, parallel work | the delegation rule `V-P-12`, `plan-a-change`, `build-a-feature`, `review-a-change`, `report-back`, `research` |
| `phase-boundaries.md` | Continue, clear, hand off, subagent or compact: the order of questions | `report-back` |
| `work-item.md` | The work item template, the writing rules, the self-check for "ready for an agent" | `plan-a-change`, `report-back`, the delegation brief |

The work item template is tracker-neutral: nine fixed English headings, the body in the project's `agent.owner.language`.

`docs-writing` also carries `references/agent-documents.md`: the method for a document an agent reads (a skill, a rules file, `AGENTS.md`).

## What they do not do

- No skill commits, pushes or publishes: git writes follow rule `V-W-01`, and a release follows `V-W-06`.
- A skill that changes files works only inside the project; scratch goes under `.agents/tmp/` (`V-B-08`).
- `plan-a-change` ends on the plan, and `review-a-change` is read-only: a reviewer reports, it does not fix.
- `report-back` does not restate the reply shape: the session digest carries it, built from the [`owner` block](/references/configuration/#agent-owner) and the developer's [profile](/references/configuration/#the-personal-profile).
