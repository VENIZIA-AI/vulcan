---
name: vulz-docs
description: 'Writes and updates the docs a change owes - the page that owns the topic, the changelog item, the docs gates - and audits the knowledge bundle. Use when asked to write or update docs, or to audit the knowledge bundle: a wiki page, README, changelog entry, a skill. Skip for reports to the owner (vulz-report), code comments and commit messages.'
user-invocable: true
allowed-tools: Read, Write, Edit, Grep, Glob, Bash, Agent
---

# Docs

A reader opens the page, knows within seconds what it is about, and can act after one read. The docs
under `knowledge.wiki` are what people read; the knowledge bundle under `knowledge.bundle` is what agents
read. Never copy a page from one into the other. **The code is ground truth**: when a page and the code
disagree, the page is the bug. Nothing is committed: the user reviews the diff.

The request says what to document. With none, ask.

**Contents**: [Where this runs in a change](#where-this-runs-in-a-change) · [Checklist](#checklist) · [1. Find the page](#1-find-the-page) · [2. Write it](#2-write-it) · [3. Changelog](#3-changelog) · [4. Gates](#4-gates) · [Auditing the bundle](#auditing-the-bundle)

## Where this runs in a change

Docs are a slice of the change. The card's **Docs impact** (`vulz-plan` skill) names the pages, the
knowledge concepts and the changelog item; this skill delivers them after the code checks are green and
before review, so the reviewer sees the docs in the diff. A pure prose edit (simplify a page) skips the
changelog step.

## Checklist

```
- [ ] 1. Page found     - paths from the manifest, the changed source read, the page that owns the topic
- [ ] 2. Written        - for its reader and page type, every name checked against the source
- [ ] 3. Changelog      - an item in the version in progress, when users of the packages are affected
- [ ] 4. Gates green    - doctor, okf check, the project's own docs build
```

## 1. Find the page

1. Run `bun node_modules/.bin/vulcan project doctor` from the project root, then read
   `.agents/atlas.manifest.json`. Every path comes from it: `knowledge.wiki` (the docs root),
   `knowledge.changelogs`, `knowledge.bundle`, `packages[].path` and `packages[].name`. A key the manifest
   lacks is a part the project does not have: no `knowledge.wiki` means the package READMEs are the docs.
2. Read the source the change touched under `packages[].path` (`git diff HEAD --stat -- <paths>`, then the
   files themselves). Write down every name, signature, option and default you will mention.
3. Find the page that owns the topic (`grep -rln '<symbol>' <knowledge.wiki>`) and edit it. No page owns it:
   create one beside 2-3 pages of the same kind, copy their frontmatter, and list it where they are listed.

## 2. Write it

1. Who reads it, what did they come to do, what do they leave with? One page, one job.
2. Pick the page type (tutorial, how-to, reference, concept, changelog) and its skeleton:
   [references/page-anatomy.md](references/page-anatomy.md). A document an agent reads (a skill, a rules
   file, `AGENTS.md`): [references/agent-documents.md](references/agent-documents.md).
3. The first screen says what the page is and shows the first example. Options go in a table. The happy
   path first, edge cases after.
4. Write plain, short sentences: [references/plain-writing.md](references/plain-writing.md).
5. Every code sample compiles against the real source (read the source even for a pure prose edit) and
   imports what app code imports; prose names the canonical name and lists its aliases. File links point at
   a file, never a line. The house rules are the base rules (V-C06-001 English, V-C08-001 no abbreviations, V-C02-002
   no em-dash) and the project's own rules (`vulcan rules search`).

Read the page once, top to bottom, as its reader. A sentence that needs a second read is rewritten.

## 3. Changelog

The changelog is for the users of the published packages: a feature, a changed behaviour, a fix a user
could hit, a security fix, a deprecation or a removal. Internal work (tooling, CI, refactors, tests, the
repo's own agent files) gets none; say so.

1. Find where the change goes. A project that keeps one folder per version writes into the folder in
   progress: the `<knowledge.changelogs>/<X.Y.Z>/` whose `log.md` frontmatter has no `released:` date.
2. **A version folder**: add one item to `log.md`, in its section (Breaking, Deprecated, Added, Changed,
   Fixed, Security): `- **A plain sentence** \`item-id\` (\`@scope/package\`): what changed, who is
   affected, what to do.`A Breaking or Deprecated item also gets a block in`migration.yaml`, keyed by the
   item id, with its `symbols`, `upgrade.steps`and`downgrade`. A block a prerelease already shipped is never edited: add a new one.
3. **No version folders**: write `<knowledge.changelogs>/YYYY-MM-DD-<slug>.md` in the shape of the newest
   entry, with `packages:` listing the npm names from `packages[].name`. A Breaking Change entry also
   carries `migration:` in its frontmatter when `knowledge.migrationFrom` is a date.
4. The title is a plain sentence with no product name and no version. Say what changed and what to do, in
   the user's terms, not how it was built.

## 4. Gates

1. `bun node_modules/.bin/vulcan project doctor`
2. `bun node_modules/.bin/vulcan okf check --strict`
3. `bun node_modules/.bin/vulcan check changelog`, when the changelog changed: silent and exit 0 on a pass.
4. The project's own docs build: the targets the project's rules name, `make help`, or the `scripts` of
   the `package.json` nearest `knowledge.wiki`. None found: say so.

A gate that fails: fix what it names and run every gate again. Never weaken a gate. A fact an agent reads
changed too: update its concept in the bundle in the same change. Report the pages, the changelog item and
each gate with its result. **Do not commit.**

## Auditing the bundle

Asked to sync, refresh or audit the knowledge bundle - after a refactor, before a release - and
not once per change. Run `vulcan okf gen` first. List the code changed since the bundle last changed:
`LAST=$(git log -1 --format=%H -- <knowledge.bundle>)`, then
`git log $LAST..HEAD --no-merges --name-only --format= -- <the packages' paths>`. Re-read each concept whose
code changed and fix it from the code, citing a `file:line` for each finding. Then run the gates and
`vulcan okf coverage --min 100`, and report each correction as was -> is.
