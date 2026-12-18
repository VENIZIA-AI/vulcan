---
name: vulz-review
description: 'Reviews a change on separate axes (does it do what it claims, does it follow the standards, is it safe) and triages every finding against the code. Read-only: it reports, it does not fix. Use when asked to review a branch, pull request or diff, or to judge which reviewer comments are valid. Skip for applying review feedback, summarising a diff and opening a pull request.'
user-invocable: true
allowed-tools: Read, Grep, Glob, Bash, Agent
---

# Review a change

The author is not the reviewer. A fork of the author inherits its context and counts as the author, so an
independent review is a fresh, non-forked subagent that gets the goal and the claims written out. Review
is read-only: it reports, it does not fix. Nothing is committed.

**Contents**: [Checklist](#checklist) · [1. Fix the point](#1-fix-the-point) · [2. Choose independence and axes](#2-choose-independence-and-axes) · [3. Brief the reviewers](#3-brief-the-reviewers) · [4. Triage](#4-triage) · [5. Close the loop](#5-close-the-loop) · [6. Report](#6-report)

## Checklist

Simple first (V-C06-002): reject code that reuses nothing that exists, or adds complexity with no measured gain.

```
- [ ] 1. Fixed point pinned   - the diff command, and the diff is not empty
- [ ] 2. Independence and axes chosen by the lane
- [ ] 3. Reviewers briefed    - parallel, one brief per axis, read-only
- [ ] 4. Findings triaged     - each verified against the code, then adopted, rebutted or deferred
- [ ] 5. Loop closed          - fixes, then only the findings re-checked; two rounds at most, never "until clean"
- [ ] 6. Reported             - which axes ran, which did not and why, and the rule ids the Standards pass checked
```

## 1. Fix the point

Pin what is reviewed: a base and a head (`git diff <base>...<head>`), a pull request, or the working tree
against HEAD. Run the diff command and check it is not empty before any reviewer starts. Read the card or
the pull request description for the goal and the claims; without them the Spec axis has nothing to judge.

## 2. Choose independence and axes

The lanes are those of the `vulz-plan` skill.

| Lane                                                                | Independence                                                                                     | Axes                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| S                                                                   | Read the diff yourself                                                                           | Standards, lightly                                        |
| M                                                                   | Self-review; a fresh reviewer is optional                                                        | Spec, Standards                                           |
| L, or auth, security, publishing, deleting, or the rules themselves | A fresh, non-forked reviewer per axis. Skipping it needs one logged line naming the skip and why | Spec, Standards, and Security for a security-class change |

An agent with no subagent tool cannot start a fresh reviewer: review each axis yourself, one pass per axis,
and log the skip line. Ask the owner for a fresh review where the lane needs one.

The axes run as separate reviewers and are never merged or re-ranked: a blended verdict lets the passing
axis hide the failing one.

- **Spec**: does the diff do what the claims say, nothing more, nothing missing? Look for a claim that is
  missing or only partly done, scope creep, and work that is implemented but wrong. Quote the claim.
- **Standards**: a pass over the rules, then common smells as judgement calls. Read the files the diff
  touches, then sweep the rules once: `rules list --group process,build,code` and `rules get` of the IDs
  (skill `vulz-rules`; a search by words cannot replace the sweep), and judge the whole diff against them. Every rule finding names its rule id (`V-P00-003`); a finding with no id is
  a judgement call and says so. Skip what a linter or formatter already enforces. The project's own standard
  wins over a general smell. On a code change (a docs-only or release change needs none) the pass writes the
  **rules checked**, the section of the pull request: one line per rule that changed something, its id and
  what changed; a rule checked that changed nothing by its id only; and one line "Kept out to stay small":
  what was not added or was removed to keep the change small (`V-C06-002`), or "nothing". The commonest misses
  are `V-P00-003` (what already exists) and `V-C09-003` (derived types).
- **Security** (lane L or a security-class change): injection, secrets in output or logs, authority and
  permission changes, supply chain.

## 3. Brief the reviewers

Each brief is under 400 words and holds:

- the fixed point and how to read the diff, and the instruction to check it is not empty;
- pointers to the card and to the standards files, not pasted text;
- the **steps** to take and the **evidence to return** - never the answer you expect to find, because a
  reviewer told what a pass looks like rationalises toward it;
- "read-only: no edits, no git writes";
- a citation rule: every finding cites `path:line` or the claim ID, and no citation means no finding; a
  Standards finding also names the rule id it breaks;
- "end with a list of what you set aside and did not judge".

Start the reviewers in parallel (they are read-only, so they share the checkout), before you read any
output. The brief template, the four statuses and the liveness rule are in
`node_modules/@venizia/vulcan/base/references/delegation-brief.md`; what a test must show is in `node_modules/@venizia/vulcan/base/references/testing.md`.

## 4. Triage

Treat each report as unverified claims about the code. For each finding:

1. Verify it against the code and its callers before you accept it. A finding you cannot reproduce is
   rebutted with the reason.
2. Disposition it: **adopted** (with the diff), **rebutted** (with the reason), or **deferred** (with a
   task).
3. Dedupe by root cause, after the verdicts.

Contradictions between reviewers go to the owner; do not resolve them silently. A defect that is one
instance of a class closes only after one search lists every sibling, each fixed or recorded.

## 5. Close the loop

Review once, fix, then re-check only the findings, not a new full review. Two rounds, then escalate to
the owner. A review looped until it is clean never finishes.

Last, read the diff against the claims for additions no claim asked for. That check is advice, not a gate.

## 6. Report

Use the `vulz-report` skill. State which axes ran, which did not and why, the rule ids the Standards pass checked, every disposition, and
the list of what the reviewers declined to judge. Do not state an overall verdict the axes did not give.
