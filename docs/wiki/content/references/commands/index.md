---
title: vulcan commands
description: Find available VULCAN commands, arguments, tools, make targets, and exit codes.
---

# vulcan commands

Use `vulcan` to scaffold a project or create a monorepo from a preset, write the agent adapters, check conformance, upgrade, and run okf and atlas.
Run `bun node_modules/.bin/vulcan` or pass `--help` to inspect available commands. The bin is linked at the project root only, so run it from there (in a workspace, pass `--app <app folder>` where a command takes one):

```text
vulcan 0.5.1-5 - one setup, one workflow for every project

Usage: bun node_modules/.bin/vulcan <scope> <action>

project: this project's VULCAN setup

  vulcan project init [--key <KEY>]
      Add the project layer. No existing file is overwritten; missing .gitignore lines and dev
      dependencies are added. --key is the project's flow key (2 to 8 uppercase letters or digits),
      read only for a new config; a terminal asks, else it is made from the name.
  vulcan project init --preset <name|file:path> --project <name> --app <name>
      [--backend-dir <path> | --frontend-dir <path>] [--shared-dir <path>] [--scope <@scope>]
      [--key <KEY>]
      Create a monorepo with its first app, from a framework preset. A terminal asks for a name the
      flags leave out.
  vulcan project sync [--agents <list>|list] [--dry-run] [--quiet]
      Write the adapters of the agents you chose (--agents claude,omp or none, stored in
      .agents/local/profile.json; --agents list shows them), with their guards, the commit hook when
      a check is on and the ignore lines; move old profile keys and old event lines to the new
      names. --dry-run writes nothing; --quiet prints only changes and notes.
  vulcan project doctor
      Check the project follows VULCAN; exit 1 on any violation.
  vulcan project upgrade [--stable | --nightly] [<version|tag>]
      Pin another @venizia/vulcan, then sync. A version or tag you give wins. Without a flag it
      installs the latest tag, and refuses when that is older than the installed prerelease or
      cannot be read then; --stable installs latest anyway; --nightly installs the higher of latest
      and next.
  vulcan project clean [--tmp] [--worktrees] [--clones] [--cache] [--all] [--reports] [--prototypes]
      [--events] [--release-candidates] [--profile] [--include-fresh] [--yes]
      List what agents left in the tmp folder, .agents/local/ and the event database; --yes removes
      it. --tmp, the default, takes items older than a day; --clones those older than two weeks;
      --include-fresh adds the newer ones. --worktrees takes clean worktrees whose branch is merged,
      and empty folders or links git does not list; a worktree that is locked or whose branch is
      gone is kept. A tmp item is kept when it holds a repository or is too large or unreadable for
      that check, and so is everything in a tmp folder that is itself a repository. --cache is what
      atlas fetched. --all means tmp, worktrees, clones and cache. --reports, --prototypes,
      --events, --release-candidates and --profile are taken only when named.

package: the apps and libraries of a monorepo

  vulcan package add --preset <name|file:path> (--app <name> | --lib <name> | --shared <name>)
      [--dir <folder>] [--scope <@scope>] [--backend-dir <path> | --frontend-dir <path>]
      [--api <app> | --no-api]
      Add to the monorepo an app, a library other apps import (--lib) or a side-neutral package
      (--shared). A frontend app says which backend it proxies to; --dir is for a library or a
      shared package; --scope names the package @scope/<name>. A terminal asks for the kind and
      every name the flags leave out. A refusal writes nothing; an install or a check that fails
      later leaves the files.
  vulcan package codemod src-imports [<dir>] [--write]
      Move the imports of one app or package from the @/ alias to #src subpath imports, with no
      alias rewrite at build: @/common/x becomes #src/common/x (a folder names its index), a
      relative import gets the extension of the file it names, package.json gets "imports": {
      "#src/*": "./src/*.js" } and tsconfig loses the paths of @/*. Reads src/, package.json and the
      tsconfig files; running it again changes nothing. Without --write it lists what it would
      write.
  vulcan package codemod --list
      Name the codemods.
  vulcan package diff <package> [--preset <name|file:path>] [--api <app> | --no-api] [--full]
      [--check]
      Set each file the preset makes now against the file the package has (same, differs, missing),
      and change no project file. --preset replaces the preset found from the package (name@range is
      fetched into .agents/tmp); --full prints the unified diffs; --check exits 1 when a file
      differs or is missing.

agent: the coding agents on this machine

  vulcan agent list
      List the coding agents and which of them you chose on this machine; vulcan agent alone does
      the same.
  vulcan agent add <id,id> [--dry-run]
      Add agents, given as one comma-separated list.
  vulcan agent remove <id,id> [--dry-run]
      Remove agents, given as one comma-separated list.
  vulcan agent setup [--dry-run]
      Choose your agents again; needs a terminal. --dry-run writes nothing.

config: the config file

  vulcan config effective
      Print the config the commands read (the shipped defaults, the config of each pack, then the
      project file, merged) and the layer each value came from. Read-only; exit 1 when the config
      cannot be loaded, 2 on bad input.
  vulcan config diff
      List the values of the project file that the shipped layers already give. Read-only; exit 1
      when the config cannot be loaded, 2 on bad input.
  vulcan config codemod config-groups [<dir>] [--split] [--write] [--reverse]
      Move the keys of a flat config into the seven groups, renaming those a group names
      differently, with their comments. --split makes one module per group in .configs/vulcan/ and
      deletes the modules it folds in. Without --write it lists what it would write. Exit 2, with
      nothing written, when it cannot move something without losing it. --reverse changes nothing,
      says the move is not reversible (restore the config from git) and exits 2.
  vulcan config codemod type-names [<dir>] [--write] [--reverse]
      Rename kind to type and presetKind to presetType in package entries, and kinds to types in
      acknowledgements, in the config and the standard modules of .configs/vulcan/. Without --write
      it lists what it would write. --reverse as above.
  vulcan config codemod events-use [<dir>] [--write] [--reverse]
      Change board.events.log to board.events.hooks.use ({ log: true } is { hooks: { use: true } }),
      in the config and the standard modules of .configs/vulcan/. Exit 2, with nothing written, for
      an events that is not written out in the file, a log that is not true or false, both keys at
      once, or a spread in events. Without --write it lists what it would write. --reverse puts log
      back.
  vulcan config codemod events-store [<dir>] [--write]
      Delete board.events.maxFiles, which is gone: the event log is one database whose rows go by
      maxSize and maxAge. Reads the config and the standard modules of .configs/vulcan/. Without
      --write it lists what it would write. Exit 2, with nothing written, for an events that is not
      written out in the file. --reverse says the change is not reversible.
  vulcan config codemod quantities [<dir>] [--write]
      Rewrite the quantities of board.events as { value, unit }: maxSize '50MB' is { value: 50,
      unit: 'megabyte' }, maxAgeDays is maxAge, timeoutMs is timeout and rotate.ms is
      rotate.interval of a transport entry, in the config and the standard modules of
      .configs/vulcan/. Exit 2, with nothing written, for a value that is not a literal. Without
      --write it lists what it would change.
  vulcan config codemod config-types [<dir>] [--write] [--reverse]
      Rename the config types imported from @venizia/vulcan, in the config and the modules of
      .configs/vulcan/: VulcanConfig as the type of the file to VulcanConfigType,
      VulcanConfig.Project and the other groups to .ProjectType, TFlatConfig to TVulcanConfigInput,
      TResolvedConfig to TVulcanConfigOutput. --reverse puts the earlier names back. Without --write
      it lists what it would write.
  vulcan config codemod rules-tree [<dir>] [--write] [--reverse]
      Move the project rules from the file of tables .agents/rules.md into one file per rule,
      .agents/rules/<group>/general/<ID>.md, with the text and the enforcement kept, and point the
      AGENTS.md row at the folder. Prose outside the rule tables moves, as written, into
      .agents/rules/README.md; a file with no rule row is deleted and the README written from the
      template. Exit 2, with nothing written, for a base ID, a letter without a group (map it to W,
      S, P, B or C, or delete it) or a rule file that is there already. Without --write it lists
      what it would write. --reverse rebuilds the file.
  vulcan config codemod rule-ids [<dir>] [--write] [--reverse]
      Rewrite the rule IDs a rule lists as an alias (V-W-02) to the ID it goes by now (V-W01-001),
      as whole words, in the config under .configs/ (the keys of rules, agent.digest.oftenDropped,
      the rule of a guard command) and in the project rules, .agents/rules/ and .agents/rules.md;
      changelogs, migration files and fixtures are not read. A project whose rules list no alias
      changes nothing. Without --write it lists what it would write. --reverse puts the earlier IDs
      back.
  vulcan config codemod --list
      Name the codemods.
  vulcan config format [--check]
      Put the top-level keys of .configs/vulcan.config.mts in the canonical order, and in a grouped
      file the keys inside each group written as a literal (not guard), each with its comments.
      --check writes nothing and exits 1 when a key would move. Exit 2 when the keys cannot be
      ordered (a spread, a computed key, two keys on one line, no object literal).

rules: the rules this project follows

  vulcan rules search "<2-5 words>" [--get <n>]
      Find the rules and guides that match a few plain words, as JSON: at most eight { id, group,
      topic, description } of the base rules the project follows (its packs) and its own in
      .agents/rules; a guide has the ID guide:<name>. With --get <n> the answer is { hits: [...] },
      the best n (at most eight), each hit as rules get prints it (with options and chosen for a
      rule with slots), so one call finds and reads. Read the hits before you write or change code.
  vulcan rules get <id>[,<id>...]
      Print the named rules in full as JSON: { id, title, group, topic, description, enforcement,
      text }, and for a rule with options in slots.json the options and the one the project chose.
      An ID the project does not follow is left out.
  vulcan rules list [--group <group>[,<group>...]] [--topic <topic>]
      List every rule the project follows as JSON { id, group, topic, description }, for a full
      sweep: the groups are write, security, process, build and code.

check: checks that fail a commit or CI

  vulcan check layout [--write-baseline | --prune-baseline]
      List the layout findings of the package and layout folders (check.layout), or of the src
      folders when none is named: a plural role in a file name, a folder with loose files beside
      check.layout.minSubfolders (default 3) or more subfolders, a source file over
      check.layout.maxLines (default 600; a test file is not counted). A finding in
      .configs/vulcan/layout/baseline.json passes; any other exits 1, except a long file, which is a
      warning only. --write-baseline writes every finding into that file; --prune-baseline only
      drops the entries that match nothing.
  vulcan check commit <message-file> | --range <revs> | --text <message>
      Check a commit message against check.commit.message as the last sync recorded it (an agent
      signature, the subject shape); with no record, agent signatures are refused. sync installs it
      as the commit-msg hook when a check is on and no other hook is there. Exit 1 on a problem, 2
      on bad input.
  vulcan check runners
      List the tracked files that run an unscoped package through bunx, pnpx, bun x, npx, npm exec,
      npm x, npm init, npm create, bun create, bun add -g, pnpm dlx, pnpm create, yarn dlx or yarn
      create, with or without no-install (npm may give the name to someone else). A scoped package
      passes, as do the names of guard.runners.allow as sync recorded them. Tests, lockfiles, build
      output, vendored and fixture folders, binaries, files over 1 MiB, released changelogs and
      lines marked as examples are not read. Exit 1 on a finding.
  vulcan check changelog [--history --base <ref>]
      Check the changelog folder. Every version folder changelogs/<X.Y.Z>/ must be valid and give
      each Breaking and Deprecated item a migration block. When knowledge.migrationFrom is a date, a
      dated entry from that day on that says Breaking Change needs a block too. No dated entry may
      be later than knowledge.datedUntil. Each codemod an item names must be one the codemod runner
      lists. --history compares with --base: a released folder must not change, and when
      migrationFrom is a version, every stable release needs a folder and no late dated entry may be
      added or edited.

migrate: moving packages between releases

  vulcan migrate plan [--package <name>] [--from <version>] --to <version|latest|next> [--app <dir>]
      [--format md|json] [--verbose] [--root <dir>] [--source <owner/repo>@<ref>]...
      [--cache-dir <dir>] [--no-prebuilt]
      Say what an app must change to move a package between two releases, newer or older: the steps
      in order, the places in your code (file:line), codemods and data warnings. Read-only. Without
      --package, --to is latest or next and --from is not allowed.
  vulcan migrate apply [--package <name>] [--from <version>] --to <version|latest|next>
      [--app <dir>] [--force] [--root <dir>] [--source <owner/repo>@<ref>]... [--cache-dir <dir>]
      [--no-prebuilt]
      Run the codemods the plan links, each once and in order, stage what they wrote when the app
      was clean, then print the steps that stay manual. It refuses, unless --force, an app with
      uncommitted changes or outside git (when there is a codemod), a source that is not served, a
      package behind npm and a degraded plan.
  vulcan migrate notes --version <X.Y.Z> [--migration]
      Print the release notes of a version folder: the body of its log.md, then the packages.
      --migration prints instead the path of its migration.yaml when that file holds a block or
      cannot be read as YAML, and nothing otherwise.

flow: the pieces of work on the board

  vulcan flow add --title <text> [--why <text>] [--context <text>] [--next <text>]
      [--step <text>]... [--check <text>]... [--app <name>]... [--due <YYYY-MM-DD>] [--ref <ref>]
      [--actor <name>]
      Open a flow, to do and last in the work order, and print its id.
  vulcan flow set <flow id> [<state>] [--done <number>]... [--open <number>]... [--drop <number>]...
      [--step <text>]... [--check <text>]... [--app <name>]... [--title <text>] [--why <text>]
      [--context <text>] [--next <text>] [--due <YYYY-MM-DD>] [--ref <ref>]
      [--top | --after <flow id> | --end] [--actor <name>]
      State where a flow is and change it; give at least one change, and only what is given changes.
      The states: todo (planned, not started), doing (being worked on now, a commit passes), waiting
      (paused, or waiting for something else), ask (waiting for the owner to answer, a commit
      passes), done (all of it is live), dropped (will not be done). ask needs --next; done is
      refused while a step is open. Every step and check has a number, printed by flow add and flow
      set and shown on the board; --step and --check add one with the next number, and --done,
      --open and --drop name it by that number (or <flow id>.<number>). Exit 2 refuses the change
      and writes nothing, except when another change may have met this one or a move did not settle:
      then it says what was written.
  vulcan flow show [<flow id>] [--json] [--events <n>]
      Print one flow: its state and since when, owner, reason, context, steps, place in the work
      order, pull requests and its last events (10, or --events). It reads the log the board reads,
      so the two agree, and writes nothing. With no id: the flow of this session (Claude Code only),
      else the flow of the branch, else the only flow being done. Exit 1 when there is no log or
      none can be told; exit 2 for an unknown flow or bad arguments.

event: the agent event log

  vulcan event add --type <type> --summary <text> [--flow <flow id>] [--ref <ref>]
      [--status approve|park|reject] [--actor <name>]
      Write one row to the event log (the database .agents/local/vulz.db). Types: session-start,
      session-stop, msg-sent, msg-received, needs-owner, subagent-start, subagent-stop, commit, pr,
      decision, flow, deploy, tool-tick, usage. --status is required on a decision and refused
      elsewhere. With board.events.hooks.use on, sync installs the Claude Code hooks that write the
      log. Exit 2 on bad input.
  vulcan event tail [--since <time>] [--json]
      Print the events since a time (default: the last 24 hours); --json prints each as JSON.
  vulcan event commit-hook --repo <folder> --sha <sha> --branch <name>
      Run by the git post-commit hook that sync writes with board.events.postCommit.use on: log the
      commit just made, on the flow of its branch, else the only flow that is doing, from a commit
      of your own shell. Logs nothing for an amend, a rebase, a sha already logged, a repository
      other than --repo, a Claude Code session, an event log that is off, or when no flow is found.
      Prints nothing and exits 0 always.
  vulcan event ship <name> [--resume | --forget | --backfill <time>]
      Run the shipper of one transport of board.events.transports: it sends the events past that
      name's cursor to its destination and leaves when it has been idle for a minute. The event
      hooks start it; `vulcan project doctor` and the last_error of the cursor say why a transport
      is behind. A halt (a refused token, a TLS pin that does not match) ends by itself when the
      entry or its secret changes. The owner runs the three flags, never an agent (the guards refuse
      them): --resume clears a halt and the wait and starts it; --backfill <ISO 8601 time> sends the
      events from that time again; --forget deletes the cursor, lock and dead letters of a name that
      is not active. Exit 0 when idle or done, 1 when halted or another shipper holds the lock, 2 on
      an unknown name or bad input.
  vulcan event ship --wake
      Look at every active transport of this project and start the shippers that have rows to send;
      a child project runs it in its parent after a relay.

board: the page made from the log

  vulcan board show [--out <file>] [--open] [--since <date>] [--repo <owner/name>]... [--no-github]
      Fold the event log, with the pull or merge requests gh or glab can read, into flows and write
      one HTML file (default .agents/local/reports/board.html), from the last 7 days unless --since
      says otherwise. --repo names the repositories to read; --no-github reads neither GitHub nor
      GitLab. Exit 2 on bad input.
  vulcan board serve [--port <n>] [--open] [--since <date>] [--repo <owner/name>]... [--no-github]
      Serve the same page on 127.0.0.1 and push new events to it with no reload. The port is 4317,
      or a free one when that is busy; a busy --port fails.
  vulcan board ingest serve | token add --projects <KEY,KEY> | token list | token revoke <id> | key
      new, each with --config <file>
      Run a server that receives the events of projects over http, tcp and udp, and manage its
      tokens and key. http listens on 127.0.0.1 only, for a TLS proxy in front; tcp speaks TLS 1.3
      itself and udp its own sealed protocol, each when the config has it. token add prints the
      token once; key new makes the udp key and prints the public half. Exit 1 when the config or
      the data folder cannot be used, or key new finds its file there already; 2 on bad input.

page: one-off HTML pages

  vulcan page new <spec.json> [--out <name>]
      Make one static HTML page (a flow, a status, a before and after) from a JSON spec, in
      .agents/local/prototypes/ under the current folder.
  vulcan page schema
      Print the schema of the spec.

profile: how you like to work

  vulcan profile edit
      Say how you like to work (reply language, how to address you, tone, habits), saved in
      .agents/local/profile.json; vulcan profile alone does the same.
  vulcan profile set <key=value>...
      Set values with no questions, such as language=vi tone=friendly address.you=Sam; an empty
      value removes one. The way in where there is no terminal.
  vulcan profile show
      Print your profile.
  vulcan profile reply
      Print how to answer the owner, the part of the session digest an agent without the
      session-start hook reads.
  vulcan profile reset [--yes]
      Show what removing your answers would do; --yes removes them. The machine settings (agent,
      board, common) stay.

okf: a shipped tool

  vulcan okf <command> [<args>...]
      The knowledge bundle tool: OKF conformance check, gen and coverage. Every argument, --help
      included, goes to the pinned tool.

atlas: a shipped tool

  vulcan atlas <command> [<args>...]
      The MCP knowledge server over the wiki, changelogs and knowledge bundle. Every argument,
      --help included, goes to the pinned tool.

Also: vulcan help [<scope>], vulcan version
```

