---
name: vulz-report
description: "Shapes a message to the owner or the next agent: the answer first, then what is blocked, what needs the owner, and which claims were verified. Use when work ends or pauses: a done report, a status, a handover, or a preview of an action that needs approval. Skip for plan cards (vulz-plan), pages (vulz-visualize), the pull request body (vulz-ship) and documentation (vulz-docs)."
user-invocable: true
allowed-tools: Read, Write, Edit, Grep, Glob, Bash
---

# Report back

A report is a claim about the work, and a claim needs evidence. Say what was done, what proves it, what
was not checked and what you need from the reader. Lead with the answer (V-P02-001).

**Contents**: [Checklist](#checklist) · [1. Pick the mode](#1-pick-the-mode) · [2. Done report](#2-done-report) · [3. Owner status](#3-owner-status) · [4. Preview](#4-preview) · [5. Handoff](#5-handoff) · [6. Send](#6-send)

## Checklist

```
- [ ] 1. Mode picked        - done, status, preview or handoff
- [ ] 2. Evidence in hand   - each claim has a probe run in this session, or is said to be unverified
- [ ] 3. Written            - the answer first, the shape of the mode below
- [ ] 4. Checked            - nothing claimed that no probe shows; the unverified named
- [ ] 5. Sent               - a long report in a file, the message carrying its path
```

## 1. Pick the mode

| Mode | When | Reader |
|---|---|---|
| Done report | Work ends, at any lane above S (the lanes are in `vulz-plan`) | the owner or the next agent |
| Owner status | The owner asks where things stand, or you reach a decision | the owner |
| Preview | Before an action that needs approval | the owner |
| Handoff | Work passes to another session or context | the next agent |

Lane S ends with one line: what changed and the command that proved it.

## 2. Done report

Each part is a table or a short list, in this order:

1. **Claims closed**: each claim of the card with its evidence stub (the command and its result, the test
   name, the commit). A defect fixed was looked for elsewhere too (the class sweep): each sibling fixed or
   recorded. What counts as evidence for each kind of claim is in
   `node_modules/@venizia/vulcan/base/references/evidence.md`.
2. **Checks**: every gate you ran and its result, quoted from this session.
3. **Docs**: the docs gates, and the pages that changed, or `none` with the reason.
4. **Review**: the dispositions from the `vulz-review` skill, or why no independent review ran.
5. **Asks**: what the owner asked for, each met, skipped with a reason, or surfaced; and **Open**, the
   card's open decisions, empty or each named for the owner.
6. **Not verified**: what you did not run or could not check, stated plainly.
7. **Left behind**: what you removed from `.agents/local/` and what you kept, and why (V-B01-001); each
   `SHORTCUT:` you added, or `none` (V-B00-002).
8. **Subagents**: which ran, for what, and what each returned.

Rules of evidence:

- "Should work" is never evidence. An unavailable verifier is reported as deferred-verify, never as
  works, live, verified or shipped.
- A claim that something is published, released, live or deployed names the public-state probe run in
  this session (`evidence.md`, as in item 1).
- A failed command is reported with its output, not summarised away.

## 3. Owner status

The shape of every reply to the owner is built from the project's `owner` block and the developer's profile,
under "How to answer the owner". Claude Code has it in the session digest. Any other agent, or a session
whose digest you cannot see, runs `bun node_modules/.bin/vulcan profile reply` from the project root once
and keeps what it prints. Follow it exactly: it is the one place that says the order and the words, and
this skill does not repeat them, so they cannot drift apart. A done report sent to the owner goes in that
shape: its headline answers, the parts of section 2 are the detail, and the asks you need answered become
the numbered decisions.

- Use the labels and status words of that shape, in the owner's language. Never invent a label set.
- Every technical point carries its plain meaning. For "explain again", give one concrete before and after
  in plain words.
- Name a file the owner should open by its full path. Put identifiers in backticks.
- Admit a mistake in one sentence with its cause and its fix. Never ask for a fact you can look up.

## 4. Preview

Before an action that needs approval, show: the goal in the owner's words; what will change (files,
commands, targets); what will **not** change; how it will be verified; the action class of V-W00-001. For a
class C action the approval card goes with it, and is used once. Only the owner's own quoted words
authorise a class C action: a coordinating agent may relay them, never replace them, and no standing
rule reaches it:

```
ACTION: <the action>   TARGET: <what it touches>   SCOPE: <included / not included>
QUOTE: <the owner's own words, verbatim>   AUTHORISED BY: the owner
VALID FOR: this action only
```

The quote must contain the action; words about something near it are not approval. If the session's
permission check refuses a relayed class C action, hand the owner the exact command; do not retry it or
work around it. End the turn on the preview.

## 5. Handoff

A handoff is by pointer. Where the work has a work item (`node_modules/@venizia/vulcan/base/references/work-item.md`) the handoff is an update of the item: state, evidence stubs on the criteria ticked, what is open, what is not verified, and a lane's done report goes on the item. Where it has none, write a short file in `.agents/local/reports/` with:

- the goal, in the owner's words, and the state in one paragraph;
- pointers, not copies: the card, the ledger, the commits, the pull request, the files that matter;
- what is decided, what is open, what is not verified;
- the skills the next agent should load;
- no secrets: redact them.

The reader is the next agent, so the file and the message use the plain format that agent asked for, not the
owner's report shape. A session you start for it is started with `VULCAN_OWNER_REPLY=off`
(`node_modules/@venizia/vulcan/base/references/delegation-brief.md`, "Starting another session").

Put the file's path in the message. Every move except "continue" turns a primary source into a secondary
one, so hand off only when the next unit of work needs a fresh window; the order of questions is in
`node_modules/@venizia/vulcan/base/references/phase-boundaries.md`.

## 6. Send

A report of more than a screen goes in a file under `.agents/local/reports/` and the message carries the
path and the headline. Read the report once as someone who was not in the conversation: the first line
answers, no code or abbreviation is unexplained, and each claim has its evidence or is marked unverified.
Nothing is committed unless the owner said so (V-W02-001).
