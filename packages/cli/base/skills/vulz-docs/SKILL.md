---
name: vulz-docs
description: All docs work in one skill - the page that owns the topic, the page written reader-first, the changelog entry, the docs gates - and audits of the knowledge bundle. Use when asked to write, edit, update or simplify docs (a wiki page, README, guide, reference, changelog entry), document a change or feature, keep docs in step with the code, or sync, refresh or audit the knowledge bundle against the code. Skip for reports to the owner (vulz-report), code comments and commit messages.
user-invocable: true
allowed-tools: Read, Write, Edit, Grep, Glob, Bash, Agent
---

# Docs

**Be extremely concise. Sacrifice grammar for the sake of concision.**

A reader opens the page and knows within seconds what it is about, and can act after one read. The
docs under `knowledge.wiki` are what people read; the knowledge bundle under `knowledge.bundle` is
what agents read. Never copy a page from one into the other. **The code is ground truth**: when a page
and the code disagree, the page is the bug. Nothing is committed: the user reviews the diff.

`$ARGUMENTS` says what to document - `add a changelog entry for the retry option`, `refresh the
storage reference`, `simplify the install guide`. With no arguments, ask what to document.

**Contents**: [Where this runs in a change](#where-this-runs-in-a-change) · [Checklist](#checklist) · [1. Paths](#1-paths) · [2. Code](#2-code) · [3. Pick the page](#3-pick-the-page) · [4. Write](#4-write) · [5. Self-audit](#5-self-audit) · [6. Changelog](#6-changelog) · [7. Gates](#7-gates---validate-fix-repeat) · [8. Report](#8-report) · [Auditing the bundle](#auditing-the-bundle)

## Where this runs in a change

Docs are a slice of the change, planned next to the code slices and never a last group. The card's **Docs impact**
(see the `vulz-plan` skill) names the pages, the knowledge concepts and the changelog entry that change.
This skill delivers them after the code checks are green and before review (`vulz-build` step 7), so
the reviewer sees the docs in the diff; the gates of step 7 are the check for what it writes. Docs impact `none`
needs no run, unless the change is user-visible: then the same rule applies at one-line scale. Not knowing which
docs change is an open question of the card, not a reason to skip this. A pure prose edit (simplify a page) skips
steps 1, 2 and 6.

## Checklist

Copy it into your reply and tick it off, in order:

```
- [ ] 1. Paths read from the manifest
- [ ] 2. Code read - the changed source, not a diff summary, not dist/, not another doc
- [ ] 3. Page picked - the page that owns the topic; a new one only when none does, wired in
- [ ] 4. Page written for its reader and its page type
- [ ] 5. Self-audit passed
- [ ] 6. Changelog entry written (only when the change affects users of the published packages)
- [ ] 7. Gates green (loop until they are)
- [ ] 8. Reported; nothing committed
```

## 1. Paths

1. `bun node_modules/.bin/vulcan project doctor` passes (run it from the project root), so the manifest is fresh. Fix what it names first.
2. Read `.agents/atlas.manifest.json`. Every path comes from it, never from a layout you expect:

| Key | What it gives you |
|---|---|
| `knowledge.wiki` | the docs root - every page lives under it |
| `knowledge.changelogs` | the changelog directory |
| `packages[].path` | where each package's source lives |
| `packages[].name` | the npm names a changelog entry declares |
| `name` | the brand, upper case in prose |

A key the manifest lacks is a part the project does not have. No `knowledge.wiki`: the human-facing
docs are the package READMEs (`<packages[].path>/README.md`) and the changelog - ask before creating
a docs root. No `knowledge.changelogs`: skip step 6 and say so.

## 2. Code

Read the source the change touched, under `packages[].path`: `git diff HEAD --stat -- <paths>` for
uncommitted work, `git log -p -- <paths>` for committed work. Open the files themselves. Write down
every name, signature, option and default you will mention - each one is verified here, not later.

## 3. Pick the page

1. Find the page that owns the topic: `grep -rln '<symbol or feature>' <knowledge.wiki>`, plus the
   package READMEs. Edit that page. A second page on the same subject is how docs drift.
2. No page owns it: create one in the section whose pages are the same kind, copying the frontmatter
   and layout of 2-3 siblings. List it where a sibling is listed - the sidebar config, a nav file,
   the section `index.md` (`grep -rn '<sibling file name>' --exclude-dir=node_modules .`).

## 4. Write

1. **Answer three questions first.** Who reads it and what do they know? What did they come to do? What is
   the one thing they leave with? One page, one job.
2. **Classify the page** (the Diataxis compass): doing + study = tutorial, doing + work = how-to, facts =
   reference, understanding = concept. `references/page-anatomy.md` has the five skeletons (changelog
   included) and the structure rules. A document an agent reads (a skill, a rules file, `AGENTS.md`):
   `references/agent-documents.md`.
3. **The rules that keep a page dense:** the first screen says what the page is and shows the first
   example, no preamble; options go in a table (`Option | Type | Default | Meaning`); the happy path
   comes first, edge cases after; "why" lives in a concept page, a how-to or reference gives one clause
   and a link.
4. **The voice** (`references/voice.md`): open with the problem in one sentence, then the fix; prose sets
   up, code shows, prose points at what to notice; "you" and bare imperatives; name the reader's likely
   wrong assumption, then correct it; stop when the reader can act, no recap.
5. **House rules:** hyphen `-`, never an em-dash (V-C-13); English prose (V-C-01); the brand spelled the
   project's way; identifiers never abbreviated (V-C-04). Every code sample compiles against the real source: it uses the names and
   signatures of step 2 (read the source even for a pure prose edit) and imports what app code imports; prose
   names the canonical name and lists its aliases. File links point at a file, never a line. The project's
   own docs rules (the generator's limits, the link style) are in `.agents/rules.md`.

## 5. Self-audit

The full list with bad and good pairs is `references/sentence-rules.md`; a calibrated rewrite is
`references/before-after.md`.

| Gate | Limit |
|---|---|
| Sentence | target 20 words or fewer; split anything over 25; one idea |
| Paragraph | 3-4 sentences at most |
| Voice | active, present tense, "you" + imperative |
| First code block or table | within the first screen (~15 lines) |
| Banned words | simply, just, easy, obviously, please, utilize, leverage, "This page describes" |
| Pronouns | an ambiguous "it" or "this" becomes the noun |
| Conditions | the condition before the instruction |
| Terms | one term per concept |

Run `grep -n '[—–]' <changed files>` (no dashes). Read the page once, top to bottom, as the reader of
step 4; a sentence that needs a second read is rewritten.

## 6. Changelog

Only for a change that affects the users of the published packages and what they can use: a new feature,
command, option or config key; changed behaviour or a breaking change (with its upgrade step); a bug fix a user
could hit; a security fix; a deprecation or a removal. Internal work gets no entry: release tooling, CI and
workflows, guards and gates, a refactor with no behaviour change, tests, agent rules and skills for the repo's
own sessions, internal docs and knowledge pages, repo hygiene. A change that is only internal skips this step
and says so.

1. **The file.** `<knowledge.changelogs>/YYYY-MM-DD-<slug>.md`, from the directory's `template.md`.
   No template: copy the shape of the newest entry. Keep only the sections that apply. When an
   entry for the coming release already exists, add a bullet to it instead of opening a second.
2. **The `packages:` list** (Project Contract v1, C3). The frontmatter lists the npm names, from
   `packages[].name`, of every package the entry covers: `packages: ['@scope/core']`. An entry that covers
   no package is internal work, and internal work has no entry. Never leave the list out -
   `okf check --strict` fails the entry.
3. **The title.** A plain sentence that names what changed, with no product name, no version and no
   placeholder (never a literal `X.Y.Z`); the entry's heading repeats it.
4. **The content.** Short, and in the user's terms: what changed and the benefit, who is affected, how to
   migrate. It is not a commit log, and it does not say how the change was built.
5. **The index.** When the directory's `index.md` lists entries, add a row in its order.

## 7. Gates - validate, fix, repeat

1. `bun node_modules/.bin/vulcan project doctor`
2. `bun node_modules/.bin/vulcan okf check --strict` - the bundle, the house rules, every changelog
   entry's `packages:` list.
3. The project's own docs build, when it has one. Discover it, never assume a target name: the
   targets `.agents/rules.md` names, `make help`, the Makefile and its `*.mk` files (`grep -n '<the
   wiki directory>'`), the `scripts` of the `package.json` nearest `knowledge.wiki`. Run every docs
   target you find - build, link check, anchor check, docs lint. None found: say so in the report.

A gate that fails: fix what it names, go back to the step that caused it, then run every gate again.
Stop only when all of them pass. Never weaken a gate to make it pass.

## 8. Report

A fact an agent reads changed too? Update its concept in the knowledge bundle in the same change, with
the same sentence rules: short paragraphs and bullets, the constraint the code cannot show.
Report in the user's language: the pages changed and created, the changelog entry and its `packages:`
list, each gate with its result, anything skipped and why. **Do not commit.** Leave the diff for the user.

## Auditing the bundle

Asked to sync, refresh or audit the knowledge bundle - after a refactor, before a release, or when a
concept may be stale - not once per change. Run `vulcan okf gen` first (the generated layer heals
itself). Then list the code that changed since the last commit that touched the bundle:
`LAST=$(git log -1 --format=%H -- <knowledge.bundle>)`, then
`git log $LAST..HEAD --no-merges --name-only --format= -- <the packages' paths>` (no such commit yet:
every concept). Re-read each concept whose code changed and fix it from the code, never from docs,
`AGENTS.md` or memory; every finding cites a `file:line`. A gap with no home gets a concept copied from
two or three siblings and linked from `index.md`. Then run the gates of step 7 and
`vulcan okf coverage --min 100`, and report each correction as was -> is with its witness.
