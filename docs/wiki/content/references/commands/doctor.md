---
title: vulcan project doctor
description: Check the project against the VULCAN contract and fix every reported violation.
---

# vulcan project doctor

`vulcan project doctor` checks your project against the VULCAN contract.
It verifies configuration files, rule declarations, skills, Makefiles, hooks, adapters and repository structure.

An exit code of `0` indicates a conformant project.
An exit code of `1` indicates one or more contract violations.

Each violation line follows the shape `[check] file: message`.
The final line prints `vulcan project doctor: OK` on success or `vulcan project doctor: N violation(s)` on failure.
A line that starts with `info` is a note, not a violation: it never changes the exit code or the final line. A line that starts with `warning` is louder than a note and still not a violation: the exit code stays `0`, and the final line becomes `vulcan project doctor: OK with N warning(s)` ([format](#format)).

When all checks pass, the command reports an OK status:

```text
$ bun node_modules/.bin/vulcan project doctor
vulcan project doctor: OK
```

## Checks

If the configuration cannot be loaded, `vulcan project doctor` reports only `config`.
Otherwise, it runs the checks of the table below in sequence, then prints the warnings and the notes.
Doctor runs `skills` twice: shipped-name checks run before `make`, while skill linting runs after `tags`.

| Check                                 | What it verifies                                                                                                                                                                                                                                                                                                                                                                                       | Typical fix                                                                                                                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config`                              | The configuration file exists and conforms to the VULCAN schema                                                                                                                                                                                                                                                                                                                                        | Correct invalid syntax or remove unrecognized keys in `.configs/vulcan.config.mts`                                                                                                 |
| `layout`                              | Required files `AGENTS.md`, the `.agents/rules/` folder and the knowledge bundle root exist; the old file `.agents/rules.md` fails with the codemod that moves it                                                                                                                                                                                                                                      | Run `bun node_modules/.bin/vulcan project init` to create missing files                                                                                                            |
| `rule-ids`                            | Project rule references in `.agents/rules/` point to base rules the base carries                                                                                                                                                                                                                                                                                                                       | Drop references to rules the base does not carry or assign bare IDs to project extensions                                                                                          |
| `rule-slots`                          | Every base rule slot receives a valid choice option in configuration                                                                                                                                                                                                                                                                                                                                   | Provide an allowed choice in `.configs/vulcan.config.mts` under `rules`                                                                                                            |
| `skills` (shipped names)              | Project skills avoid names reserved by shipped skills                                                                                                                                                                                                                                                                                                                                                  | Rename the colliding skill directory under `.agents/skills/`                                                                                                                       |
| `make`                                | The project `Makefile` includes `vulcan.mk` and avoids shipped target names                                                                                                                                                                                                                                                                                                                            | Add the `-include` line or rename conflicting project make targets                                                                                                                 |
| `adapters`                            | Generated files, settings and links match configuration                                                                                                                                                                                                                                                                                                                                                | Run `bun node_modules/.bin/vulcan project sync`                                                                                                                                    |
| `manifest`                            | The local manifest, the atlas descriptor and its temporary copy match the project configuration                                                                                                                                                                                                                                                                                                        | Run `bun node_modules/.bin/vulcan project sync` and commit the descriptor and the copy                                                                                             |
| `changelog-folders`                   | A project with version folders under its changelog directory has a vulcan installed whose atlas reads them                                                                                                                                                                                                                                                                                             | Install the vulcan version the message names                                                                                                                                       |
| `tags`                                | Git tags matching `knowledge.atlas.tagPattern` resolve to declared packages                                                                                                                                                                                                                                                                                                                            | Declare the package, add an alias, or add the tag to `knowledge.atlas.ignoreTags`                                                                                                  |
| `skills` (warning)                    | A skill's description has no "Use when" part, so atlas cannot tell an agent when to load it; never a failure                                                                                                                                                                                                                                                                                           | Start the description with when to use the skill                                                                                                                                   |
| `skills` (skill lint)                 | Project skills satisfy authoring rules for frontmatter and structure                                                                                                                                                                                                                                                                                                                                   | Fix frontmatter formatting, limits, or missing sections in `SKILL.md`                                                                                                              |
| `style`                               | Packages declare `@venizia/dev-configs` and lint configuration files import the shared style                                                                                                                                                                                                                                                                                                           | Add `@venizia/dev-configs` as a devDependency and import it in lint configuration files                                                                                            |
| `scaffold`                            | Workspaces declare packages and the knowledge index replaces scaffold text                                                                                                                                                                                                                                                                                                                             | Add `packages` in configuration and remove `vulcan:scaffold` from `index.md`                                                                                                       |
| `apps`                                | Each `backend`, `frontend`, `shared` folder of `layout` is a workspace; each package is in a listed folder (`other` too)                                                                                                                                                                                                                                                                               | Add `<folder>/*` to `workspaces`, or move the package or fix `layout`                                                                                                              |
| `agents`                              | The stored agents file parses and names only known agents                                                                                                                                                                                                                                                                                                                                              | Fix the key it names in `.agents/local/profile.json`, then run `vulcan project sync --agents <list>`                                                                               |
| `guards-pin`                          | The package the guards run from (`agent.hooksFolder`, else `node_modules`) has `base/hooks/guard.ts`. With an older release `sync` writes the three guard entries of release 0.5.0-18, which work with it, and the check says so; when the settings hold the `guard.ts` entry instead it cannot run and every call bar a repair line is denied, and the check says that. Only with `agent.hooksFolder` | Pin a release that has `guard.ts` (`make pin-guard` in this repository), then run `vulcan project sync`. A warning                                                                 |
| `run-workflow`                        | `guard.antigravity.runWorkflow` is on in a project that uses Antigravity: `run_workflow` runs Python the guards cannot read, so every guard of the project is advisory for it (a warning, never a failure)                                                                                                                                                                                             | Set `guard.antigravity.runWorkflow` back to `{ use: false }`, or accept it; the owner chose it                                                                                     |
| `agent-hooks`                         | In a project that uses Antigravity and has the VULCAN entry in `.agents/hooks.json`, no other entry has a `SessionStart` or `Stop` item that is not a command hook: agy ignores the whole file for one, and the VULCAN guards with it                                                                                                                                                                  | Write the item as a flat command hook (`{ "type": "command", "command": "..." }`, no matcher group); `vulcan project sync` writes the VULCAN entry whatever the file holds         |
| `format` (warning)                    | `.configs/formatters/fmt.toml` has `[fmt]` with `flavor = "oxfmt"` and a `fmt` script passes it with `--config` and `--no-script` (a `lint.toml` needs the same for `lint`); no old copy is left; no oxfmt config is left                                                                                                                                                                                                                                                                                       | Add the section, rename the script, delete the config or the copy                                                                                                                  |
| `commit-hook` (warning)               | A commit check is on and this clone's `commit-msg` hook is missing, stale or skips the check; or `board.events.postCommit.use` is on and the `post-commit` hook is                                                                                                                                                                                                                                     | Run `bun node_modules/.bin/vulcan project sync`; for your own hook, add the line the warning shows                                                                                 |
| `events-size` (warning)               | The event database holds more than twice `board.events.maxSize`, `maxSize` is less than an empty database takes, or its `-wal` log file is very large                                                                                                                                                                                                                                                  | Run `vulcan project clean --events --yes`, raise `maxSize`, or find the process that holds the database open                                                                       |
| `transports` (error, warning or note) | The profile entry of a transport has another `type` than the config's (error), a parent path that is not a `vulz.db` or reaches a file twice (error), a secret pinned to another host than the entry's (error); a profile name with no config entry or a secret file that is missing, a link or open to others (warning); a config entry with no profile entry (note)                                  | Make the profile entry match the config entry by name and type, or turn it off; `chmod 600` the secret file                                                                        |
| `events-store`                        | `.agents/local/vulz.db` is not SQLite, fails its own check, or was written by a newer VULCAN                                                                                                                                                                                                                                                                                                           | Damaged: close the sessions, move `vulz.db`, `vulz.db-wal` and `vulz.db-shm` aside together. Newer: upgrade `@venizia/vulcan`                                                      |
| `profile` (warning)                   | `.agents/local/profile.json` cannot be read, is not ignored by git, or is tracked by git                                                                                                                                                                                                                                                                                                               | Fix or delete the file and run the profile form again; ignore `.agents/local/` or untrack the file                                                                                 |
| `guards` (note)                       | Notes list each `guard.writes.commands` pattern and `guard.git.askPush`                                                                                                                                                                                                                                                                                                                                | Change the list in the config                                                                                                                                                      |
| `local` (warning)                     | The project's tmp folder is too deep for a browser socket path                                                                                                                                                                                                                                                                                                                                         | Set `common.local.tmp` to a short folder and run `vulcan project sync`, or check out at a shorter path                                                                             |
| `local` (failure)                     | `common.local.tmp` still gives a browser socket path over 107 characters                                                                                                                                                                                                                                                                                                                               | Use a shorter folder name or a shorter checkout path                                                                                                                               |
| `board-autostart` (note)              | `board.serve.autoStart` of `.agents/local/profile.json` is on, but `board.events.hooks.use` is off or the project has no `@venizia/vulcan-board` at this version, so no board is started                                                                                                                                                                                                               | Set `board.events.hooks.use` to `true` and add `@venizia/vulcan-board`, or turn `autoStart` off                                                                                    |
| `atlas-source` (warning)              | The last atlas server run recorded a source problem                                                                                                                                                                                                                                                                                                                                                    | Run `vulcan atlas status` for the record; fix the remote or the network, or `vulcan atlas pull` the source                                                                         |
| `prepare` (note)                      | No install script runs `vulcan project sync`, so a fresh clone has no hooks                                                                                                                                                                                                                                                                                                                            | Add the `prepare` script the note prints (`vulcan project init --preset` writes it for a new project)                                                                              |
| `claude-settings` (warning)           | Git tracks `.claude/settings.json`, which `sync` writes in every clone                                                                                                                                                                                                                                                                                                                                 | `git rm --cached .claude/settings.json`; sync keeps it out of git from then on                                                                                                     |
| `config-defaults` (note)              | N values of the config repeat what the shipped defaults give                                                                                                                                                                                                                                                                                                                                           | Run `vulcan config diff` and delete them                                                                                                                                           |
| `config-modules` (warning)            | A module of the config that the guards cannot protect                                                                                                                                                                                                                                                                                                                                                  | Move it under `.configs/` and import it by a relative path                                                                                                                         |
| `config-order` (note)                 | The top-level keys of the config are not in the canonical order                                                                                                                                                                                                                                                                                                                                        | Run `vulcan config format`                                                                                                                                                         |
| `config-remove` (warning)             | A `remove` entry matches nothing, so it does nothing                                                                                                                                                                                                                                                                                                                                                   | Delete the entry                                                                                                                                                                   |
| `workspace-packages` (warning)        | A workspace member of the root `package.json` is not named by the `packages` list the config writes                                                                                                                                                                                                                                                                                                    | Add it (a member with `"private": true` is not asked for), or delete `packages` so it is derived from the workspaces                                                               |
| `project-key` (warning)               | `board.events.hooks.use` is on and `project.key` is not set, so no flow can be created                                                                                                                                                                                                                                                                                                                 | Add `project: { key: 'KEY' }` to the config and run `vulcan project sync`                                                                                                          |
| `private-values` (warning)            | A tracked file holds a private key, a token, URL credentials, an IPv4 address or a machine path                                                                                                                                                                                                                                                                                                        | Remove it from the file, or record the decision in `check.doctor.privateValues.acknowledged`                                                                                       |
| `file-layout` (warning, note)         | A plural file name, a mixed folder or a long source file that the layout baseline does not hold                                                                                                                                                                                                                                                                                                        | Rename, move or split, adopt the findings with `vulcan check layout --write-baseline`, or drop the baseline entries that match nothing with `vulcan check layout --prune-baseline` |
| `mcp` (warning)                       | `.mcp.json` holds the canonical `atlas` entry, is not untracked and unignored, and the Claude settings enable `atlas`                                                                                                                                                                                                                                                                                  | Use the shown entry; ignore `/.mcp.json` or run `vulcan project sync` (details below)                                                                                              |
| `local` (warning)                     | Stray entries directly under `.agents/local/`                                                                                                                                                                                                                                                                                                                                                          | Move them to `tmp/`, `reports/` or `agents/<name>/`                                                                                                                                |
| `local` (note)                        | `VULCAN_OWNER_REPLY=off` is set in the shell that runs `doctor`                                                                                                                                                                                                                                                                                                                                        | Unset it in a shell the owner works in                                                                                                                                             |
| `local` (warning)                     | `.claude/settings.json` or `.claude/settings.local.json` sets `VULCAN_OWNER_REPLY=off` in `env`                                                                                                                                                                                                                                                                                                        | Remove it from `env`                                                                                                                                                               |
| `local` (warning)                     | `.agents/local/` is incomplete, not gitignored, or holds leftovers                                                                                                                                                                                                                                                                                                                                     | Run `bun node_modules/.bin/vulcan project sync`; for leftovers, run the `vulcan project clean` command it names                                                                    |

Full text of the rows that were shortened:

- `manifest`: `.agents/local/vulcan.manifest.json`, the committed `.agents/atlas.manifest.json` and the temporary data-only copy of it at `.agents/vulcan.manifest.json` match the project configuration. The copy is kept until a later release, for atlas of 0.5.0-6 and before.
- `commit-hook`: `check.commit.message` has a check on and this clone's `commit-msg` hook is missing, stale or skips `vulcan check commit`; or `board.events.postCommit.use` is on and this clone's `post-commit` hook is missing, stale or does not run `vulcan event commit-hook`.
- `events-store`: `.agents/local/vulz.db` is SQLite, passes its own check and was not written by a newer VULCAN.
- `profile`: `.agents/local/profile.json` cannot be read, is not ignored by git, or is tracked by git. An unknown key is refused: the file takes the profile keys and `agent`, `board`, `common`. An old key (`agents`, `events`, `local`, `board.agents`) is refused by name until `vulcan project sync` has moved it.
- `atlas-source`: the last atlas server run recorded a source as failed, as failing its refresh (an older index is served), or as building for over ten minutes in a live server.
- `prepare`: no install script (`prepare` or `postinstall`) of the root `package.json` runs `vulcan project sync` (directly, or through `make <target>`: doctor reads the Makefile, the files it includes, the prerequisites of the target and the targets its recipes call with `make` or `$(MAKE)`, a few levels deep, and never runs them), so a fresh clone has no hooks until someone runs it. For a `make` script the note asks for the sync line in one of those recipes and keeps the script.
- `config-modules`: a module of the config the guards cannot protect is one of:
  - the config file or a module that is or leads outside `.configs/` (a relative import, a link, a package of this repository such as a workspace member or a `file:` dependency)
  - a module reached through an alias
  - a specifier that names nothing the project has
  - a file that cannot be read
- `file-layout`: a file name with a plural role (`user.helpers.ts`), a folder that mixes subfolders with loose source files, or a source file over `check.layout.maxLines`, that `.configs/vulcan/layout/baseline.json` does not hold. What the baseline holds is one note.
- `mcp` fix: use the entry the warning shows; ignore `/.mcp.json` or run `vulcan project sync` at the top level; run `vulcan project sync`.

A missing or out-of-date Atlas, rules or skills block in `AGENTS.md` prints an `info [agents] AGENTS.md: ...` line. It is a note that never fails.

The `skills` lint rule for contents accepts `**Contents**`, `## Contents`, `### Contents` or an okf generated-contents comment.

The `mcp` check looks at `.mcp.json` only when a chosen agent reads it. A release refuses when git lists the file as untracked and not ignored.

A `commit-hook` fix for a hook in the `core.hooksPath` folder is the same line.

The `profile` fix for a tracked file is `git rm --cached .agents/local/profile.json`.

The `local` checks are described in [local](#local).

### config

An invalid configuration file or an unrecognized configuration key triggers this check.

```text
$ bun node_modules/.bin/vulcan project doctor
  [config] .configs/vulcan.config.mts: .configs/vulcan.config.mts: invalid config
  bogus: Unrecognized key: "bogus"
vulcan project doctor: 1 violation(s)
```

The check also reports a missing file, load failures, or missing default exports:

- If no configuration exists, it reports `no .configs/vulcan.config.mts found in <root>` for file `.configs/`. Run `bun node_modules/.bin/vulcan project init` to create one. A config under another extension (`.ts`, `.mjs`, `.js`) is not read.
- If import fails, it reports `<file>: failed to load - ...`. Fix syntax or runtime errors in the file.
- If the default export is absent, it reports `<file>: no default export - write 'export default { ... }'`. Export the configuration object as default.

### layout

A missing `AGENTS.md`, `.agents/rules/` folder or knowledge bundle directory triggers this check. A project that still has the file `.agents/rules.md` and no folder fails too: run `bun node_modules/.bin/vulcan config codemod rules-tree --write`.

```text
$ bun node_modules/.bin/vulcan project doctor
  [layout] AGENTS.md: missing - run 'bun node_modules/.bin/vulcan project init'
vulcan project doctor: 1 violation(s)
```

### rule-ids

A rule reference in `.agents/rules/` using `V-` for a base rule the base does not carry triggers this check.

```text
$ bun node_modules/.bin/vulcan project doctor
  [rule-ids] .agents/rules: V-Z-99 is not a base rule - give the extension a bare ID
vulcan project doctor: 1 violation(s)
```

When the ID belongs to a rule pack the project does not follow, the message is `<id> is in the <pack> pack - add '<pack>' to agent.packs in the config`.

### rule-slots

A missing slot choice, an invalid option value, or a non-slot rule key in configuration triggers this check.

```text
$ bun node_modules/.bin/vulcan project doctor
  [rule-slots] .configs/vulcan.config.mts: V-W02-001 needs a choice: rules: { 'V-W02-001': on-user-word | read-only }
vulcan project doctor: 1 violation(s)
```

When a chosen value is invalid, the check reports `<id>: '<choice>' is not an option (<options>)`.
For a rule key that is not a slot, a bare one such as `W-01` included, the check reports `<id> is not a slot - only <slots> take a choice`.

### skills

A project skill whose name starts with `vulz-` (the prefix of the shipped skills) or that breaks the skill authoring lint rules triggers this check.

The following output drops one line that belongs to the `adapters` check:

```text
$ bun node_modules/.bin/vulcan project doctor
  [skills] .agents/skills/vulz-docs: 'vulz-docs' is a shipped skill - rename the project skill, for example to 'demo-app-docs'
vulcan project doctor: 2 violation(s)
```

When a skill breaks authoring rules, doctor reports the lint failure.
The following output drops one line that belongs to the `adapters` check:

```text
$ bun node_modules/.bin/vulcan project doctor
  [skills] .agents/skills/my-skill: SKILL.md: name 'My Skill' - at most 64 characters of a-z, 0-9 and hyphens, never 'claude' or 'anthropic'
vulcan project doctor: 2 violation(s)
```

The runner lints project skills against authoring rules:

| Rule                | Requirement                                                                                        | Fix                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Frontmatter syntax  | Frontmatter must be valid YAML; invalid YAML reports `the frontmatter is not valid YAML at line N` | Correct syntax errors at the indicated line in `SKILL.md`                           |
| Name format         | Matches `^[a-z0-9-]{1,64}$`; no `claude` or `anthropic` in it (substring test)                     | Update `name` in `SKILL.md` frontmatter                                             |
| Description length  | Description must be between 1 and 1024 characters with no XML tags                                 | Update `description` in the frontmatter to fit the limit                            |
| Body line limit     | The `SKILL.md` body must be under 500 lines                                                        | Move detailed content into reference files                                          |
| Contents list       | Markdown files over 100 lines need a contents list in their first 30 lines                         | Add a contents list within the first 30 lines of the file                           |
| Reference depth     | Reference markdown files must be linked from `SKILL.md` directly, one level deep                   | Link all reference files from `SKILL.md` instead of linking between reference files |
| Flat layout         | Skills must reside directly in `.agents/skills/<name>`                                             | Move nested skill directories up to `.agents/skills/<name>`                         |
| Script requirements | Skills containing script files require a `## Requirements` or `## Prerequisites` section           | Add a `## Requirements` or `## Prerequisites` section to `SKILL.md`                 |

### make

A missing include directive or a target name that conflicts with shipped make targets triggers this check.
Doctor scans `Makefile` and any file it includes recursively, ignoring includes under `node_modules`.

```text
$ bun node_modules/.bin/vulcan project doctor
  [make] Makefile: 'okf-check' is a shipped target - give the project target another name
vulcan project doctor: 1 violation(s)
```

If the include line is missing, the check reports `add: -include node_modules/@venizia/vulcan/base/make/vulcan.mk`.

### adapters

Missing, modified, or out-of-sync agent adapter files trigger this check.

```text
$ bun node_modules/.bin/vulcan project doctor
  [adapters] CLAUDE.md: not synced yet - run 'bun node_modules/.bin/vulcan project sync' (make vulcan-sync) first
vulcan project doctor: 1 violation(s)
```

When files are missing, doctor prints `not synced yet` once rather than repeating per file.
For modified files, the check reports `stale (<status>) - run 'bun node_modules/.bin/vulcan project sync'`.
When sync skips a file, it reports the reason or `shadows a shipped skill - rename it ('vulcan project doctor' reports it)`.

### manifest

A missing or outdated `.agents/local/vulcan.manifest.json`, `.agents/atlas.manifest.json` or `.agents/vulcan.manifest.json` triggers this check.

The last one is a temporary data-only copy of the descriptor. It is kept until a later release, because atlas of 0.5.0-6 and before reads a source's manifest only at that path. The message says so.

For the temporary copy too, the fix is the same: run `vulcan project sync` and commit it.

In a repository that publishes nothing (no `knowledge.atlas.index.keys`, and git tracks no descriptor), only the local manifest is checked. A descriptor left untracked by an earlier sync is a violation there. `vulcan project sync` fixes it by deleting it.

A descriptor git tracks makes the repository a source. It is checked like the rest, and doctor never asks to untrack it.

When git cannot say (not a repository, a broken index), the descriptor counts as tracked.

```text
$ bun node_modules/.bin/vulcan project doctor
  [manifest] .agents/atlas.manifest.json: stale against the config, or edited by hand - the manifest is generated, never edit it: edit .configs/vulcan.config.* and run 'bun node_modules/.bin/vulcan project sync' and commit it
vulcan project doctor: 1 violation(s)
```

When the file is absent, the check reports:

- For a committed file: `missing - run 'bun node_modules/.bin/vulcan project sync' and commit it`
- For the local manifest: `missing - run 'bun node_modules/.bin/vulcan project sync'`

### tags

A git tag matching `knowledge.atlas.tagPattern` that names an undeclared package directory triggers this check.

```text
$ bun node_modules/.bin/vulcan project doctor
  [tags] git tags: tag ghost-v1.0.0 reads as a release of 'ghost', which no package declares - declare it (retired: true if it is gone), add it as an alias, or ignore the tag (knowledge.atlas.ignoreTags)
vulcan project doctor: 1 violation(s)
```

The check is skipped if `knowledge.atlas.tagPattern` has no `<dir>`.
It is also skipped when the directory is not a git repository.
To resolve the tag error, declare the package in `.configs/vulcan.config.mts` under `packages`.
Set `retired: true` if the package is no longer maintained.
Alternatively, add the directory to `aliases` on the package or add the pattern to `knowledge.atlas.ignoreTags`.

### style

A missing `@venizia/dev-configs` dependency or a lint configuration file not building on the shared style triggers this check.
Doctor examines `lint.toml` in `.configs/linters/` (its `config` must name a preset of `@venizia/dev-configs`) and, for a project still on the older layout, `oxlint|eslint.config.(mts|ts|mjs|js|cjs)` in `.configs/lints/`, of the root, `packages/*`, and configured package paths.

A project that still has the oxlint and ESLint configs and no `lint.toml` passes, with one note that names `.configs/linters/lint.toml`. A `[fmt]` table in the root `bunfig.toml` with no `.configs/formatters/fmt.toml` gets the same kind of note.

```text
$ bun node_modules/.bin/vulcan project doctor
  [style] package.json: add @venizia/dev-configs as a devDependency - here, or at the root
vulcan project doctor: 1 violation(s)
```

When a lint configuration file does not import the shared package, it reports `build on the shared style: import from @venizia/dev-configs`.
When no lint configuration files exist at all, the check reports `add @venizia/dev-configs as a devDependency` without the suffix.

### scaffold

A workspaces project without declared packages or an unedited scaffold marker in knowledge triggers this check.

```text
$ bun node_modules/.bin/vulcan project doctor
  [scaffold] .agents/knowledge/index.md: still the scaffold - describe the project, then delete the vulcan:scaffold line
vulcan project doctor: 1 violation(s)
```

For workspaces without declared packages, the file column is the configuration file.
The check reports `package.json declares workspaces but the config lists no packages and none could be derived - give each workspace member a package.json with a name, or add packages: [{ dir, name, path }] in release order`.

### agents

`.agents/local/profile.json` is the file where `sync` stores your agents. It must be valid JSON and name only known agents. A broken file is a violation instead of a silent default.

Fix the key it names, then run `vulcan project sync --agents <list>`. The file also holds your profile, so do not delete it for this.

The `adapters` check looks at the adapters of the agents you chose. So a machine that chose `omp` is not asked for `CLAUDE.md`.

```text
$ bun node_modules/.bin/vulcan project doctor
  [agents] .agents/local/profile.json: .agents/local/profile.json is not valid JSON - fix it (or move it aside), then run: vulcan project sync --agents <list>
vulcan project doctor: 1 violation(s)
```

### apps

This check is triggered by either of these:

- A `backend`, `frontend` or `shared` folder of `layout` missing from `package.json` workspaces. (`<folder>/*`, `<folder>/**`, the `./` forms and any glob that matches a package there, such as `frontends/*/*`, all count.)
- A package outside every listed folder.

A folder listed under `project.layout.other` need not be a workspace. A package under it is allowed. So a project can declare its layout while keeping documentation, third-party code or tests outside the sides. A package under no listed folder is still reported.

Projects without `layout` skip it.

The following sample shows just one message from this check, with every other line left out:

```text
$ bun node_modules/.bin/vulcan project doctor
  [apps] .configs/vulcan.config.mts: package core-api lives at apps/core-api, outside every layout folder (services, web)
```

Retired packages are not checked. A library package (type `lib`) does not have to sit in a layout folder, but a workspace glob has to cover its folder.

### mcp

These are warnings, the same level as [format](#format): exit code `0`, `vulcan project doctor: OK with N warning(s)`.

Claude Code, omp and Copilot CLI read the root `.mcp.json`, which `vulcan project sync` writes on each machine.

Claude enables a project server on its own only under the name the managed settings list.

The check looks at the file only when one of those agents is chosen on this machine. A missing file is the `adapters` check's (not synced yet).

The check expects:

- `.mcp.json` holds the entry `sync` writes, a server named `atlas` that runs `bun node_modules/.bin/vulcan atlas mcp --root .`;
- git does not list it as untracked and not ignored: a clone where nothing hides it gets ``untracked and not ignored, so a clean-tree check (a release) refuses to run. Add `/.mcp.json` to .gitignore, or run `vulcan project sync` at the top level of the repository, which lists it in .git/info/exclude.``;
- `.claude/settings.json` (written by `vulcan project sync`, when it exists) lists `atlas` in `enabledMcpjsonServers`.

Anything else is a warning that shows the expected entry:

- a file that is not JSON;
- the server under another name (`ignis-atlas`, which Claude does not enable automatically);
- an `atlas` entry with another root (`--root ../ignis` serves another project's knowledge and only works where the folders sit side by side);
- settings that do not enable `atlas`.

```text
  warning [mcp] .mcp.json: the atlas entry is { "command": "bun", "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "../ignis"] }, expected "atlas": { "command": "bun", "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."] }
  warning [mcp] .claude/settings.json: enabledMcpjsonServers does not include atlas (has: ignis-knowledge): Claude asks before using the server - run vulcan project sync
```

To serve another project's knowledge too, declare it as an `knowledge.atlas.sources` entry in `.configs/vulcan.config.mts`; `--root` stays `.`.

### commit-hook

A warning, not a violation: a hook belongs to one clone, and a fresh CI checkout has none. It appears only when `check.commit.message` turns a check on ([vulcan check commit](/references/commands/commit-check)), the folder is a git repository, and the clone's `commit-msg` hook is not in order.

```text
  warning [commit-hook] .git/hooks/commit-msg: the commit-msg hook is not installed, so commit messages are not checked - run 'bun node_modules/.bin/vulcan project sync' (make vulcan-sync)
```

| Message                                             | Cause                                                                                                 | Fix                                                                            |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `is not installed`                                  | No `commit-msg` hook in the clone                                                                     | Run `vulcan project sync`                                                      |
| `is out of date`                                    | A hook that `sync` wrote from an older template, or one that lost its execute bit                     | Run `vulcan project sync`                                                      |
| `does not run the commit check`                     | A hook of yours, or the hook in the `core.hooksPath` folder, does not call the command                | Add `bun node_modules/.bin/vulcan check commit "$1"` to it                     |
| `this project's commit check is not installed: ...` | The repository's one `commit-msg` hook was written by another project of it; `sync` does not touch it | Let that project own it, or remove the hook and run `vulcan project sync` here |

The last message reads `this project's commit check is not installed: the hook belongs to ...`; the other project is the top level or a folder below it.

### transports

The `board.events.transports` list of the config is joined with the same names in `.agents/local/profile.json`; an entry ships only when both say `use: true` and the same `type`. An error: the profile entry has another `type` (it stays off, so a token is never sent to a destination of another kind), a parent path does not end in `vulz.db`, is this project's own database or reaches the same file as an earlier entry, or a secret is pinned (`sendTo`) to another host than the entry points to, or a `udp` profile entry has no `serverKey`, the server's Ed25519 public key (32 bytes in base64; a small-order key is refused, since anyone can sign under it). A warning: a profile name with no config entry (a typo), or a secret file that is missing, is not a regular file, sits outside `.agents/local/secrets/` or is readable by other users. A note: a config entry with no profile entry, which is the normal state of a fresh clone and of CI.

```text
  [transports] transports.central: the profile entry has type "tcp" but the config says "http": it is off, so nothing is sent to a destination of another kind
```

### events-size

A warning: the event database `.agents/local/vulz.db` holds more than twice `board.events.maxSize` besides the rows retention never removes ([flow](/references/commands/event/) statements, the work order, moved ids), those rows alone are over `maxSize` (raise it), `maxSize` is less than an empty database takes (about 180 KB: no clean can reach it, so raise it), or its `-wal` log file is over 128 MB. The retention removes rows by age and size in small chunks, so a database this far over means it has not run, or a process keeps the database open and nothing folds the log in. Run `vulcan project clean --events --yes`, raise `maxSize`, or find the process. It appears only when the log is on or a limit is set.

```text
  warning [events-size] .configs/vulcan.config.mts: the event database /path/.agents/local/vulz.db holds 121.4 MB, more than twice board.events.maxSize (50MB) - run `vulcan project clean --events --yes` or raise maxSize
```

### events-store

A failure: `.agents/local/vulz.db` cannot be used. It is not an SQLite file, it fails `PRAGMA quick_check`, or a newer VULCAN wrote it.

- A damaged file: close every session of the project, then move `vulz.db`, `vulz.db-wal` and `vulz.db-shm` aside together (a leftover log would be replayed into the new file); the next write makes a new database, and the events in the old one are lost to this VULCAN. The flow numbers are made again from `.agents/local/events/` by `vulcan project sync`.
- A file a newer VULCAN wrote is healthy: upgrade `@venizia/vulcan`, do not move it.

The other checks that read the database (`events-size`, `project clean`, the automatic clean) treat such a file as empty and leave the report to this one.

### atlas-source

This is a warning: the agents of the project read the `.d.ts` files by hand while an atlas source is not served.

The atlas server records what it does with each source in `.agents/local/cache/atlas/status.json`:

- `building`, `ready` or `failed`;
- since when;
- how long a build took;
- the last error.

Doctor warns when a declared source:

- is `failed`;
- failed its last refresh;
- has been `building` for over ten minutes in a server whose process is still alive.

Not warnings:

- a build left by a closed session;
- the record of a source the config no longer declares.

`vulcan atlas status` prints the same record, one line per source, and exits 1 for a source never served or hung.

### prepare

This is a note: no install script of the root `package.json` runs `vulcan project sync`.

`bun install` runs `prepare` (and `postinstall`), and `.claude/settings.json` is never committed. So a fresh clone has NO hooks at all until sync has run:

- with the script, `bun install` is enough;
- without it, someone must run `vulcan project sync`.

Until then no guard is active (the first line of the rules block in `AGENTS.md` says so).

The script `vulcan project init --preset` writes into a new project is `bun node_modules/.bin/vulcan project sync --quiet < /dev/null`.

(`vulcan project init` in an existing directory leaves your `package.json` alone, so this note prints the line to add.)

The script is guarded:

- it does nothing when the bin is not installed;
- it prints a note when sync fails;
- it always exits 0;
- it reads no terminal, so it never stops at the question about agents.

A machine that has not chosen takes `claude`; users of Codex, omp or pi run `vulcan project sync --agents <list>` once.

Known limit: the script is POSIX `sh`, so on Windows it is untested.

### claude-settings

This is a warning: git tracks `.claude/settings.json`.

`vulcan project sync` writes that file in every clone, from the shipped hooks and the `agent.claude.settings` of the config. A committed copy goes stale and shows as a diff.

Run `git rm --cached .claude/settings.json`.

`sync` adds `/.claude/settings.json` to a committed `.gitignore` that does not already ignore `.claude/`.

### board-autostart

A note: `board.serve.autoStart` is on in `.agents/local/profile.json`, but the session start cannot start the board. There are two causes, one note each:

- the event log is off: set `board.events.hooks.use` to `true`;
- the project has no `@venizia/vulcan-board` at the version of `@venizia/vulcan`: run the `bun add` command the note gives.

Or turn `autoStart` off.

### config-defaults

A note: the config states values that the shipped layers (the defaults, and the config of each rule pack) already give, so they can be deleted. `vulcan config diff` lists them by path.

### config-modules

This is a warning, also printed by `vulcan project sync`: the guards protect `.configs/vulcan.config.*` and every module under `.configs/` the config imports, and nothing else.

One warning names a module the config reaches outside `.configs/`, at any depth:

- through a relative import;
- through an alias of the root `tsconfig.json` `paths` or of the root `package.json` `imports`;
- through a link whose target is elsewhere.

An agent can edit such a module to change the policy.

A warning also names a specifier that names no file of the project and no package it installs or declares: the guard cannot tell what it is.

An installed package whose installed folder is the project's own code is a local module too:

- a workspace member;
- a `file:`, `link:` or `portal:` dependency.

A package declared with such a protocol but not installed is a local module too.

These are named too:

- the config file, when it is a link out of `.configs/`;
- a module reached through an alias, when the alias leads into `.configs/` as well (the guard protects the file, the import should say which one: import it by a relative path);
- a file that cannot be read or resolved.

Only imports that bring a value are read: `import type` and `export type` are left out.

The message ends with `move it under .configs/ so the guard protects it`, or `import it by a relative path`.

### config-order

A note: the top-level keys of `.configs/vulcan.config.mts` are not in the order `vulcan config format` gives them, and the note names the keys that would move. Run [`vulcan config format`](/references/commands/config#format) to put them in order. A config the command cannot order (a spread, a computed key) gets no note.

### config-remove

A warning: a `remove` entry names an item that is not in the merged array (it was never there, or the shipped layers no longer add it), so it removes nothing. Delete the entry, or fix the name; `vulcan config effective` shows what is in the arrays.

### workspace-packages

This is a warning with two forms.

The first form has three conditions:

- The root `package.json` declares workspaces.
- The config writes a `packages` list.
- A member of those workspaces is not in that list.

Every table keyed by `packages` (release tags, versions, the atlas) then misses that package. A list derived from the workspaces does not have this problem. A retired entry that holds the member's path counts as naming it.

```text
  warning [workspace-packages] .configs/vulcan.config.mts: 2 workspace member(s) of the root package.json are not in packages: @x/okf (packages/okf), @x/site (apps/web/site). Add them, or delete `packages` so it is derived from the workspaces
```

To fix it: add the missing entries, or delete the `packages` key.

A member whose `package.json` says `"private": true` is never published, so it is not asked for. Docs, examples and wiki workspaces stay out of the list.

The second form concerns a workspace member that cannot be a package. This is either a folder that is not a valid `dir`, such as `apps/WebApp` or `packages/my_lib`, or a `package.json` with no valid `name`. The member is named with its reason, also for a derived list. Nothing is normalised. To fix it, rename the folder or the package, or write `packages` with the `dir` you want.

### local

Six results share the name `local`.

- **tmp too deep (warning):** the project's tmp folder (`.agents/tmp` under the project path) is too deep for a browser.

  Why this matters:

  - Chrome and Chromium put a socket below the temp folder.
  - A socket path is 107 characters at most on Linux. On macOS it is 104, which this check does not count.
  - Past that limit, the browser exits with `Socket path too long`.

  The warning names the folder, the length and the longest project path that fits. Fix: set `common.local.tmp` to a short folder of the project and run `vulcan project sync`, or check the project out at a shorter path.

- **tmp still too deep (failure):** `common.local.tmp` names a folder whose browser socket path is still over 107 characters. That length is the checkout path plus the folder plus the longest socket name. Fix: use a shorter folder name or a shorter checkout path.

  The same check of `common.local.tmp` also fails in these cases:

  - That folder is a layout folder, holds one, or sits inside one.
  - Git tracks files in it.

- **stray entries (warning):** one or more entries directly under `.agents/local/` are not a folder of the layout, a file VULCAN writes or a browser's scratch folder. The warning counts them, gives their size and names the first ten. Nothing removes them.

  Fix:

  - Put scratch in `tmp/`.
  - Put what you keep in `reports/`.
  - Put what one agent keeps for itself in `agents/<name>/`.
  - Put a script the team relies on in the tracked tree.

- **owner reply off in the shell (note):** `VULCAN_OWNER_REPLY=off` is set in the shell that runs `doctor`. Sessions started from that shell therefore get no owner shape card and no profile card. Fix: unset it in a shell the owner works in. A started session gets it on its own command line only.

- **owner reply off in the settings (warning):** `.claude/settings.json` or `.claude/settings.local.json` sets `VULCAN_OWNER_REPLY=off` in `env`. Every session of the project therefore gets no owner shape card and no profile card. Fix: remove it from `env`.

- **layout and leftovers (warning):**

  The layout. `.agents/local/` must exist with its subdirectories, be gitignored, and hold no launch file of an earlier release (`claude.launch.settings.json`: `sync` removes it).

  Leftovers. Nothing under it may have outlived its use:

  - `tmp/` older than a day.
  - A folder under `clones/` older than two weeks that is not a repository (a git clone is kept).
  - A worktree on a merged or gone branch.
  - A release candidate whose version is tagged.
  - A browser's `com.google.Chrome.*` folder an hour old.

  Nothing may sit directly under `.agents/local/` that is neither a folder of [the layout](/guides/core-concepts/the-agents-folder), a file VULCAN writes, nor a browser's folder. One warning lists these with their sizes; nothing removes them.

  The leftovers are one warning too: how many, in which state and scope, and the one `vulcan project clean` command that clears them (without `--yes` it lists each one).

  Fix: run `bun node_modules/.bin/vulcan project sync`. For leftovers, run the `vulcan project clean` command it names.

### private-values

It is a warning, not a violation: it prints as `warning [private-values]`, and the exit code stays `0`.

It reads every file git tracks (text files up to 1 MB). For each file, it warns about the private values in that file, once per file for a key, a token or a URL credential. For the files that hold only IPv4 addresses or machine paths, it warns in one line, and the line names them all.

It looks for:

- a private-key header
- a known token: `ghp_`, `github_pat_`, `npm_`, `sk-`, `AKIA`, `AIza`, `glpat-`, Stripe keys, Hugging Face, DigitalOcean, Shopify and SendGrid tokens, JWTs, `Basic` and `Bearer` credentials, Slack tokens and the path of a Slack webhook, the values of a `Cookie` or `Set-Cookie` header, the value of an `Authorization` header of any other scheme, the signature `sig=` of a shared access URL, a 40-character AWS secret key set to a name that holds `aws` or `secret`
- a password on a command line:
  - the value of `--password`, `--http-password`, `--ftp-password`, `--token`, `--secret` or `--api-key` given with a space
  - a credential-shaped value of `--key` that is not a path or a file name
  - the password of curl's user flag
  - `-p` joined to its value for the MySQL and MariaDB clients
  - `-p` of sshpass and of a docker, podman or az login
  - `-a` of redis-cli
  - `-P` of sqlcmd
  - the secret that `aws configure set` writes

  A value that is a variable such as `$NAME` or a placeholder such as `<value>` is not counted.

- `user:password@` in a URL (the user may be empty, the password may hold `/`, `@` or `:`) and the key of a DSN before its `@`
- an IPv4 address (not loopback, `0.0.0.0`, broadcast or the documentation ranges)
- a machine path (`/home/<user>/`, `/Users/<user>/`, `C:\Users\<user>\`)

The warning gives the kinds and how many. It never prints the value, because a warning that prints a secret leaks it again.

```text
  warning [private-values] env/dev.env: holds private values: 1 private-key, 2 ipv4 (not shown); remove them, or record the decision in check.doctor.privateValues.acknowledged
  warning [private-values] 3 files: 3 files hold only addresses or machine paths: src/policy-a.ts (1 ipv4), src/policy-b.ts (2 ipv4), docs/setup.md (1 machine-path) (not shown); remove them, or record the decision in check.doctor.privateValues.acknowledged
```

It does not read:

- lockfiles, `.drawio` diagrams, `.snap` snapshots
- files under `__tests__/`, `fixtures/` and `golden/` or named `*.test.*`: they hold hashes and fake values on purpose

It does not look for:

- host names (it would flag `github.com`, package names and file names)
- a name set to a value (`token = ...`): on a large tree that pattern matched in the order of a hundred thousand lines

The one exception is a 40-character AWS secret key set to a name that holds `aws` or `secret`: that shape is specific enough to count.

An IPv4 address counts only when it stands on its own: four numbers from 0 to 255 with no letter, digit, `_`, `.`, `-` or `,` touching either end. A port after an address does not stop it counting: `203.0.113.7:8080` has that shape, and is not reported only because its range is one for documentation.

The numbers of SVG path data (`M1.2.3.4`), versions (`1.2.3.4.5`) and placeholders (`192.168.1.x`) do not count.

Loopback, `0.*`, `255.*` and the documentation ranges are never reported.

A folder that is not a git repository is skipped.

A project that knowingly commits development credentials records the decision, and `doctor` keeps the count in one line instead of one warning per file:

```ts
export default {
  check: {
    doctor: {
      privateValues: {
        acknowledged: [
          {
            path: 'infra/dev/**',
            types: ['private-key'],
            reason: 'dev-only keys, replaced by the secret store',
          },
        ],
      },
    },
  },
} satisfies VulcanConfigType;
```

- `path` is a glob relative to the repo root.
- `types` limits the entry to some types (`private-key`, `token`, `url-credentials`, `ipv4`, `machine-path`).
- `reason` is required.

A kind that the entry does not name still warns.

The count is a note, not a warning, so a project that acknowledged everything still prints a plain OK: `2 files acknowledged in check.doctor.privateValues.acknowledged`.

An entry that covers no value at all (a folder that is gone, a kind no file holds) is a warning, because a stale or broad entry would quietly cover files added later.

There is no comment that silences a line.

Only regular files are read: a submodule, a link to a folder and a link to a file are skipped and never followed.

### file-layout

A warning, not a violation: it prints as `warning [file-layout]`, the exit code stays `0`. It runs [`vulcan check layout`](/references/commands/layout) and prints one line per rule: the path and what to do when one path breaks it, else the count and the first three paths.

```text
  warning [file-layout] src/user.helpers.ts: plural-suffix: the role "helpers" is plural: name the file user.helper.ts
  warning [file-layout] 12 paths: long-file: src/a.ts, src/b.ts, src/c.ts and 9 more; run `bun node_modules/.bin/vulcan check layout` for each one and what to do
```

The findings `.configs/vulcan/layout/baseline.json` holds are one note (`info [file-layout] .configs/vulcan/layout/baseline.json: 7 layout finding(s) accepted in the baseline`), and so are its entries that match nothing any more. Outside a git work tree the check says nothing; a listing git does not give, or a baseline that is not valid, is one warning that says why.

### format

It is a warning, not a violation: it is printed as `warning [format]`, the exit code stays `0`, and the last line says `vulcan project doctor: OK with N warning(s)`.

- `bun fmt` reads the `[fmt]` table of `.configs/formatters/fmt.toml` (the `fmt` script passes it with `--config`), or of the root `bunfig.toml` in a project on the older layout.
- Without it, `bun fmt` formats with Bun's defaults (width 80, double quotes) and rewrites a tree the shared style formatted.
- The warning fires when the file that holds the format settings is missing or has no `[fmt]` table.
- It also fires for every `package.json` (the root's and each live package's) that defines a `fmt` script without `--no-script`.
- With such a script, `bun fmt` runs the script instead of formatting.
- The standard scripts are `lint`, `lint:fix` and `fmt`; the standard `fmt` is `bun --config=.configs/formatters/fmt.toml fmt --no-script`.

```text
  warning [format] .configs/formatters/fmt.toml: no [fmt] section - add a [fmt] table to .configs/formatters/fmt.toml (printWidth = 100, singleQuote = true, arrowParens = "always", flavor = "oxfmt"): without it bun fmt formats with Bun's defaults, not the shared style
  warning [format] package.json: defines a "fmt" script without --no-script: bun fmt runs it instead of formatting - make it "bun --config=.configs/formatters/fmt.toml fmt --no-script", or rename it (the standard names are lint, lint:fix and fmt)
```

The `[fmt]` section should carry `flavor = "oxfmt"`. Without it, `bun fmt` uses its default style once oxfmt is not a dependency (a union type's first member moves to its own line, for one), and the output changes.

```text
  warning [format] .configs/formatters/fmt.toml: [fmt] has no flavor = "oxfmt" - without it bun fmt uses its default style when oxfmt is not a dependency, and the output changes
  warning [format] packages/app/.configs/formatters/oxfmt.config.mts: not used any more: bun fmt formats with the [fmt] table of .configs/formatters/fmt.toml - delete it
  warning [format] .oxfmtrc.json: bun fmt loads it and it overrides the [fmt] table of .configs/formatters/fmt.toml - delete it, or move its settings to [fmt]
```

- The `oxfmt.config.*` that `init` wrote in `.configs/formatters/` is read by nothing now, so it warns to be deleted.
- `.oxfmtrc.json`, `.oxfmtrc.jsonc` and `oxfmt.config.ts` in the root or a package folder are different: `bun fmt` finds them by itself and they override `[fmt]`.
- The check looks in the root, `packages/*` and every configured package path.
- It also warns when a package or app folder has a `bunfig.toml` with a `[fmt]` table of its own: the root is the one decider, and a copy can drift from it.
- A folder with a `.configs/formatters/fmt.toml` or a `.configs/linters/lint.toml` needs a `fmt` or `lint` script that names the file in `--config` and has `--no-script`; without it a bare `bun fmt` or `bun lint` uses Bun's defaults and says nothing.
- A root `bunfig.toml` that still has `[fmt]` beside `fmt.toml`, and `.configs/lints/` files beside `lint.toml`, are copies: each is one warning that says to delete it.
- `init` writes only the root file; a copy comes from a preset's files.

Add the section by hand, or let `vulcan project init` write the file in a new project.

Always pass the code glob: a bare `bun fmt` also formats Markdown, JSON and YAML.

## Run it in CI

To verify contract conformance in automated pipelines, run `vulcan project doctor`.
Output goes to stderr.
In CI pipelines, use `2>&1` to capture diagnostic output:

```bash
bun node_modules/.bin/vulcan project doctor 2>&1
```

Alternatively, run the make target defined in `vulcan.mk`:

```bash
make vulcan-doctor
```

On a fresh clone, gitignored adapter files do not exist yet.
Until `vulcan project sync` runs, `vulcan project doctor` reports one `not synced yet` line for missing adapters.
To prevent failure on clean checkouts, run `vulcan project sync` before `vulcan project doctor` in CI jobs:

```bash
bun node_modules/.bin/vulcan project sync
bun node_modules/.bin/vulcan project doctor 2>&1
```

## See also

- [vulcan project sync](/references/commands/sync)
- [vulcan project clean](/references/commands/clean): takes what the `local` warnings name
- [The .agents folder](/guides/core-concepts/the-agents-folder)
- [vulcan event](/references/commands/event/): the database behind the `events-store` check
- [Configuration](/references/configuration/)
- [Rules](/references/rules)
