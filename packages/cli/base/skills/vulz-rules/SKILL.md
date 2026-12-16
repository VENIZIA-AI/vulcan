---
name: vulz-rules
description: Looks up the rules that apply to the work in hand, by a few plain words, and reads only those. Use when about to write code, a script, a command or a commit, or before you say a rule allows something.
user-invocable: true
allowed-tools: Read, Bash
---

# Rules

The rules are one file each. Search them by the situation, read the hits, then do the work. Loading every
rule at the start of a session costs more than it helps; a lookup costs a few hundred bytes.

## Look up

1. Name what you are about to do in two to five plain words: `commit and push changes`, `name a class`,
   `insert rows into a table`. Name the situation, not a rule you half remember.

   ```bash
   bun node_modules/.bin/vulcan rules search "name a class"
   ```

   The answer is one line of JSON: at most eight `{ id, group, topic, description }`, best first.

2. Read the rules whose description fits, by ID, in one call:

   ```bash
   bun node_modules/.bin/vulcan rules get V-C-04,V-C-21
   ```

   A rule with options (`V-W-01`) also gives the options and the one this project chose.

3. Search again with other words when no hit fits. An empty answer means no followed rule matches those
   words, not that nothing applies.

## Sweep

Review, and a change that touches many rules, read a whole group instead of searching:

```bash
bun node_modules/.bin/vulcan rules list --group process,build,code
```

Then `rules get` the IDs. `--topic` narrows a group.

## Which rules

The rules this project follows: the shipped base rules of its packs and its own rules under
`.agents/rules/`. A project that still has `.agents/rules.md` and no `.agents/rules/` gets a line on stderr
naming the codemod that moves them; until it runs, read that file directly.

Cite a rule by its ID in what you report (`V-P-08`). The rules that must not be skipped are also in
`AGENTS.md`; the lookup is for the rest.