The `add` entry lists every flag `add` takes:

- `--app` for an app.
- `--lib` for a library other apps import.
- `--shared` for a side-neutral package other apps import.
- `--scope` names the package for any of them.

Both `--lib` and `--shared` take `--dir`.

See [vulcan package add](/references/commands/add).

If you pass an unknown command, `vulcan` prints `vulcan: unknown command 'foo' - run 'bun node_modules/.bin/vulcan help'`.
It exits with code 1.

The following list gives each command, its purpose, its exit codes, and its reference page:

- `init` ([vulcan project init](/references/commands/init)): Scaffold the project layer without overwriting existing files.
  With `--preset`, create a monorepo with its first app.
  Exit codes:
  - `0` on success.
  - `1` on a refusal, a missing name flag or unknown argument.
  - `2` on a bad `--key` without `--preset`.
  - Otherwise the exit code of the failing install, sync or check.

- `add` ([vulcan package add](/references/commands/add)): Add an app, a library other apps import with `--lib`, or a side-neutral shared package with `--shared`, from a preset to a monorepo that `init --preset` created.
  Exit codes:
  - `0` on success.
  - `1` on a refusal, a missing name flag or unknown argument.
  - Otherwise the exit code of the failing install, sync or check.

- `codemod` ([vulcan package codemod](/references/commands/codemod)): `package codemod src-imports [<dir>]`: move the imports of one app or package from `@/` to `#src` subpath imports; lists what it would write, and writes only with `--write`.
  Exit codes:
  - `0` on success.
  - `1` on an unknown argument.
  - `2` on an unknown codemod or a folder that does not exist.

