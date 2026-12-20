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

   The answer is one line of JSON: at most eight `{ id, group, topic, description }`, best first. A hit
   with the ID `guide:<name>` is a guide that shows the code of its rules.

   To find and read in one call, add `--get <n>`: the answer is `{ hits: [...] }`, the best `n`
   (at most eight), each hit as `rules get` prints it (with `options` and `chosen` for a rule with
   slots). Use it first; two or three hits is usual.

   ```bash
   bun node_modules/.bin/vulcan rules search "fetch data in useEffect" --get 3
   ```

2. Read a rule the search showed but did not read, or one you know by ID, in one call:

   ```bash
   bun node_modules/.bin/vulcan rules get V-C08-001,V-C01-001,guide:promise-code
   ```

   A rule with options (`V-W02-001`) also gives the options and the one this project chose.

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

Cite a rule by its ID in what you report (`V-P00-003`). The rules that must not be skipped are also in
`AGENTS.md`; the lookup is for the rest.
