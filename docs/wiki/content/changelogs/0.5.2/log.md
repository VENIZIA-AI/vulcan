---
title: 0.5.2
version: 0.5.2
packages: ['@venizia/vulcan', '@venizia/vulcan-atlas', '@venizia/vulcan-board', '@venizia/vulcan-okf']
summary: 'VULCAN 0.5.2 runs on TypeScript 7, handles retired codemod runners cleanly, and keeps non-git folders free of manifests.'
highlights:
  - 'VULCAN reads TypeScript through its own TypeScript 7 compiler process'
  - 'vulcan check changelog stays green with a note when a default codemod runner is retired'
  - 'vulcan project sync writes no repo manifests in a folder without git'
  - 'Generated knowledge pages pass bun fmt --check out of the box'
---

VULCAN 0.5.2 moves TypeScript reading to TypeScript 7, handles retired codemod runners cleanly, skips repo manifests outside git, and formats generated knowledge pages for `bun fmt`. An app on 0.5.0 goes to 0.5.1 first and runs the IGNIS and ARDOR codemods there; their 0.5.2 has none.

## Breaking

- **`TypeScriptCompiler` is renamed to `TypeScriptAPI`** `typescript-api-renamed` (`@venizia/vulcan-atlas`): `TypeScriptCompiler` is removed from `@venizia/vulcan-atlas` with no alias and replaced by `TypeScriptAPI`, whose methods are async (`parse` returns a promise, and its `use` callback may return a value or a promise). Rename imports from `TypeScriptCompiler` to `TypeScriptAPI` and await its calls.

## Added

- **A rule says how work outside a request gets its user** `rule-work-outside-request` (`@venizia/vulcan`): pack `venizia` rule `V-C00-004` says a queue job, a cron tick, a consumed message or an `isRoot` run gets the user, the tenant and other values handed over and opens its own frame with `Execution.run`. `Execution.fireAndForget` is not covered: it keeps the frame of the request.
- **A rule says how to change a table that is in use** `rule-safe-migration` (`@venizia/vulcan`): pack `venizia` rule `V-C04-007` says a migration is safe for existing data and for the version that still runs, with one change per migration.
- **A rule says where an index or a check is declared** `rule-declared-in-model` (`@venizia/vulcan`): pack `venizia` rule `V-C04-008` says every database object the schema tool can declare is declared in the model file, and a seed or data step changes no structure. What the tool cannot declare goes in a custom migration file of its own; base rule `V-W01-001` now names that exception.
- **A rule says how a row points at one of several entity types** `rule-polymorphic-principal` (`@venizia/vulcan`): pack `venizia` rule `V-C04-009` says the table holds one `principalType` and one `principalId`, both `NOT NULL`, instead of one nullable id column per type with a check. The type is the target model's `AUTHORIZATION_SUBJECT`, not a constant of its own. Tables already running are not asked to migrate.
- **A rule says where a status value comes from** `rule-ignis-statuses` (`@venizia/vulcan`): pack `venizia` rule `V-C04-010` says a stored status takes its value from `Statuses` of `@venizia/ignis`, with no invented string for a state it already has. A column that already runs keeps its stored values.
- **A project's own rule can use an ID like `C10-001`** `project-rule-topic-ids` (`@venizia/vulcan`): a rule under `.agents/rules/` may be `C10-001`, with topic numbers of the project's choice, beside `C-19`. It can list `C-19` in `aliases`, and `agent.digest.oftenDropped` follows it. `vulcan project doctor` now fails on a `.md` file there, other than `README.md`, that is not named after a rule ID, on an ID in two files, on an alias that is another rule's ID, and on an alias two rules list: rename or remove what it names.

## Changed

- **The controller rule says where the logic goes** `rule-thin-controller` (`@venizia/vulcan`): pack `venizia` rule `V-C04-004` now says a handler takes the request and gives the answer, and the logic is in a service. A controller may call a repository itself for one plain read or write; `V-C04-003`, which let any controller ask a repository, now says the same. This is for new code and code you touch.
- **The data copy of a move waits for a later release** `rule-data-copy-later` (`@venizia/vulcan`): base rule `V-W01-001` said a table or column that moves ships its data copy in the same release as the schema change, which loses what the old version still writes during the deploy. It now says a later release, once every running app writes the new place; the same release only when the old version is stopped.
- **VULCAN reads TypeScript with a TypeScript 7 compiler process** `typescript-7-compiler` (`@venizia/vulcan`, `@venizia/vulcan-atlas`): `vulcan atlas`, `vulcan config format`, `vulcan config codemod`, and `vulcan project doctor` now run on TypeScript 7 (`^7.1.2`). `@venizia/vulcan` depends on `typescript` (`^7.1.2`), so `bun add` installs TypeScript 7 and its native platform package. VULCAN always uses its own compiler copy, starting the child process on first use and closing it when idle. No command or flag changes.
- **Retired codemod runners stay a note unless actively required** `retired-codemod-runner` (`@venizia/vulcan`): when a default codemod runner exits 1 (for example after `@venizia/dev-configs` 0.5.2 removes `devz codemod`), `vulcan check changelog` prints a note and exits 0. It fails only when `knowledge.codemodCommand` is configured and declared by a project package, or when an in-progress changelog item names a codemod. `vulcan migrate apply` prints `Nothing was rewritten: the codemods this plan links were not run.` when the runner cannot run, and `vulcan migrate plan` is unchanged. If your config sets `knowledge.codemodCommand` to a retired runner, remove the setting or point it at an available runner.
- **`vulcan project sync` writes no repo manifests outside a git repository** `sync-no-git-manifests` (`@venizia/vulcan`): in a folder without git, `vulcan project sync` no longer writes `.agents/atlas.manifest.json` and `.agents/vulcan.manifest.json` unless `atlas.index.keys` is set. If those two files already exist in a non-git folder, sync leaves them with one note and `vulcan project doctor` stays silent; delete them by hand if you do not publish. A folder with an unreadable `.git` still counts as a repository, so its descriptor is kept.
- **`vulcan project init` prints `lint:fix` without `--rule=arrow-body-style:off`** `init-lint-fix-script` (`@venizia/vulcan`): `vulcan project init` now prints `"lint:fix": "bun --config=.configs/linters/lint.toml lint --no-script --fix"`. It needs `@venizia/dev-configs` 0.5.2 or later. Existing scripts are not rewritten. A project that adds the printed line raises `@venizia/dev-configs` first or together.

## Fixed

- **Generated knowledge pages match `bun fmt --check`** `scaffold-knowledge-fmt` (`@venizia/vulcan`): knowledge pages written by `vulcan project init` and `vulcan package add` now use single-quoted front matter and padded Markdown tables, so `bun fmt --check` passes on `.agents/knowledge/**/*.md` of a fresh scaffold.