- `preset` ([vulcan package diff](/references/commands/preset)): `package diff <package>`: read-only report of each file the preset of an app, a library or a shared package makes now against the file the package has.
  Exit codes:
  - `0` after a report. With `--check`, `1` when anything differs or is missing.
  - `1` on a refusal or an unknown argument.

- `sync` ([vulcan project sync](/references/commands/sync)): Write agent adapter files and manifest.
  Exit codes:
  - `0` on success.
  - `1` on invalid configuration, an agent choice that cannot be resolved, a `.claude/settings.json` that is not a JSON object, or an unknown argument.

- `agents` ([vulcan agent](/references/commands/agents)): Show, add, remove or re-choose the coding agents chosen on this machine, and write or take back their adapters.
  Exit codes:
  - `0` on success or when nothing needed changing.
  - `1` on an unknown agent or subcommand, a missing list, a failed write, `setup` without a terminal, or invalid configuration.
  - `2` on an unknown action.

- `visualize` ([vulcan page new](/references/commands/visualize)): Make one small static HTML page from a JSON spec, in `.agents/local/prototypes/`.
  `page schema` prints the spec's JSON Schema.
  Exit codes:
  - `0` on success.
  - `1` when the spec is missing or not renderable, nothing is written, or `.agents/local/` is missing or outside the project.

