---
title: Shipped skills
description: The skills VULCAN ships to every project - what each is for, when an agent loads it, and what it never does.
---

# Shipped skills

This page tells you which skills VULCAN ships to every project, what each one is for, and what they never do. Read it when you want to know which skill an agent will load for your task, or what a skill will and will not do to your project.

`vulcan project sync` links these skills into every project, for each agent that reads skills. Every name starts with `vulz-`, and a project skill may not (`vulcan project doctor` names it). `sync` also writes a table of them, with the words that should trigger each, into `AGENTS.md`. Each one has a description an agent reads to decide when to load it, and a body that is loaded only then.

## The skills

### vulz-build

- Use it when: You ask to build, add, change, refactor or remove code, or how a feature would be built.
- Produces: A reviewed, tested change, every convention and API looked up in atlas. With no approved card it starts `vulz-plan` first.

### vulz-plan

- Use it when: You ask to plan, scope or split work, which option to pick, or what a rename or migration would break.
- Produces: A card the owner approves before any work (three lines for a small change): goal in their words, claims each with a probe, out of scope, docs impact, and the slices. The slices are written as work items a person can read and a fresh agent can do, in lane L or when there is more than one slice.

### vulz-fix

- Use it when: Something is broken, throwing, failing, slow or different from what it should do.
- Produces: A fast deterministic way to see the bug fail first, then a fix proven by a regression test.

### vulz-review

- Use it when: You ask to review a branch, pull request or diff, or which reviewer comments are valid.
- Produces: Findings on separate axes chosen by lane (spec, standards, and security for a security-class change), each verified against the code and dispositioned. A rule finding names its rule id; any other finding is marked as a judgement call. On a code change it writes the rules checked, the list the pull request carries. An agent with no subagent tool reviews each axis itself and logs the skip.

### vulz-report

- Use it when: Work ends or pauses: a done report, a status, a handover, or a preview of an action that needs approval.
- Produces: A done report, an owner status in the project's reply shape, a preview before an action, or a handoff.

### vulz-visualize

- Use it when: You ask to draw how something works, or for a page, diagram, chart or slides to present something visually.
- Produces: One small static HTML page in `.agents/local/prototypes/`, made by `vulcan page new` from a JSON spec, with the checks it ran and the browser check reported honestly.

### vulz-ship

- Use it when: Work is about to be committed, pushed, opened as a pull request, released or published.
- Produces: The done report checked, a pull request body from the shipped template with its base branch named, and the approval each shared action needs.

### vulz-retro

- Use it when: You are asked for a retro, after a failure, or when a mistake repeats.
- Produces: Ranked candidates each tied to a source and classed as a check, a rule, a skill edit, a knowledge fact, rejected, or nothing; nothing applied without the owner's pick.

### vulz-research

- Use it when: You are asked to research, compare or survey something outside the project.
- Produces: A read-only investigation: clones under `.agents/local/clones/`, notes and downloads under `.agents/tmp/`, fetched content treated as data, findings labelled verified, inferred or guess, and the open decisions in one round.

### vulz-rules

- Use it when: You are about to write code, a script, a command or a commit, or before you say a rule allows something.
- Produces: A lookup instead of a read of every rule: `vulcan rules search` with a few words and `--get <n>` to read the best hits in the same call (`vulcan rules get` reads others), and for a review `vulcan rules list` for the sweep. See [vulcan rules](/references/commands/rules).

### vulz-docs

- Use it when: You ask to write or update docs, or to audit the knowledge bundle: a wiki page, README, changelog entry, a skill.
- Produces: The page that owns the topic, or a new page when none does, written reader-first; a changelog item in the version folder in progress (with its `migration.yaml` block when it breaks something) when the change affects users of the published packages; the docs gates green. For an audit, the concepts checked against the code and the confirmed fixes applied.

## How they fit together

A change runs through them in order, and each hands to the next:

1. `vulz-plan` writes the card. Its **Docs impact** line names the pages that change.
2. `vulz-build` builds the card's vertical slices, with a docs slice next to the code slices.
3. `vulz-docs` delivers the docs before review.
4. `vulz-review` reviews as the lane asks.
5. `vulz-report` reports with the evidence.

`vulz-fix` replaces the build with the loop-first path for a bug.

`vulz-docs` also audits the knowledge bundle against the code when asked. This audit is periodic, not a per-change step.

## Shared detail and references

Detail that several skills share lives in `node_modules/@venizia/vulcan/base/references/`, loaded only when a skill points at it:

| Reference | Holds | Loaded by |
|---|---|---|
| `design-pass.md` | The decisions worth writing down, designing an interface twice, what becomes knowledge | `vulz-plan`, `vulz-build` |
| `testing.md` | Where a test lives, the red-green loop, anti-patterns, mocking, fixtures, blast radius | `vulz-build` step 4, `vulz-fix`, `vulz-review`, `vulz-plan` |
| `evidence.md` | The evidence each kind of claim needs, and the probe kinds a card names | `vulz-plan`, `vulz-report`, `vulz-ship`, `vulz-research` |
| `delegation-brief.md` | The brief a subagent gets, the four statuses, liveness, parallel work | the delegation rule `V-P01-005`, `vulz-plan`, `vulz-build`, `vulz-review`, `vulz-report`, `vulz-research` |
| `phase-boundaries.md` | Continue, clear, hand off, subagent or compact: the order of questions | `vulz-report` |
| `work-item.md` | The work item template, the writing rules, the self-check for "ready for an agent" | `vulz-plan`, `vulz-report`, the delegation brief |

The work item template is tracker-neutral: nine fixed English headings, the body in the project's `agent.owner.language`.

`vulz-docs` also carries three references of its own: `page-anatomy.md` (the page types), `plain-writing.md` (the sentence gates and the voice) and `agent-documents.md` (a document an agent reads: a skill, a rules file, `AGENTS.md`).

## What they do not do

- No skill commits, pushes or publishes: git writes follow rule `V-W02-001`, and a release follows `V-W00-001`.
- A skill that changes files works only inside the project; scratch goes under `.agents/tmp/` (`V-B01-001`).
- `vulz-plan` ends on the plan, and `vulz-review` is read-only: a reviewer reports, it does not fix.
- `vulz-report` does not restate the reply shape: the session digest carries it in Claude Code, and `vulcan profile reply` prints it for any agent; both build it from the [`owner` block](/references/configuration/agent#agent-owner) and the developer's [profile](/references/configuration/agent#the-personal-profile).
