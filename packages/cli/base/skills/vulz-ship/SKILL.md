---
name: vulz-ship
description: "Sets what must be true before work leaves this session, drafts the pull request body and asks for the approval a shared action needs. Use when about to commit, push, open a pull request, release or publish. Skip for writing or debugging code, reviewing someone else's pull request (vulz-review) and the report itself (vulz-report)."
user-invocable: true
allowed-tools: Read, Write, Edit, Grep, Glob, Bash
---

# Ship

Shipping is where a claim leaves the working tree. Nothing here makes the work bigger: each claim has its
evidence, the owner knows what was not checked, and nothing shared happens on a guess.

## Checklist

```
- [ ] 1. Done report       - written as vulz-report says, each claim with its evidence, "Not verified" filled
- [ ] 2. PR body written   - the template's sections, the base branch named
- [ ] 3. Approval          - the class of the action, and the words it needs
```

## 1. The done report

The `vulz-report` skill holds the done report: claims with their evidence, the checks of this session, the
docs, the review dispositions, and **Not verified**. Write it before you ship; a lane S edit ends with one
line. A claim that something is published, released or live needs a probe of public state run in this
session (`node_modules/@venizia/vulcan/base/references/evidence.md`).

## 2. The pull request body

The sections are those of `node_modules/@venizia/vulcan/base/templates/pull-request.md`: what changed, before
and after, rules checked (the list the `vulz-review` skill writes), the checks, the door call, not verified.
A project with its own template uses it. Three things only this skill says:

- Name the base branch, from the project's rules: `gh pr create --base <branch>` or
  `glab mr create --target-branch <branch>`. Without it the change targets the default branch.
- `Closes #N` closes the issue only when the pull request reaches the default branch.
- Add no agent signature to a commit or a pull request that the project does not ask for.

Where the work has a work item, the pull request names it and its acceptance criteria are the checklist.

## 3. Approval

Pushing, opening or merging a pull request, releasing and publishing are action classes of the approval
rule (V-W00-001):

- **B, shared and reversible** (push a branch, open or merge a pull request): the user's word, or a standing
  rule that names the action.
- **C, hard to reverse** (release, publish, a tag, a force-push): the owner's own words naming this action and
  this target, shown in the approval card of `vulz-report`.
- **D, never by an agent** (a deploy, a database write, secrets): hand it to the owner.

Where the tool has a dry run, show it first; run the real action on the owner's word. End with the
`vulz-report` skill.