- `profile` ([vulcan profile](/references/commands/profile)): Tell VULCAN how you like to work (language, how to address you, tone, habits).
  `show` prints it.
  `reset --yes` removes your answers (without `--yes` it previews) and keeps the machine settings.
  Exit codes:
  - `0` on success.
  - `1` when cancelled, unreadable, not gitignored or on an unknown argument.

- `config` ([vulcan config](/references/commands/config)): `config effective` shows the config the commands read, in its seven groups, merged from the shipped defaults, the config of each pack and the project file.
  `config diff` lists the values the project file repeats.
  `config format` puts the keys of the config file in the canonical order.
  `config codemod` moves a config to a new shape.
  Exit codes:
  - `0` on success.
  - `1` when the config cannot be loaded, or `format --check` finds a key to move.
  - `2` on bad input, when there is no config to format, on `--reverse` of a codemod that is not reversible, or a config that cannot be ordered or moved.

- `clean` ([vulcan project clean](/references/commands/clean)): List what agents left in the tmp folder, `.agents/local/` and the events folder, and remove it with `--yes`.
  Exit codes:
  - `0` on a dry run, a removal or nothing to remove.
  - `1` when an item cannot be removed or on an unknown flag.

- `commit-check` ([vulcan check commit](/references/commands/commit-check)): Check a commit message for an agent signature and the project's subject shape, as the `commit-msg` hook that `sync` installs does.
  Nothing is checked until `check.commit.message` turns a check on.
  Exit codes:
  - `0` when clean or when no check is configured.
  - `1` on a problem.
  - `2` on bad input.

