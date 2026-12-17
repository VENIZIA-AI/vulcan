---
title: 0.5.1
version: 0.5.1
packages: ['@venizia/vulcan', '@venizia/vulcan-atlas', '@venizia/vulcan-okf']
summary: 'The rules are one file each in a tree an agent looks up by a few words, and 29 new rules come with it.'
highlights:
  - 'The shipped rules are one file per rule, and `vulcan rules search` finds the few an agent needs'
  - "`vulcan config codemod rules-tree` moves a project's `.agents/rules.md` into `.agents/rules/`"
  - '29 new rules: write boundaries, commit signatures, the reuse index, file layout, loops and arrow functions'
---

The rules every VULCAN project follows are now one file each, in folders by group and topic, and a project's own rules live in the same shape. An agent looks the rules up by a few words instead of reading all of them at session start. Prepare your `.agents/rules.md` first, then run `bun node_modules/.bin/vulcan migrate apply` to move it; `vulcan project doctor` fails the old file until you do. Three cases need a look before the run: a rule with an ID letter outside W, S, P, B, C (for example `D-05`) is refused, so map it to one of those or delete it; an empty file (no rule row) is deleted and the folder gets a README; a row of a base rule (`V-...`) in a table of IDs is refused, delete it.

## Breaking

- **The rules are one file each, and a project's own rules move to `.agents/rules/`** `rules-tree` (`@venizia/vulcan`): the base rules are no longer the file `base/rules.md` and the pack file `base/packs/venizia.md`; each rule is `base/rules/<group>/<topic>/<ID>.md`, so a link or an instruction that names the old paths no longer resolves. A project's own rules, one file of tables at `.agents/rules.md`, move to `.agents/rules/<group>/<topic>/<ID>.md` with `vulcan config codemod rules-tree` (`migrate apply` runs it); the codemod keeps every rule's text and enforcement and moves any prose outside the rule tables, as written, into `.agents/rules/README.md`; it drops the group index table and the intro lines `project init` wrote, as they are generated, and refuses an ID letter it cannot place, an ID of a base rule and a rule file that is already there, naming the line. `vulcan project doctor` fails the old file (`.agents/rules.md`) and names the codemod, so every project that has the old file runs `vulcan config codemod rules-tree --write` (or `migrate apply`) in the sync that takes 0.5.1. The first `vulcan project sync` after the upgrade reports the base rules whose statement changed as changed: the hash covers the statement, so this is an accepted one-time report that needs no action; moving the project's own rules changes none.

## Added

- **An agent finds a rule by a few words** `rules-lookup` (`@venizia/vulcan`, `@venizia/vulcan-atlas`): `vulcan rules search "<2-5 words>"` prints the best matches as JSON, `vulcan rules get <id,id>` prints the rule files, and `vulcan rules list [--group] [--topic]` lists them. The lookup reads the rules your project follows (its packs) and its own rules. A project with the old `.agents/rules.md` gets a line naming the codemod. What to do: nothing; the agents' files tell the agent to use it after `vulcan project sync`.
- **The skill `vulz-rules` looks up the rules before code, a command or a commit** `vulz-rules-skill` (`@venizia/vulcan`): it ships with the other skills (now 11) and `vulcan project sync` links it into every agent's skills folder; the rules block of `AGENTS.md`, the session digest and the subagent card name the lookup. What to do: run `bun node_modules/.bin/vulcan project sync`.
- **29 new rules** `rules-batch-6` (`@venizia/vulcan`): base rules `V-W-07` to `V-W-10` (no agent signature, no checkout of a dirty file, no patching `node_modules`, no touching another session's work), `V-P-18` (the step map in every status message), `V-B-10` and `V-B-11` (test layout, a check must be able to fail), `V-C-28` (the options object is `opts`), `V-C-50` (a file and a folder never share a stem), `V-C-53` to `V-C-55` (a loop head is a name, nesting at most 3, arrow functions have a block body); pack `venizia` rules `V-C-22` to `V-C-27`, `V-C-29`, `V-C-30`, `V-C-32`, `V-C-34`, `V-C-49`, `V-C-51`, `V-C-52`, `V-B-12`, `V-P-15` to `V-P-17`. `V-C-02`, `V-C-23` and `V-P-14` are amended. What to do: a project that follows the `venizia` pack gets the pack rules after `sync`; the lint behind `V-C-53` to `V-C-55` ships in `@venizia/dev-configs`.
- **Four Promise-style rules and a guide** `promise-style-rules` (`@venizia/vulcan`): pack `venizia` rules `V-C-56` to `V-C-59` (return the promise, no `async` in a hook callback, no `async` without `await`, use the `Execution` helpers) and the guide `base/references/promise-code.md` with before and after code. What to do: a project that follows the `venizia` pack gets them after `sync`; the lint behind them ships in `@venizia/dev-configs` 0.5.1-1.
- **A reuse index tells an agent what already exists** `reuse-index` (`@venizia/vulcan`): the knowledge page `conventions/reuse-index` lists, for a raw platform call or a hand-made helper, the IGNIS, ARDOR or VULCAN name to use instead, with its import entry and a real call. Rule `V-P-15` points at it; atlas `search` with `corpus: "knowledge"` finds it.

## Changed

- **`okf.contents.files` lists `AGENTS.md` only by default** `okf-contents-default` (`@venizia/vulcan`, `@venizia/vulcan-okf`): it was `AGENTS.md` and `.agents/rules.md`, which the rules tree replaces. The rule files are one statement each and carry no contents list. What to do: nothing, unless your config names the file; then remove it.