- `board` ([vulcan board show](/references/commands/board)): Fold the event log, and GitHub or GitLab pull requests when `gh` or `glab` can read them, into flows and write one read-only HTML page, by default `.agents/local/reports/board.html`.
  Exit codes:
  - `0` written, or when `board serve` or `board ingest serve` was stopped.
  - `1` the file cannot be written, `board serve` cannot start, `board ingest` cannot use its config or data folder, or `board ingest key new` finds a key there.
  - `2` on bad input.

- `event` ([vulcan event](/references/commands/event)): `flow add` and `flow set` keep the flows of the board ([Flows](/references/commands/flow)).
  `event add` writes a line to the agent event log and `event tail` reads it.
  With `board.events.hooks.use` on, `sync` installs the Claude Code hooks that write it; with `board.events.postCommit.use` on, it installs a git `post-commit` hook that logs a commit made in your own shell (`event commit-hook`).
  Exit codes:
  - `0` on success.
  - `1` when the log cannot be written or read.
  - `2` on bad input.

- `doctor` ([vulcan project doctor](/references/commands/doctor)): Check the project against the VULCAN contract and report violations.
  Exit codes:
  - `0` when conformant.
  - `1` on any contract violation or unknown argument.

- `upgrade` ([upgrade](#upgrade)): Bump the pinned `@venizia/vulcan` dependency and run sync.
  Exit codes:
  - `0` on success.
  - `1` on unknown argument or missing binary.
  - Otherwise the exit code of `bun add` or child `vulcan project sync`.

- `check changelog` ([vulcan check changelog](/references/commands/changelog)): `check changelog` is the gate over the changelog (dated entries, version folders, `migration` blocks).
  `migrate notes --version <X.Y.Z>` prints the release notes of a version.
  Exit codes:
  - `0` when every entry conforms or the notes are printed.
  - `1` when an entry does not conform, the codemod names cannot be checked, `notes` finds no version folder, the tool is missing or the configuration is invalid.
  - `2` for arguments that match no form.

- `migrate` ([vulcan migrate](/references/commands/migrate)): `migrate plan` lists what an app must change to move a package between two releases, newer or older.
  `migrate apply` runs the codemods the plan links.
  Exit codes:
  - `0` when a plan is printed or `apply` ran.
  - `1` when the plan cannot be made, `apply` is refused or a codemod fails, or the tool is missing.
  - `2` for a subcommand other than `plan` or `apply`, a missing `--to`, an unknown flag, a flag with no value, a flag of the other subcommand, or when there is nothing to serve.

- `rules` ([vulcan rules](/references/commands/rules)): `rules search` finds the rules a project follows from a few words, `rules get` prints the named rules in full and `rules list` lists them, all as JSON.
  Exit codes:
  - `0` with the JSON on stdout.
  - `1` when the config cannot be read.
  - `2` on bad arguments.

- `check runners` ([vulcan check runners](/references/commands/runners)): `check runners` lists every tracked file that runs an unscoped package fetched by name (rule `V-S01-002`).
  Exit codes:
  - `0` when there is none.
  - `1` when a file runs one.
  - `2` for any other arguments or when git cannot list the files.

- `layout` ([vulcan check layout](/references/commands/layout)): `check layout` lists the file names with a plural role, the folders that mix subfolders and loose files and the long source files of the package and layout folders.
  `--write-baseline` adopts them, `--prune-baseline` only drops the entries that match nothing any more.
  Exit codes:
  - `0` when every finding is in the baseline or `--write-baseline` wrote it; `--prune-baseline` exits as a plain run does.
  - `1` on a new finding or when the check cannot run (the config, the baseline, a folder outside git, a listing git does not give).
  - `2` on bad arguments.

- `okf` and `atlas` ([okf and atlas](#okf-and-atlas)): Run a shipped tool (`okf` or `atlas`) at the pinned package version.
  Exit codes:
  - `0` on tool success.
  - `1` on missing or unknown tool, unresolvable package, or invalid configuration.
  - Forwarded exit code from tool.

- `help`: Print usage information and available command options (`--help` and `-h` are aliases).
  Exit code: `0`.

- `version`: Print the installed VULCAN package version (`--version` and `-v` are aliases).
  Exit code: `0`.

## upgrade

`vulcan project upgrade` updates `@venizia/vulcan` in your project and regenerates agent adapters.

To update the package, `vulcan project upgrade` runs `bun add --dev --exact @venizia/vulcan@<target>`.
When the installation succeeds, the command runs the sync of the newly installed `node_modules/.bin/vulcan` as a child process.
Spawning a child process ensures the newly installed version generates adapters matching the new base rules.

Upgrade before you use a new config key. The config schema is strict, so a key from the version you are upgrading to is unreadable to the version you have now; see the Upgrading paragraph of [the configuration page](/references/configuration/) for what the hooks do meanwhile.

### Argument forms

With no flag the command targets `latest`; the table shows when that is refused. Choose the channel with a flag, or name a version. The channel is never stored in the config.

| Syntax                                                        | Installs                          | Behavior                                                                                                      |
| ------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `bun node_modules/.bin/vulcan project upgrade`                | `latest`                          | The stable release. Refused, exit `1`, when a prerelease is installed and `latest` is older or cannot be read |
| `bun node_modules/.bin/vulcan project upgrade --stable`       | `latest`                          | The stable release, even over a newer installed prerelease                                                    |
| `bun node_modules/.bin/vulcan project upgrade --nightly`      | The higher of `latest` and `next` | The newest published version, by semver. Never older than the stable release                                  |
| `bun node_modules/.bin/vulcan project upgrade <version\|tag>` | The version or tag you name       | Wins over `--stable` and `--nightly`                                                                          |

`--nightly` reads the dist-tags of `@venizia/vulcan` with `bun pm view`, so it uses the registry your project is configured for.
If `latest` is `0.4.8` and `next` is `0.4.8`, `--nightly` installs `0.4.8`. If `next` is `0.4.9-2`, it installs `0.4.9-2`.
Passing `--stable` and `--nightly` together exits `1`.

If the dist-tags cannot be used, `--nightly` prints `vulcan project upgrade: --nightly could not read the dist-tags of @venizia/vulcan - pass a version instead` and exits `1`.
That covers a failed `bun pm view` (its own error text is printed first), an answer that is not an object, and a `latest` or `next` value that is not a plain version.

When the installed `@venizia/vulcan` is a prerelease, `upgrade` reads the `latest` tag first. If `latest` is older, or cannot be read, it installs nothing, says so and exits `1`. Otherwise, and with `--stable`, it prints one note: the stable channel installs the latest stable release, and `--nightly` keeps the prerelease line.

### Example run

The following run pins `@venizia/vulcan` to version `0.4.8`, the version already installed, so `sync` changes nothing:

```text
$ bun node_modules/.bin/vulcan project upgrade 0.4.8
bun add v1.4.3 (c6da4a4d3)

installed @venizia/vulcan@0.4.8 with binaries:
 - vulcan

[6.00ms] done
  unchanged CLAUDE.md
  unchanged .claude/settings.json
  unchanged .claude/skills/vulz-build
  unchanged .claude/skills/vulz-docs
  unchanged .claude/skills/vulz-fix
  unchanged .claude/skills/vulz-plan
  unchanged .claude/skills/vulz-report
  unchanged .claude/skills/vulz-research
  unchanged .claude/skills/vulz-retro
  unchanged .claude/skills/vulz-review
  unchanged .claude/skills/vulz-ship
  unchanged .claude/skills/vulz-visualize
  unchanged .mcp.json
  unchanged .agents/local/vulcan.manifest.json
  unchanged .agents/atlas.manifest.json
  unchanged AGENTS.md
  unchanged .agents/local/profile.json
  unchanged .git/info/exclude
```

Everything down to `[6.00ms] done` is `bun add` output (the timing and a `Saved lockfile` line vary); the lines after it are `vulcan project sync` output. When the new version changes the adapters, the same lines read `replaced`.
The command exits 0 on success.

### Exit codes

`vulcan project upgrade` exits `0` on success.
The command exits `1` when `node_modules/.bin/vulcan` is missing.
It also exits `1` on an unknown argument, on `--stable` with `--nightly`, and on `--nightly` when the dist-tags cannot be read.
Otherwise, the command returns the exit code of `bun add` or of the child `vulcan project sync`.

## okf and atlas

`vulcan okf <args...>` and `vulcan atlas <args...>` run a shipped tool at the version pinned by `@venizia/vulcan`.
`okf` resolves to `@venizia/vulcan-okf` (`vulcan-okf`) and `atlas` to `@venizia/vulcan-atlas` (`vulcan-atlas`); see [okf](/references/okf/) and [atlas](/references/atlas/).
Everything after the scope goes to the tool.

The old `x <tool>` form of both still runs in this release, with a notice that names the new form, and it goes in the next one.

### Environment variables

When the project has a configuration file, `vulcan okf` and `vulcan atlas` set three environment variables:

| Variable              | Purpose                                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| `VULCAN_PROJECT_ROOT` | Project root path, read by atlas and okf                                                              |
| `VULCAN_CONFIG`       | Resolved project configuration serialized as JSON, including resolved packages                        |
| `VULCAN_MANIFEST`     | Manifest rendered fresh on each run, so atlas never reads a stale committed file; only atlas reads it |

When the project has no configuration file, they set none of these variables.
The child process still inherits the full process environment.
This behavior allows atlas to inspect external sources without a local project configuration.

## Running vulcan

Every example invokes VULCAN as `bun node_modules/.bin/vulcan` to run the `@venizia/vulcan` package pinned in your project dependencies.
Do not run `bunx vulcan` or `npx vulcan`: the name `vulcan` on npm belongs to another package. `node_modules/.bin/vulcan` is the pinned one.

`vulcan.mk` wraps these commands in `make` targets.
To use these targets, include the makefile in your project `Makefile`:

```text
-include node_modules/@venizia/vulcan/base/make/vulcan.mk
```

The following table lists the targets provided by `vulcan.mk`:

| Target                   | Description                                                                       |
| ------------------------ | --------------------------------------------------------------------------------- |
| `vulcan-sync`            | Write the agent adapters, settings, skill links and manifest from the config      |
| `vulcan-doctor`          | Check the project against the VULCAN contract                                     |
| `runners-check`          | Fail when a tracked file runs an unscoped package by name                         |
| `okf-check`              | Check the knowledge bundle against OKF v0.2                                       |
| `okf-check-strict`       | okf-check plus the house rules: links, style, coverage, freshness                 |
| `okf-gen`                | Regenerate the generated pages and regions of the knowledge bundle                |
| `okf-coverage`           | Report how much of the code the knowledge bundle covers                           |
| `surface-gen`            | Write the public API surface from the built .d.ts                                 |
| `surface-check`          | Fail when the public API surface differs from the committed one                   |
| `atlas-symbols`          | Print the symbols atlas reads from the built or installed .d.ts                   |
| `atlas-releases`         | Print the release table atlas computes from the tags                              |
| `wiki-links-check`       | Fail when the wiki or the knowledge bundle names a source path git does not track |
| `wiki-anchors-check`     | Fail when a wiki `#fragment` link has no matching heading; needs a build          |
| `conflict-markers-check` | Fail when a tracked file holds a git conflict marker                              |

### The wiki gates

Three gates keep a VitePress wiki honest.

- `make wiki-links-check`
  - This gate reads every `.md` file under `docs/wiki/content` and `.agents/knowledge`.
  - Three kinds of references must each be tracked by git:
    - A GitHub link into your repository (`<owner>/<name>/blob/main/<path>` or `tree/main/<path>`).
    - A backticked path under a source folder.
    - A concept's `resource:`.
  - The source folders are the folders of the config `layout` (`backend`, `frontend`, `shared`, `other`) plus `docs/`, `scripts/` and `.agents/`.
  - With no `layout` they are `packages/`, `examples/`, `scripts/`, `docs/` and `.agents/`.
  - A gitignored file is not on GitHub.
  - Set `WIKI_REPO` (`owner/name`) in your Makefile before the include. Without it the gate refuses to run.
  - `WIKI_LINKS_FLAGS` takes:
    - `--dirs` (the folders to walk).
    - `--skip-prose` (folders where a backticked path may name history or a file of another project, so only links and resources are checked; the changelogs by default).
    - `--skip` (generated pages that are never checked).
- `make conflict-markers-check`
  - This gate reads every file git tracks, code and docs.
  - It fails on a line that starts with `<<<<<<<`, `|||||||` or `>>>>>>>`, or is exactly `=======`.
  - So a setext heading underlined with exactly seven `=` fails too: write it with `#`.
  - Binary files and links are not read.
  - `make wiki-links-check` runs it first. So a project that runs that gate has this one too.
  - `CONFLICT_MARKERS_FLAGS='--skip <path prefix>'` leaves out files that hold markers on purpose.
- `make wiki-anchors-check`
  - This gate reads the built site. Run `make docs` first.
  - It fails on a link to a heading, or to a page, that does not exist.
  - It reads the ids VitePress emitted, never a computed slug.
  - `WIKI_ANCHORS_FLAGS` takes `--content`, `--dist` and `--skip <prefix,...>`: source files or folders that are not read, for pages your build excludes (VitePress `srcExclude`), spelled as `--content` is.

The entry scripts are `base/checks/wiki-source-links.ts` and `wiki-anchors.ts`, run by bun from the repository root.

## See also

- [Configuration](/references/configuration/)
