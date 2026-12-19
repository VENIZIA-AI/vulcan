---
title: Configuration
description: Inspect schema keys, default values, validation rules, and effects for .configs/vulcan.config.*.
---

# Configuration

VULCAN stores project settings in `.configs/vulcan.config.mts`, the file `vulcan project init` writes. The loader reads no other file name: a `.ts`, `.mjs` or `.js` config is not found.

The table below lists all loader errors:

| Failure                | Error message                                                |
| ---------------------- | ------------------------------------------------------------ |
| No file found          | `no .configs/vulcan.config.mts found in <root>`              |
| Import throws          | `<file>: failed to load - <error>`                           |
| Missing default export | `<file>: no default export - write 'export default { ... }'` |
| Invalid schema         | `<file>: invalid config`                                     |

The configuration file must provide a default export. Type the configuration using `satisfies VulcanConfigType` or the `defineConfig` helper:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    list: ['claude'],
    rules: { 'V-W02-001': 'on-user-word' },
  },
} satisfies VulcanConfigType;
```

```ts
import { defineConfig } from '@venizia/vulcan';

export default defineConfig({
  agent: {
    list: ['claude'],
    rules: { 'V-W02-001': 'on-user-word' },
  },
});
```

### One file, or split into modules

Both shapes load the same way: the config is a module, and what it imports is read with it.

**One file.** Put every group in `.configs/vulcan.config.mts`, as above. Any project can have this shape.

**Split.** This is what `vulcan project init` writes:

- One module per group in `.configs/vulcan/`.
- Each module `satisfies` its group type.
- `.configs/vulcan/index.mts` re-exports the modules.
- A config composes them:

```text
.configs/
  vulcan.config.mts       export default { project, agent, guard, board, knowledge, check, common } satisfies VulcanConfigType;
  vulcan/
    index.mts             export { project } from './project.mts'; ...
    project.mts           export const project = { key: 'ACME' } satisfies VulcanConfig.ProjectType;
    agent.mts             export const agent = { list: ['claude'], rules: { ... } } satisfies VulcanConfig.AgentType;
    guard.mts             export const guard = {} satisfies NonNullable<VulcanConfig.GuardType>;
    board.mts             export const board = {} satisfies VulcanConfig.BoardType;
    knowledge.mts         export const knowledge = {} satisfies VulcanConfig.KnowledgeType;
    check.mts             export const check = {} satisfies VulcanConfig.CheckType;
    common.mts            export const common = {} satisfies VulcanConfig.CommonType;
```

```ts
import type { VulcanConfigType } from '@venizia/vulcan';
import { agent, board, check, common, guard, knowledge, project } from './vulcan/index.mts';

export default {
  project,
  agent,
  guard,
  board,
  knowledge,
  check,
  common,
} satisfies VulcanConfigType;
```

`vulcan config codemod config-groups --split --write` writes the split form from an existing config, under the limits on the [config page](/references/commands/config#codemod). Review the diff before you commit.

A monorepo made by `vulcan project init --preset` is split too:

- `project.mts` holds the `vulcan:apps` block (as `export const apps`).
- `project` and `knowledge.mts` read it.

`vulcan package add` and `vulcan package diff` find the block in `.configs/vulcan.config.mts` or in `.configs/vulcan/project.mts`. They look only inside `.configs/` (a link out of it is not read). They refuse with the lines to add by hand when the block is in neither file.

Further notes on the config modules:

- A module is typed by its group (`VulcanConfig.ProjectType`, `.AgentType`, `.GuardType`, `.BoardType`, `.KnowledgeType`, `.CheckType`, `.CommonType`).
- A module of the 0.5.0-7 and -8 scaffolds typed `VulcanConfig['claude']` (or `['doctor']`, `['okf']`, `['packages']`) is typed `VulcanConfig.AgentType['claude']`, `VulcanConfig.CheckType['doctor']`, `VulcanConfig.KnowledgeType['okf']`, `VulcanConfig.ProjectType['packages']` now.
- The old form no longer type-checks, because `VulcanConfig` holds only the group types (the type of the whole file is `VulcanConfigType`).
- A config written with the earlier type names (`satisfies VulcanConfig`, `VulcanConfig.Project`, `TFlatConfig`, `TResolvedConfig`) is renamed by [`vulcan config codemod config-types`](/references/commands/config#config-types).
- A `packages` that is `undefined` counts as not written. The packages are derived from the workspaces, as when the key is left out.
- `vulcan config format` orders the keys of the file. The values are names, so the modules are not touched.
- The guards protect every module under `.configs/vulcan/`, and every other file under `.configs/` the config imports. They protect these files as they protect the config ([hooks](/references/hooks/guard-outside#the-files-the-guards-protect)).
- A module outside `.configs/` is not protected. `vulcan project sync` and `vulcan project doctor` warn about it: keep the modules there.

The schema is strict. An unknown key causes an error during `vulcan project doctor`:

```text
$ bun node_modules/.bin/vulcan project doctor
  [config] .configs/vulcan.config.mts: .configs/vulcan.config.mts: invalid config
  bogus: Unrecognized key: "bogus"
vulcan project doctor: 1 violation(s)
```

The command exits with code 1.

**Upgrading.**

- The schema is strict, so a key that a newer release added is an unknown key to an older `vulcan`.
- Upgrade first:
  1. Run `bun node_modules/.bin/vulcan project upgrade`.
  2. Commit the lockfile.
  3. Make sure every machine and CI job has installed that version.
  4. Only then add the new key to the config.
- While the installed `vulcan` cannot read the config:
  - `vulcan project sync` fails.
  - The guards keep working: `guard-outside` and `guard-writes` read what the project set (`guard.outside`, `guard.toolOwnedPaths`, `guard.writes.commands`) from the manifest of the last `sync`, so a `deny` stays a `deny`.
  - The session digest names the unreadable key, and so does `vulcan project doctor`.

Run `vulcan project doctor` after you pull a change to the config.

The config has seven groups, each with its own type (`VulcanConfig.ProjectType`, `.AgentType`, `.GuardType`, `.BoardType`, `.KnowledgeType`, `.CheckType`, `.CommonType`).

- A key a group does not have is refused with its path (`project.nme: not a key of project`).
- The flat shape of the releases before the groups (`name`, `agents`, `rules`, `okf`, `events` at the top level) is refused with the new path of each key.
- `vulcan config codemod config-groups . --write` rewrites a file (`--split` writes one module per group).

The table lists every key by its path in a group:

| Group       | Keys                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| `project`   | `name`, `key`, `layout`, `packages`, `presets`                                                             |
| `agent`     | `list`, `hooksFolder`, `packs`, `rules`, `digest`, `owner`, `claude`                                       |
| `guard`     | the one key `guard` holds: `toolOwnedPaths`, `outside`, `asks`, `writes`, `git`, `runners`                 |
| `board`     | `events`, `page`, `provider`                                                                               |
| `knowledge` | `bundle`, `wiki`, `changelogs`, `migrationFrom`, `codemodCommand`, `datedUntil`, `siteUrl`, `okf`, `atlas` |
| `check`     | `doctor`, `commit`, `layout`                                                                               |
| `common`    | `theme`, `local`, `remove`                                                                                 |

| Key                 | Type                     | Default                                                 | What it controls                                                                                                        |
| ------------------- | ------------------------ | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `project.name`      | `string`                 | root package name                                       | Project identifier in the manifest and atlas results                                                                    |
| `project.key`       | `string`                 | none                                                    | The key a flow is named by, such as `VULZ-ACME-15` (see below the table)                                                |
| `agent.list`        | `string[]`               | unset                                                   | Coding agents the project suggests; each developer's choice is stored locally                                           |
| `agent.hooksFolder` | `'.agents/guard'`        | unset                                                   | Run the hooks from a released VULCAN installed in this folder ([agent.hooksFolder](#agent-hooksfolder))                 |
| `agent.rules`       | `Record<string, string>` | `{}`                                                    | Base rule slot choices                                                                                                  |
| `agent.packs`       | `string[]`               | `[]`                                                    | The rule packs this project follows (`venizia`)                                                                         |
| `project.layout`    | `object`                 | `undefined`                                             | The folders `init` and `add` put apps in, and the folders left alone                                                    |
| `project.presets`   | `object[]`               | `undefined`                                             | The presets this project's apps came from, as `--preset` takes them back; `init` and `add` record them                  |
| `project.packages`  | `Array<object>`          | `[]`                                                    | Monorepo packages in release order                                                                                      |
| `knowledge`         | `object`                 | `{ bundle: '.agents/knowledge' }`                       | Locations for knowledge documents and concepts                                                                          |
| `knowledge.okf`     | `object`                 | `{ renderers: [], ... }`                                | Renderers, regions, and coverage checks for okf                                                                         |
| `knowledge.atlas`   | `object`                 | `{ tagPattern: '...', sources: [] }`                    | Release tags and external knowledge sources                                                                             |
| `agent.claude`      | `object`                 | `{ settings: {} }`                                      | Shared team settings merged into agent configuration                                                                    |
| `agent.digest`      | `object`                 | `{ oftenDropped: [...] }`                               | The rules the rules block of `AGENTS.md` names                                                                          |
| `guard`             | `object`                 | See below                                               | Tool-owned stores, and the commands and push targets the guards ask about ([guard](#guard))                             |
| `check.doctor`      | `object`                 | `{ privateValues: { acknowledged: [] } }`               | Files that may keep private values, each with a reason ([doctor](/references/commands/doctor#private-values))           |
| `check.layout`      | `object`                 | `{ maxLines: 600, minSubfolders: 3, ... }`              | The settings of the layout check ([check.layout](#check-layout))                                                        |
| `agent.owner`       | `object`                 | English, `advise`                                       | The report contract for answers to the project's owners                                                                 |
| `common.theme`      | `object`                 | `undefined`                                             | The colour the project's `vulcan page new` pages use                                                                    |
| `board.page`        | `object`                 | `{ agents: {} }`                                        | What `vulcan board show` puts on its page: owner, title, host name, logo and the faces of agents ([board](#board-page)) |
| `board.provider`    | `object`                 | `{ type: 'github' }`                                    | The code host `vulcan board show` reads pull requests from: GitHub or GitLab ([provider](#board-provider))              |
| `check.commit`      | `object`                 | every check off                                         | The checks of `vulcan check commit` and the `commit-msg` hook ([commit](#check-commit))                                 |
| `board.events`      | `object`                 | `{ hooks: { use: false }, postCommit: { use: false } }` | The agent event log: on or off, its folder and its limits ([events](#board-events))                                     |
| `common.local`      | `object`                 | `{ autoClean: true }`                                   | The automatic clean of `.agents/local/` and the project's own tmp folder, `common.local.tmp` ([local](#common-local))   |

Details of two keys:

- `project.layout`: the folders `vulcan project init` and `vulcan package add` put apps in (a path or a list of paths per side), and the folders left alone.
- `guard` default: `{ toolOwnedPaths: [], outside: 'ask', asks: 'ask', writes: { commands: [] }, git: { askPush: [] }, runners: { allow: [] } }`. With the `venizia` pack, `outside` is `'deny'`.

The `project.key` is the key a flow is named by: `VULZ-<key>-<number>`, such as `VULZ-ACME-15`.

- It is uppercase letters and digits, 2 to 8.
- It is set once.
- `vulcan project init` writes it (`--key`, a terminal's answer, or one made from the project name).
- The event log and the board read it from the manifest.
- `vulcan project doctor` warns when the log is on and it is missing.

## How layers combine

A command reads one config, built from these layers. A later layer wins:

| #   | Layer                                                   | Where                                                   |
| --- | ------------------------------------------------------- | ------------------------------------------------------- |
| 1   | The shipped defaults                                    | `base/defaults.config.json` in the package              |
| 2   | The config of each pack in `agent.packs`, in that order | `base/packs/<name>.config.json`                         |
| 3   | The project file                                        | `.configs/vulcan.config.mts` and the modules it imports |

The layers are merged as plain data and then checked by one schema. A key no layer sets takes the default of the schema, given on this page for each key. `project.packages` is read from the workspaces when no layer writes it.

An object merges key by key, and a later scalar or array replaces the earlier one. Seven arrays add up instead: `agent.claude.settings.permissions.allow`, `agent.claude.settings.permissions.ask`, `agent.claude.settings.permissions.deny`, `agent.digest.oftenDropped`, `project.presets`, `knowledge.atlas.sources` and `check.doctor.privateValues.acknowledged`. To take an item out of one of them, use [`common.remove`](#common-remove). The full rules are in [the merge](/references/commands/config#the-merge).

Two things act outside this merge. [The personal profile](#the-personal-profile) changes how a reply is written for one developer, and [environment variables](#environment-variables) change what a hook or a command does in one shell.

`vulcan config effective` prints the result in the seven groups, with the layer each value came from. `vulcan config diff` lists the lines of the project file that equal a value of a shipped layer; it does not report a line that equals a default of the schema.

## project.name

The `name` property assigns the project identifier written to `.agents/atlas.manifest.json`. It appears as the `source` of every atlas result and names the server `<name>-atlas`.

If you omit `name`, VULCAN uses the root `package.json` name without scope and without `-workspace`. When `package.json` has no name, VULCAN uses the root directory name. The derived name is lower-cased.

The value must match the regular expression `/^[a-z0-9][a-z0-9-]*$/`. It allows lowercase letters, digits, and hyphens, and must start with a lowercase letter or digit.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    name: 'shop-service',
  },
} satisfies VulcanConfigType;
```

## project.layout

The `layout` object records the folders that hold your apps. `vulcan project init` and `vulcan package add` write it from the names you gave; you can also write it by hand.

| Option     | Type                   | Default | Meaning                                                                                 |
| ---------- | ---------------------- | ------- | --------------------------------------------------------------------------------------- |
| `backend`  | `string` or `string[]` | none    | Folder, or folders, for backend apps                                                    |
| `frontend` | `string` or `string[]` | none    | Folder, or folders, for frontend apps                                                   |
| `shared`   | `string` or `string[]` | none    | Folder, or folders, for code shared between apps                                        |
| `other`    | `string` or `string[]` | none    | Folders the layout deliberately does not manage: documentation, third-party code, tests |

Each value is a folder path, or a list of them; a plain string stays valid. The object is strict, so any other key is an error. A folder path is checked by one rule, in the schema and in `add` alike:

- 1 to 4 segments joined by `/`, each matching `/^[a-z0-9][a-z0-9-]*$/` (`frontends/apps` is two);
- no `..`, no `.` segment, no leading or trailing `/`, no backslash, no empty segment, no `node_modules` segment;
- unique across the four keys, and no folder inside another (`frontends` and `frontends/apps` cannot both be listed), so a package path belongs to exactly one folder.

A side whose apps are grouped lists each group's folder:

```ts
export default {
  project: {
    layout: {
      backend: 'backends',
      frontend: ['frontends/apps', 'frontends/guests', 'frontends/public'],
      shared: 'frontends/kits',
      other: ['frontends/tools', 'third-parties', 'docs', 'qc'],
    },
  },
} satisfies VulcanConfigType;
```

`other` lists folders that hold packages the layout does not manage. A package there is allowed by [`doctor`](/references/commands/doctor#apps) and is never the target of `vulcan package add`. A package under no listed folder is still reported.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    layout: { backend: 'services', frontend: 'web', shared: 'libs' },
  },
} satisfies VulcanConfigType;
```

`vulcan project doctor` runs the [`apps`](/references/commands/doctor#apps) check against this object: every `backend`, `frontend` and `shared` folder must be a workspace, and every package must live inside a listed folder (an `other` folder included).

## project.presets

`vulcan project init --preset` and `vulcan package add --preset` record the preset each app came from. An agent asked for a new app can then find the exact command.

Each entry is `{ spec, side, summary }`:

- `spec` is what you gave `--preset` (`ignis`, `@acme/kit@1.2.0`, or a `file:` path made relative to the project).
- `side` is `backend` or `frontend`.
- `summary` is the preset's one sentence.

A preset is recorded once however many apps it made.

| Key       | Type                    | Required | Meaning                                                                                    |
| --------- | ----------------------- | -------- | ------------------------------------------------------------------------------------------ |
| `spec`    | `string`                | yes      | What you gave `--preset`                                                                   |
| `side`    | `backend` or `frontend` | yes      | The side of the preset's app kind                                                          |
| `summary` | `string`                | yes      | The app kind's one sentence                                                                |
| `lib`     | `string`                | no       | The summary of the preset's lib kind, present when the preset can make a library           |
| `shared`  | `string`                | no       | The summary of the preset's shared kind, present when the preset can make a shared package |

The shared kind has no side of its own: `side` stays the app kind's.

A record without `lib` or `shared` is valid.

The entries live in the `vulcan:apps` block that `init` and `add` rewrite. The config reads them with `presets: apps.presets`.

`add` refuses a block that does not hold the `presets` list, because it is not the JSON `vulcan` wrote.

`vulcan project sync` renders `layout` and `presets` into `.agents/local/vulcan.manifest.json`, which is what atlas reads.

A project whose apps were not made from a preset records none.

```ts
export default {
  project: {
    layout: { backend: 'services' },
    presets: [{ spec: 'ignis', side: 'backend', summary: 'An IGNIS API on Bun.' }],
  },
} satisfies VulcanConfigType;
```

## project.packages

The `packages` array defines monorepo packages in release order.

**Leave the key out and VULCAN derives it.** It reads the root `package.json` `workspaces` (an array, or the object form with `packages`) and the `package.json` of each member.

- Each derived entry is `{ dir, name, path }`.
- `name` is the member's `name`.
- `path` is its folder.
- `dir` is that folder with `/` as `-`.
- Entries appear in the order of the paths.

The patterns are applied in order. A `!pattern` takes out what the patterns before it gave.

- In a git repository, only members whose `package.json` git tracks count. An untracked experiment does not change what `vulcan project sync` writes (`git add` a new member first).
- Outside a git repository, the folders are read, never entering `node_modules` or a dot folder.

Two things stop the command with an error naming them:

- A pattern that leaves the project root.
- Two members that give the same `dir` or `name` (`a/b-c` and `a-b/c` both give `a-b-c`).

A member with no valid `name`, or whose folder cannot be a `dir` (an upper-case letter, an underscore), is not normalised. `vulcan project doctor` names it and the reason. `vulcan config effective` shows the result and says it came from `workspaces`.

**If you tag per package, write the list before the first release.** A derived `dir` follows the folder path. With the default `tagPattern` (`<dir>-v<version>`) it becomes the tag.

Write the key, even as `[]`, and it is the list exactly. Use it when the release order matters, or a member needs `aliases`, `retired`, `type` or a `dir` of its own. `vulcan project doctor` warns about a workspace member a written list does not name. Manifest rendering, release checks, and atlas symbol searches read this list.

`vulcan project sync` writes the package list into `.agents/local/vulcan.manifest.json`. In a repository that publishes, it also writes into `.agents/atlas.manifest.json`.

`vulcan project doctor` includes checks that concern this list:

- If `package.json` declares workspaces while `packages` is empty and none could be derived, doctor reports a `[scaffold]` violation.
- Doctor also runs the `[tags]` check to verify tags against package directories and aliases.

| Option       | Type              | Default          | Meaning                                                                                                |
| ------------ | ----------------- | ---------------- | ------------------------------------------------------------------------------------------------------ |
| `name`       | `string`          | none             | The npm package name, with an optional `@scope/`, at most 214 characters                               |
| `path`       | `string`          | `packages/<dir>` | Package location relative to the repository root                                                       |
| `aliases`    | `string[]`        | `[]`             | Extra names accepted as the `<dir>` of a release tag                                                   |
| `retired`    | `boolean`         | `false`          | Marks a package as retired to keep historical releases readable                                        |
| `type`       | `app` or `lib`    | unset            | `lib` for a package `vulcan package add --lib` or `--shared` made; unset for an app or a plain package |
| `presetType` | `lib` or `shared` | unset            | Which preset kind made a package whose `type` is `lib`                                                 |

- `name` is lower case (a to z, digits, `. _ ~ -`); a name with a capital letter is refused.
- `type: lib` means `doctor` does not ask the package to live in a backend or frontend folder.
- `vulcan package add --shared` writes `presetType: shared`; `--lib` writes nothing, and an unset value means `lib`. `vulcan package diff` reads it.

`vulcan package add` writes `type` and `presetType`; you do not set them by hand.

The schema is strict. A VULCAN that does not know `presetType` and the `shared` summary cannot read a config that holds them. Upgrade the project's VULCAN before you record a shared package.

`vulcan project sync` copies `presetType` into the manifest, so atlas reads it too.

The schema requires strict uniqueness across all packages:

- Each `dir` must be unique across all packages.
- Each `name` must be unique across all packages.
- Each active package with `retired: false` must have a unique resolved `path`.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    packages: [
      { dir: 'core', name: '@venizia/core' },
      { dir: 'server', name: '@venizia/server', path: 'services/server', aliases: ['api'] },
      { dir: 'legacy-worker', name: '@venizia/worker', retired: true },
    ],
  },
} satisfies VulcanConfigType;
```

## agent.list

An optional list of agents the project suggests. Each developer's own choice lives in `.agents/local/profile.json` (see [`vulcan project sync`](/references/commands/sync#choosing-your-agents)); this list is used only when a machine has not chosen yet. `vulcan project init` does not write it. Accepted ids: `claude`, `omp`, `codex`, `cursor`, `copilot-cli`, `copilot-vscode`, `antigravity`, `pi`.

When `claude` is chosen, `vulcan project sync` writes `CLAUDE.md`, `.claude/settings.json`, and links skills in `.claude/skills/`. The `vulcan project doctor` command checks these generated files with the `[adapters]` label.

| Option       | Type       | Default | Meaning                                                       |
| ------------ | ---------- | ------- | ------------------------------------------------------------- |
| `agent.list` | `string[]` | unset   | The agents the project suggests when a machine has not chosen |

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    list: ['claude'],
  },
} satisfies VulcanConfigType;
```

## agent.hooksFolder

By default the hooks run from `node_modules/@venizia/vulcan`. In a repository where that is a link to the source being edited (VULCAN itself), a broken file in the hook chain denies every tool call. Setting `agent.hooksFolder` to `.agents/guard` makes `vulcan project sync` write the hook commands of Claude Code, Codex and Antigravity, and the guard extension it copies for omp and pi, with `.agents/guard/node_modules/@venizia/vulcan/base/hooks/...` instead. The folder is a project of its own, with its own lock, that depends on one exact release:

```json
{ "devDependencies": { "@venizia/vulcan": "0.5.0-18" } }
```

A folder and not a dependency of the root project: an alias of the version the workspace has is linked to the workspace, and any other release would take over `node_modules/.bin/vulcan`. A project that sets the key must add `bun install --cwd .agents/guard --frozen-lockfile` to its own `prepare` script (this repository does); the shipped `prepare` line does not install it.

The release pinned there must have `base/hooks/guard.ts`. The Claude Code wiring depends on the pin alone. With a pin that has it, `sync` writes the one guard entry. With a pin that has not (an earlier release), or none installed, `sync` writes the three guard entries of release 0.5.0-18, pointing into the pin: they work with that release, and fail closed until `bun install` has run, which is a repair line. `sync` warns, and `vulcan project doctor` reports `guards-pin`. Move the pin, then run `sync`, and one entry replaces the three. The old wiring is deleted in the round after the pin moves past this release.

Set the key only when the release installed there knows the key, or its hooks report a config problem each session. When the copy is not installed after a sync with a pin that has `guard.ts`, the guard prints `.agents/guard/node_modules/@venizia/vulcan is missing - run bun install --cwd .agents/guard` and denies every call except the repair lines (`bun install`, `bun install --cwd .agents/guard`, `bun node_modules/.bin/vulcan project sync`). A project that does not set the key is unchanged, except that the omp and pi extension file is rewritten once with the same behaviour.

## agent.packs

`packs` lists the shipped rule packs the project follows, by name.

The only pack today is `venizia`. Its rules are the rules of the Venizia stack: one script set per app, bun for scripts, verb-first names, const classes, and the instance declared before it is awaited.

These rules are not in the base rules. A project that does not list the pack is not held to them.

`vulcan project sync` names each pack, its file and its rule IDs in the rules block of `AGENTS.md`. A name VULCAN does not ship is refused when the config is read. See [Rule packs](/references/rules#rule-packs).

```ts
export default {
  agent: {
    packs: ['venizia'],
  },
} satisfies VulcanConfigType;
```

`packs` also brings the config of the pack: `base/packs/<name>.config.json` is merged under the project file. See [vulcan config](/references/commands/config#the-merge) for the merge rules and `remove`.

## agent.rules

The `rules` map assigns choices to base rule slots. `vulcan project sync` updates generated assistant settings and session digests from these choices.

The SessionStart hook reads your choices and displays them during session startup. The base defines the `V-W02-001` slot with two choices:

- `on-user-word`: Git operations occur only when you request them in conversation.
- `read-only`: Git operations are read-only for the agent. `vulcan project sync` writes a `permissions.deny` list to `.claude/settings.json`. It denies all 30 git write verbs and takes no exception; a project that needs one chooses `on-user-word` and writes its own deny list ([the slot reference](/references/rules#read-only-takes-no-exceptions)).

| Option        | Type                     | Default | Meaning                                       |
| ------------- | ------------------------ | ------- | --------------------------------------------- |
| `agent.rules` | `Record<string, string>` | `{}`    | Map of base rule slot IDs to selected choices |

Every slot key must match the rule ID regular expression `/^(?:V-[A-Z]\d{2}-\d{3}|(?:[A-Z]+-)?[A-Z]-\d{2})$/`.

The `vulcan project doctor` command validates rule slots under the `[rule-slots]` label. The check reports when a key is not a recognized slot:

```text
bogus is not a slot - only V-W02-001 take a choice
```

It reports when a choice is not an available option:

```text
V-W02-001: 'invalid' is not an option (on-user-word | read-only)
```

It also reports when a slot has no choice configured:

```text
$ bun node_modules/.bin/vulcan project doctor
  [rule-slots] .configs/vulcan.config.mts: V-W02-001 needs a choice: rules: { 'V-W02-001': on-user-word | read-only }
vulcan project doctor: 1 violation(s)
```

The command exits with code 1.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    rules: {
      'V-W02-001': 'on-user-word',
    },
  },
} satisfies VulcanConfigType;
```

## agent.digest

The `digest` object configures which rule IDs `vulcan project sync` names, one line each, in the rules block of `AGENTS.md`, after the write boundaries. The block holds at most 6 KB, so the last IDs of a long list are the ones left out. If you omit `digest`, the default list below is used. Run `vulcan project sync` after you change it.

| Option         | Type       | Default                                 | Meaning                                                              |
| -------------- | ---------- | --------------------------------------- | -------------------------------------------------------------------- |
| `oftenDropped` | `string[]` | `[]`, added to the shipped list (below) | Rule IDs the rules block names, most important first (details below) |

About `oftenDropped`:

- The shipped list it is added to is `['V-C06-002', 'V-P00-003', 'V-P00-002', 'V-B00-001', 'V-P01-002', 'V-P01-003', 'V-B03-002', 'V-C05-001', 'V-C02-001', 'V-C09-002', 'V-B00-002', 'V-B02-002']`.
- Yours come after the shipped ones.
- `common: { remove: { 'agent.digest.oftenDropped': [...] } }` takes ids out.

Every rule ID in `oftenDropped` must match the rule ID regular expression `/^(?:V-[A-Z]\d{2}-\d{3}|(?:[A-Z]+-)?[A-Z]-\d{2})$/`.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    digest: {
      oftenDropped: ['P-02'],
    },
  },
  common: {
    remove: { 'agent.digest.oftenDropped': ['V-C05-001'] },
  },
} satisfies VulcanConfigType;
```

## agent.claude

The `claude` object provides team-shared assistant configuration. VULCAN ships a read-only allow list and its companion denies for every project, and the `venizia` pack adds five script lines (see [vulcan config](/references/commands/config#what-the-shipped-layers-hold)); `permissions.allow`, `permissions.ask` and `permissions.deny` you write are added to them. `vulcan project sync` merges `agent.claude.settings` into `.claude/settings.json` over personal keys.

`vulcan project sync` records applied settings in `.claude/vulcan-managed.json`. When you remove a key from `agent.claude.settings`, the next run of `vulcan project sync` removes that key from `.claude/settings.json`.

| Option     | Type                      | Default | Meaning                                                 |
| ---------- | ------------------------- | ------- | ------------------------------------------------------- |
| `settings` | `Record<string, unknown>` | `{}`    | Settings dictionary merged into `.claude/settings.json` |

A project hook goes in `settings.hooks`, in Claude Code's own shape (an event, then entries with an optional `matcher` and a list of `hooks`). It is added next to the shipped hooks of that event. A hook of the shipped scripts is registered by `vulcan project sync`; do not add one.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    claude: {
      settings: {
        permissions: {
          allow: ['Bash(bun test)'],
        },
      },
    },
  },
} satisfies VulcanConfigType;
```

## agent.owner

The `owner` object is the project's contract for how an agent answers its owners. Every default is neutral and English; a project changes only what it needs. `vulcan project sync` and the session digest print it as the shape card "How to answer the owner".

| Option                        | Type                           | Default                                                                               | Meaning                                                                                             |
| ----------------------------- | ------------------------------ | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `language`                    | `string`                       | `'en'`                                                                                | The language the project's labels are written in, as a code such as `en` or `pt-BR`                 |
| `report.shape`                | `string[]`                     | `['headline', 'minimap', 'blocked', 'detail', 'decisions']`                           | The sections of a reply, in order; any non-empty subset of those five                               |
| `report.minimapColumns`       | `[string, string, string]`     | `['#', 'Task', 'Status']`                                                             | The header of the status table                                                                      |
| `report.status`               | `object`                       | `done`, `in progress`, `waiting`, `not started`, `blocked`, `dropped`                 | The words for the six statuses (keys `done`, `doing`, `waiting`, `todo`, `blocked`, `dropped`)      |
| `report.labels`               | `object`                       | `Blocked:`, `Decisions needed`, `none`, `Nothing needed yet.`, `I recommend **{x}**.` | Keys `blocked`, `decisions`, `noBlocker`, `noDecision`, `recommend`; `recommend` must contain `{x}` |
| `report.headlineMaxSentences` | `number`                       | `2`                                                                                   | Sentences allowed in the headline, 1 to 5                                                           |
| `report.absolutePaths`        | `boolean`                      | `true`                                                                                | Name a file the owner should open by its full path                                                  |
| `report.enforce`              | `'off' \| 'advise' \| 'block'` | `'advise'`                                                                            | `off` leaves the shape card out of the session digest; `advise` and `block` print it                |

`advise` and `block` print the card the same way. Nothing checks a reply. A person's profile cannot turn the card off when the project shows it.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    owner: {
      report: { shape: ['headline', 'decisions'], headlineMaxSentences: 1 },
    },
  },
} satisfies VulcanConfigType;
```

### Labels follow the reader

No label is a fixed word. What the reply is held to depends on whether a label set exists for the reader's language:

| The reader's language                                                                                       | Label set                                                                   | What the card says                                                               |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| English (`en`, `en-GB`)                                                                                     | the project's `agent.owner.report` words, which default to the English ones | quotes the words                                                                 |
| Another language, with a set (see below)                                                                    | that set                                                                    | quotes the words                                                                 |
| Another language, with none (a project left at the default words, a person who skipped the label questions) | none                                                                        | tells the agent to write the labels itself, in that language and form of address |

- For another language, the set is the `owner` block when `agent.owner.language` is that language, or the person's `labels` for it.

In the last case the agent writes the table header, the status words, the blocked label, the decisions heading and the recommendation.

A person who wants their own exact words types them in the profile form, or a project writes them in `agent.owner.report`; nothing else is needed for the card to use a language's exact words.

### A session whose reader is an agent

The shape is for a reader who is the owner.

A session another agent starts (a script, `claude -p`, another terminal) is started with `VULCAN_OWNER_REPLY=off` in its environment. It gets no shape card and no profile card.

Only the exact value `off` counts. The variable is not a VULCAN config key.

Set the variable on the command that starts the session (`VULCAN_OWNER_REPLY=off claude -p ...`). Never set it with `export` in a shell or terminal multiplexer the owner works in. Never set it in the `env` of a committed Claude Code settings file. Either would take the cards away from the owner's own sessions.

`vulcan project doctor` prints a note when the variable is set in the shell that runs it. It prints a warning when `.claude/settings.json` or `.claude/settings.local.json` sets it in `env`.

Subagents started through the tool's own mechanism are exempt already.

See [hooks](/references/hooks/#sessions-whose-reader-is-an-agent).

### The personal profile

Each developer has their own settings, in `.agents/local/profile.json` inside the project. The file is gitignored with the rest of `.agents/local/`. Nothing is written outside the project.

The profile holds:

- how to address the person
- the reply language and its label set
- tone
- how much detail to report
- working habits
- a free line in their own words

The profile changes style and defaults only. It never changes the project's shape or status set. It never loosens a base rule. `enforce` is the stricter of the project's and the person's: a profile cannot turn the shape card off when the project shows it.

| Field                                                 | Meaning                                                                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `language`                                            | Reply language; labels for it come from `labels`                                                                 |
| `address.you`                                         | How to address the person: a name, a pronoun, an honorific or nothing                                            |
| `address.self`                                        | How the agent refers to itself                                                                                   |
| `address.formality`                                   | `informal`, `neutral` or `formal`                                                                                |
| `tone`                                                | `terse`, `neutral` or `friendly`                                                                                 |
| `reportDetail`                                        | `headline` or `tables`                                                                                           |
| `habits.askBeforeReversible`, `habits.proposeCommits` | Ask before a reversible choice, or state a default and continue (V-P01-004); whether to propose commits             |
| `about`, `codeTaste`                                  | Free text, recorded as written; never scored or used to infer traits                                             |
| `enforce`                                             | `off`, `advise` or `block`; counts only when stricter than the project's                                         |
| `labels`                                              | A label set per language code, in the same shape as `report.minimapColumns`, `report.status` and `report.labels` |

A language that is not English with no label set gets labels the agent writes ([labels follow the reader](#labels-follow-the-reader)). `enforce` never leaves the card out for a project that shows it.

Labels and forms of address are one line each, because they sit inside a card line. A line is at most 80 characters and holds no backtick, pipe or quote. A language is a code such as `en` or `pt-BR`.

The file must be a regular file inside the project. A symlink at its place or at `.agents/local` is refused on read and on write.

[`vulcan profile`](/references/commands/profile) asks the questions and writes the file. `vulcan project init` offers it once in a terminal.

The session digest prints a short "Working with this person" card from it, with the free text cut and quoted as one line.

`vulcan project doctor` warns when:

- the file cannot be read
- git would pick it up (`git check-ignore` decides, so a later `!` line counts)
- git tracks it

The file is created with mode 0600. It is never read by atlas, telemetry or any network call.

## guard

The `guard` object configures the write guards.

| Option                    | Type                                          | Default                                   | Meaning                                                                                                          |
| ------------------------- | --------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `toolOwnedPaths`          | `string[]`                                    | `[]`                                      | Stores a tool in this project manages itself                                                                     |
| `outside`                 | `'ask'` or `'deny'`                           | `'ask'`; `'deny'` with the `venizia` pack | What `guard-outside` does with a write outside the project (`V-B01-001`)                                            |
| `asks`                    | `'ask'` or `'deny'`                           | `'ask'`                                   | What every guard does with a call that would ask a person: ask, or refuse                                        |
| `writes.commands`         | `Array<{ rule, what, pattern, ignoreCase? }>` | `[]`                                      | Commands of this project that `guard-writes` asks about                                                          |
| `git.askPush`             | `string[]`                                    | `[]`                                      | Branches that a plain `git push` asks about in `guard-git`                                                       |
| `runners.allow`           | `string[]`                                    | `[]`                                      | Package names `vulcan check runners` and the runner guard accept besides scoped packages, such as `shadcn`       |
| `antigravity.runWorkflow` | `{ use: false }` or `{ use: true }`           | `{ use: false }`                          | Whether Antigravity's `run_workflow` tool (a Python script the guards cannot read) is let through; off denies it |

`writes.trustedScripts` was removed. guard-writes no longer reads scripts, so it had nothing left to skip. A config that still sets it is refused, and the message says to delete the key.

### agent.claude.settings.env

`agent.claude.settings` is merged into `.claude/settings.json`.

An `env` there that names a `VULCAN_GUARD*` variable (`VULCAN_GUARD_ASKS`, `VULCAN_GUARD_OUTSIDE`, `VULCAN_GUARDS`) is refused, and so is the sync. Both are refused because those variables are the owner's choice. They belong in the environment that launches the agent, not in a project file.

An `env` that names `BUN_OPTIONS`, `NODE_OPTIONS`, a `BUN_CONFIG_*` or a `BUN_INSPECT*` variable is refused as well, because Claude Code gives that `env` to every hook and Bun loads `BUN_OPTIONS=--preload=...` before a guard runs (see [the loader variables the hooks remove](/references/hooks/guard-outside#the-loader-variables-the-hooks-remove)).

Other variables are not affected.

### guard.toolOwnedPaths

Absolute globs of stores a tool in this project manages itself. `~` and `$NAME` are allowed.

They extend the built-in list:

- package manager caches
- `$XDG_RUNTIME_DIR`
- git config
- the agent tool's memory folders

A pattern with an unset variable allows nothing.

### guard.outside

- `ask` leaves the call to the owner.
- `deny` refuses the write. Nothing is written. The answer names the path and `.agents/tmp/`.
- A line the guard cannot read (a program or a redirect target named by a variable it cannot work out) is denied in both modes, never asked. The denial names the way to write it again:

  - a literal path
  - or the script in a file under `.agents/tmp/<task>/`, run by its literal path, with literal paths in its own redirects

  Literal assignments of the same line are worked out first:

  - `S=dir; ... > $S/a`
  - `export X=dir`
  - `for i in 1 2`

- Set `deny` where the agent runs in an auto mode, because an ask can be approved there without the owner seeing it.
- `VULCAN_GUARD_OUTSIDE=deny` in the launch environment holds it too. The manifest cannot loosen it.
- A path in `toolOwnedPaths` still passes in both modes. The exception is a file the guards read their policy from. Such a file is always denied.

It is a drift guard, not a boundary. An agent that can edit `.configs/vulcan.config.*` can change it, as it can `toolOwnedPaths`. An invalid key anywhere in the config, not only here, fails the load. The hook then asks.

### guard.asks

- `ask` leaves the call to the owner, as each guard does by default.
- `deny` refuses every call that would ask. The refusal keeps the same reason and adds one line that says the project denies asks. It covers:

  - the commands of `guard-writes` (`V-W01-001`, `V-W01-002`)
  - the commands of `guard.writes.commands`
  - a push to a branch of `git.askPush`
  - `git push --mirror`
  - `git reset --hard`
  - a force-push to a branch that is not protected
  - a force-delete of an unmerged branch
  - a write outside the project
  - a hook input that could not be read
  - a hook that crashed or timed out

  Nothing runs.

- Set `deny` where the agent runs in an auto mode, because an ask was approved there with no person answering.
- `outside` stays the narrower key for `guard-outside` alone. `vulcan project sync` writes both to the manifest, which the hooks read. Run it after a change.
- The owner's choice belongs in the launch environment:

  - `VULCAN_GUARD_ASKS=deny`
  - `VULCAN_GUARD_OUTSIDE=deny`

  Set them in the shell that starts the agent (`VULCAN_GUARD_ASKS=deny claude`, `codex`, `omp`, `pi`), never in the project's `.claude/settings*.json`.

- The strictest of the environment and the manifest holds. The manifest can tighten and never loosen. Where the environment holds `deny`, the manifest's `toolOwnedPaths` and `runners.allow` are ignored as well, and every hook runs with `bun --no-env-file --config=/dev/null` so a `.env` or `bunfig.toml` in the project cannot switch a guard off.
- A manifest that exists and cannot be read holds every ask. It holds them until it is repaired or until `vulcan project sync` writes it again.
- It is a drift guard, not a boundary. `guard-outside` denies an agent's write to:

  - the manifest
  - `.configs/vulcan.config.*`
  - `.claude/settings.json`
  - `.claude/settings.local.json`
  - `node_modules/@venizia/vulcan`

  So the config is changed by the owner. See [the files the guards protect](/references/hooks/guard-outside#the-files-the-guards-protect).

### guard.writes.commands

These are commands of this project that `guard-writes` asks about beside its fixed list.

- `rule` is `V-W01-001` (a database write, a migration) or `V-W01-002` (a deploy).
- `what` names the action (1 to 120 characters).
- `pattern` is a JavaScript regular expression (1 to 500 characters, case-sensitive unless `ignoreCase` is `true`). A pattern that does not compile fails the config.

`vulcan project sync` writes it to the manifest.

### guard.runners.allow

Unscoped package names that `bunx`, `bun x`, `npx` or `pnpm dlx` may run in this project, such as `shadcn`.

A name is lower-case letters, digits, `.`, `_` and `-`, or a scoped name. A scoped package (`@scope/name`) needs no entry.

The name may be followed by a version or a tag (`shadcn@latest`). It may never be followed by another package (`shadcn@npm:ardor`).

Everything else is refused by `vulcan check runners`. For an agent, it is refused by `guard-git` (rule `V-S01-002`).

`vulcan project sync` writes it to the manifest.

### guard.antigravity.runWorkflow

`{ use: false }` (the default) makes the guards deny Antigravity's `run_workflow` tool: it runs a Python script the guards cannot read (`V-W00-001`). `{ use: true }` lets it through.

The launch environment wins: with `VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny` the switch is ignored and the tool stays denied. With the switch on, the Python can change any file, the guard policy included, so `vulcan project doctor` warns (`run-workflow`).

`vulcan project sync` writes it to the manifest, and only when it is on. Run it after a change.

### guard.git.askPush

Branch names, with `*` for any run of characters, that a plain `git push` asks about in `guard-git`. Letters, digits, `. _ / * -` only.

`vulcan project sync` writes it to the manifest.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  guard: {
    toolOwnedPaths: ['/srv/build-cache/**', '~/.cache/my-tool/**'],
    outside: 'deny',
    writes: {
      commands: [{ rule: 'V-W01-002', what: 'deploying', pattern: '\\bmake deploy-' }],
    },
    git: { askPush: ['develop', 'main'] },
  },
} satisfies VulcanConfigType;
```

## board.page

The `board` object names what [`vulcan board show`](/references/commands/board) puts on its page. Nothing is required.

| Option     | Type                                               | Default                              | Meaning                                         |
| ---------- | -------------------------------------------------- | ------------------------------------ | ----------------------------------------------- |
| `owner`    | `string`                                           | `git config user.name`, else `Owner` | Who an ask waits on                             |
| `title`    | `string`                                           | `<project name> Board`               | The name in the header and the tab              |
| `logo`     | `string`                                           | none                                 | A path inside the project to an `.svg` file     |
| `hostname` | `string`                                           | `'vulz-board.venizia.ai.localhost'`  | The name in the address of `vulcan board serve` |
| `agents`   | `Record<string, Face \| { shape?, lane?, role? }>` | `{}`                                 | The agents of the board                         |

- `logo` has no leading `/` and no `..` segment; the board also refuses a file that, with links resolved, lies outside the project.
- `hostname` is lowercase and ends in `.localhost` (a browser resolves it to your own machine by itself). See [vulcan board show](/references/commands/board).
- `agents`: `Face` is `'bun' | 'flame' | 'ember' | 'rock' | 'banana'`, and `shape` is a `Face`. Every agent has a card; the listed names come first, in the order given; `lane` labels a helper "under" a listed name and the helper keeps its own card. See [vulcan board show](/references/commands/board).

`vulcan project sync` writes the block to the manifest only when something is set, and the command reads it from there.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  board: { page: { owner: 'Ana', title: 'Acme Shop Board', logo: '.configs/board-logo.svg' } },
} satisfies VulcanConfigType;
```

## board.provider

The `provider` object says which code host [`vulcan board show`](/references/commands/board) reads pull requests, checks and commits from. Nothing is required: GitHub, read through `gh`, is the default.

| Option | Type                   | Default        | Meaning                                                                               |
| ------ | ---------------------- | -------------- | ------------------------------------------------------------------------------------- |
| `type` | `'github' \| 'gitlab'` | `'github'`     | `github` reads through `gh`; `gitlab` reads through `glab`                            |
| `host` | `string`               | `'gitlab.com'` | Only with `type: 'gitlab'`: the GitLab server, a bare host name with an optional port |

With `gitlab`, the board reads merge requests, approvals, pipelines with their jobs, and commits of the default branch.

`host` looks like `git.example.com` or `git.example.com:8443`. A scheme, a path, credentials or a space is refused, so the setting can never carry a token to another place. With `type: 'github'` it is refused.

`vulcan project sync` writes the block to the manifest only when `type` is `gitlab`, and the board reads it from there. `glab` keeps the sign-in: VULCAN stores no token and makes only GET requests.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  board: {
    provider: { type: 'gitlab', host: 'git.example.com' },
  },
} satisfies VulcanConfigType;
```

## board.events

The `events` object configures the agent event log ([vulcan event](/references/commands/event)). It is off until you turn it on.

| Option           | Type      | Default  | Meaning                                                                                                                                                                                                                  |
| ---------------- | --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hooks.use`      | `boolean` | `false`  | `true` makes `vulcan project sync` install the Claude Code hooks that write the log                                                                                                                                      |
| `maxSize`        | `{ value, unit }` | `{ value: 50, unit: 'megabyte' }` | The most the event database may hold. `unit` is `byte`, `kilobyte`, `megabyte`, `gigabyte` or `terabyte`; the value is zero or more. A text such as `'50MB'` is refused |
| `maxAge`         | `{ value, unit }` | `{ value: 30, unit: 'day' }` | The oldest a row may be, at least one day. `unit` is `millisecond`, `second`, `minute`, `hour` or `day`. `maxAgeDays` is renamed to it |
| `postCommit.use` | `boolean` | `false`  | `true` makes `vulcan project sync` install a git `post-commit` hook that logs a commit you make in your own shell, with `hooks.use` on ([vulcan event commit-hook](/references/commands/event#vulcan-event-commit-hook)) |

`vulcan event add` and `tail` work whatever `hooks.use` says.

The two limits apply when `hooks.use` is `true`, or when you set one of them.

Past either of them, rows are removed, oldest first:

- First those older than `maxAge`.
- Then the oldest until what the database holds is within `maxSize`.

The `flow-alias` rows, the newest `queue` row and the newest `flow` row of each open flow are kept. `maxFiles` is gone (the config refuses it; `vulcan config codemod events-store . --write` deletes it). When the database holds more than twice `maxSize`, `vulcan project doctor` warns.

`dir` is gone: the config and the profile refuse it, and name the database `.agents/local/vulz.db` as where the log lives.

`sync` writes the block to the manifest only when `hooks.use` is `true` or a limit is set. The manifest keeps its own `log` key for the value; it is not a config key, and nothing in the config is called `log` any more.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  board: {
    events: { hooks: { use: true }, maxSize: { value: 200, unit: 'megabyte' } },
  },
} satisfies VulcanConfigType;
```

### board.events.transports

A list of places the event log is also sent to, at most 8 entries. An entry is `{ name, type, use }`. It sends from a machine only when that machine's `.agents/local/profile.json` has an entry with the same name and type and `use: true`; secrets and the path of a `parent` database live there, never in the config.

| `type`   | Sends to                         | Fields, when `use` is `true`                                           |
| -------- | -------------------------------- | ---------------------------------------------------------------------- |
| `parent` | another project's event database | none                                                                   |
| `http`   | an `https://` address            | `url`; optional `tls`, `batch`, `timeout`, `allocate`                |
| `tcp`    | a server                         | `host`, `port`; optional `tls`, `batch`, `timeout`                     |
| `udp`    | a server                         | `host`, `port`, `family` (`ip4` or `ip6`); optional `rotate`, `window` |

| Field       | Default                   | Meaning                                                                                                  |
| ----------- | ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `name`      | required                  | `a-z`, `0-9` and `-`, up to 24 characters, starting with a letter; unique; not `wake` or `all`           |
| `tls`       | `{}`                      | `ca.file`, a CA file inside the project trusted instead of the system's; `pins`, up to 4 sha256 key pins |
| `batch`     | 200 events, 262144 bytes  | The most in one request                                                                                  |
| `timeout`   | `{ value: 10, unit: 'second' }` | How long one request may take, 1 to 120 seconds; `{ value, unit }` with a `DurationUnits` unit. `timeoutMs` is renamed to it |
| `allocate`  | `{ use: false }`          | `{ use: true }` makes this `http` entry hand out flow numbers; at most one                               |
| `rotate`    | every 10 minutes or 100000 packets | When a `udp` session key is renewed: `interval`, at least 1 minute, as `{ value, unit }` (`rotate.ms` is renamed to it), and `packets` |
| `window`    | `32`                      | `udp` batches on the way at once, 1 to 64                                                                |

[`vulcan project doctor`](/references/commands/doctor#transports) checks the config against the profile.

## knowledge

The `knowledge` object configures paths for knowledge bundles and documentation. `vulcan project sync` writes these paths to `.agents/local/vulcan.manifest.json`, and in a repository that publishes also to `.agents/atlas.manifest.json`.

`vulcan project doctor` verifies that the `bundle` directory exists using the `[layout]` label. Atlas reads `bundle`, `wiki`, and `changelogs` from the manifest to index concepts and release notes.

| Option           | Type                                          | Default               | Meaning                                                                                   |
| ---------------- | --------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| `bundle`         | `string`                                      | `'.agents/knowledge'` | Location of the Open Knowledge Format bundle                                              |
| `wiki`           | `string`                                      | `undefined`           | Location of the documentation wiki content                                                |
| `changelogs`     | `string`                                      | `undefined`           | Location of changelog files                                                               |
| `migrationFrom`  | `string` (`YYYY-MM-DD`) or `string` (`X.Y.Z`) | `undefined`           | The first day whose Breaking Change changelog entries must carry a `migration:` block     |
| `codemodCommand` | `string[]`                                    | `['devz', 'codemod']` | The command that runs the codemods of this project's migrations                           |
| `datedUntil`     | `string` (`YYYY-MM-DD`)                       | `undefined`           | The last date a dated changelog file may carry                                            |
| `siteUrl`        | `string`                                      | `undefined`           | Set to the project wiki's https address; `vulcan migrate plan` links upgrade guides there |

`migrationFrom` with a version - version folders from that version on are the changelog, and dated files are history.

`vulcan check changelog` never reads an entry earlier than `migrationFrom`.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    bundle: '.agents/knowledge',
    wiki: 'docs/wiki/content',
    changelogs: 'docs/wiki/content/changelogs',
  },
} satisfies VulcanConfigType;
```

## knowledge.okf

The `okf` object configures renderers, region replacements, coverage tracking and the brand for `vulcan okf` commands.

| Option      | Type                      | Default                                        | Meaning                                                                                                          |
| ----------- | ------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `renderers` | `Array<string \| object>` | `[]`                                           | Built-in renderer identifiers or custom generator modules                                                        |
| `regions`   | `Array<object>`           | `[]`                                           | Target files and renderers for generated documentation blocks                                                    |
| `coverage`  | `Array<object>`           | `[]`                                           | Directory axes checked for concept documentation coverage                                                        |
| `denylist`  | `string[]`                | `[]`                                           | Directory names omitted across every coverage axis                                                               |
| `contents`  | `object`                  | `{ files: ['AGENTS.md'] }` | Files that receive generated table of contents when exceeding 100 lines                                          |
| `brand`     | `string`                  | root package name, unscoped, upper-cased       | How the project's name is written in prose; the brand rule of `okf check --strict` flags its title-case spelling |

### knowledge.okf.renderers

Each entry is a string identifier or an object configuring a renderer:

| Option    | Type                      | Default     | Meaning                                              |
| --------- | ------------------------- | ----------- | ---------------------------------------------------- |
| `id`      | `string`                  | none        | Built-in renderer name or custom renderer identifier |
| `module`  | `string`                  | `undefined` | Module path exporting the custom renderer function   |
| `options` | `Record<string, unknown>` | `{}`        | Options passed to the renderer function              |

### knowledge.okf.regions

Each region binds a generated block in a markdown file to a renderer:

| Option     | Type     | Default | Meaning                                          |
| ---------- | -------- | ------- | ------------------------------------------------ |
| `id`       | `string` | none    | Unique region identifier                         |
| `file`     | `string` | none    | Target file path relative to the repository root |
| `renderer` | `string` | none    | Identifier of the renderer generating the block  |

### knowledge.okf.coverage

Each entry defines a directory axis checked for concept documentation coverage:

| Option     | Type       | Default | Meaning                                            |
| ---------- | ---------- | ------- | -------------------------------------------------- |
| `name`     | `string`   | none    | Unique name for the coverage axis                  |
| `path`     | `string`   | none    | Directory path or pattern to scan                  |
| `exclude`  | `string[]` | `[]`    | Root-relative glob patterns omitted from this axis |
| `denylist` | `string[]` | `[]`    | Directory names omitted from this axis only        |

The top-level `knowledge.okf.denylist` array omits directory names across every coverage axis.

### knowledge.okf.contents

The `contents` object configures files outside the bundle that receive generated contents tables when exceeding 100 lines:

| Option  | Type       | Default         | Meaning                                                |
| ------- | ---------- | --------------- | ------------------------------------------------------ |
| `files` | `string[]` | `['AGENTS.md']` | File paths or glob patterns receiving generated tables |

### knowledge.okf.brand

The brand is the spelling of the project's name in prose. When it is all capitals of two letters or more (for example `VULCAN`), `okf check --strict` flags its title-case spelling (`Vulcan`). Unset, it is the root `package.json` name without scope and `-workspace`, upper-cased; with no name, the directory name.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    okf: {
      renderers: ['source-map', { id: 'custom-docs', module: '.agents/okf/custom.ts' }],
      regions: [
        { id: 'packages-table', file: 'overview/monorepo-layout.md', renderer: 'packages-table' },
      ],
      coverage: [{ name: 'packages', path: 'packages/*' }],
    },
  },
} satisfies VulcanConfigType;
```

To configure custom generators and view built-in renderer options, see the [renderers reference](/references/okf/renderers).

## knowledge.atlas

The `atlas` object configures release tags and external repository sources. `vulcan project sync` writes `release: { tagPattern, ignoreTags }` and `sources` to `.agents/local/vulcan.manifest.json`, and in a repository that publishes also to `.agents/atlas.manifest.json`. Atlas reads `sources` from the manifest to clone and query knowledge across external repositories.

| Option              | Type            | Default               | Meaning                                                                                                     |
| ------------------- | --------------- | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `tagPattern`        | `string`        | `'<dir>-v<version>'`  | Tag template containing `<version>` and optional `<dir>`                                                    |
| `legacyTagPatterns` | `string[]`      | `undefined`           | Tag templates of an earlier layout, read after `tagPattern` ([details](#knowledge-atlas-legacytagpatterns)) |
| `sources`           | `Array<object>` | `[]`                  | External repositories to query through atlas                                                                |
| `ignoreTags`        | `string[]`      | `undefined`           | Glob patterns of git tags ignored by checks                                                                 |
| `index.keys`        | `string[]`      | `[]`                  | The public keys a prebuilt atlas index of this repository may be signed with                                |
| `prebuilt`          | `boolean`       | `true`                | `false`: atlas never downloads a prebuilt index for a source this project reads                             |
| `limits.download`   | `number`        | `134217728` (128 MiB) | The most bytes atlas reads of one tarball it downloads                                                      |

- `tagPattern`: `<issue>` and `<date>` are the only other placeholders, and any other `<word>` is refused.
- `index.keys`: each key is the base64 of 32 bytes, as `vulcan atlas index keygen` prints it.
- `limits.download` counts the commit of a GitHub source, or an npm package read for its declarations. A larger one is refused, nothing is kept, and the error names this setting. It is an integer from `1048576` (1 MiB) to `1073741824` (1 GiB); a value outside it is a schema error. It is written to the manifest as `knowledge.atlas.limits.download`, and only when set.

### knowledge.atlas.legacyTagPatterns

After you rename your release tags, `legacyTagPatterns` keeps the old tags readable as releases. List the templates of the earlier layout.

Atlas and the changelog check read a tag through `tagPattern` first. A tag that template reads is never read again by a legacy one.

A legacy template reads only a tag whose version starts with a digit. Without that rule, `v<version>` would read `vulcan-v0.4.8` as the version `ulcan-v0.4.8`.

A release read through a legacy template keeps the name of its tag, so a pin to it names the old tag.

```ts
atlas: { tagPattern: 'vulcan-v<version>', legacyTagPatterns: ['v<version>'] },
```

Unlike `ignoreTags`, a tag a legacy template reads counts as a release. The key is written to the manifest as `release.legacyTagPatterns`, and only when it lists something, so `schemaVersion` stays 1; an atlas that does not know it reads the new tags only. The `[tags]` doctor check reads `tagPattern` only.

### knowledge.atlas.index and prebuilt

`index.keys`, `prebuilt` and `limits.download` are written to the manifest as `atlas: { index: { keys }, prebuilt, limits: { download } }`, and only when set: a project that sets neither has the manifest it always had (`schemaVersion` stays 1, and an atlas that does not know the block ignores it).

A key that is not the base64 of 32 bytes fails when the config is read.

Listing keys lets the projects that read this one as a source use the signed index its CI publishes; replacing the list is how a key is rotated.

See [the prebuilt index](/references/atlas/prebuilt-index).

### knowledge.atlas.tagPattern and the tags check

The `tagPattern` template must contain `<version>`. The `<dir>` placeholder is optional. A template may hold only `<dir>`, `<version>`, `<issue>` and `<date>`: any other `<word>` is refused when the config loads, and `<package>` is told to be `<dir>`. A release train that tags once leaves it out (`v<version>`). `vulcan project doctor` skips the `[tags]` check when there is no `<dir>`.

The `[tags]` doctor check does not require every tag to match `tagPattern`. It parses tags using the template. It reports any tag that names a package no `packages` entry declares by `dir` or alias. Glob patterns in `ignoreTags` skip tags:

```text
$ bun node_modules/.bin/vulcan project doctor
  [tags] git tags: tag ghost-v1.0.0 reads as a release of 'ghost', which no package declares - declare it (retired: true if it is gone), add it as an alias, or ignore the tag (knowledge.atlas.ignoreTags)
vulcan project doctor: 1 violation(s)
```

The command exits with code 1.

### knowledge.atlas.sources

The `sources` array lists external repositories indexed by atlas:

| Option | Type                     | Default       | Meaning                                                                                       |
| ------ | ------------------------ | ------------- | --------------------------------------------------------------------------------------------- |
| `name` | `string`                 | none          | External source identifier in atlas results                                                   |
| `repo` | `string`                 | none          | GitHub repository identifier in `owner/repo` format, or a git URL; it must not start with `-` |
| `ref`  | `string`                 | `'develop'`   | Git branch, tag, or commit reference to index; it must not start with `-`                     |
| `pin`  | `'installed'` or `'ref'` | `'installed'` | Which version of the docs atlas reads: `installed` or `ref`                                   |

`installed`: the docs are read at the release tag of the newest installed package of the source. `ref`: always at `ref`. See [Which version of the docs](/references/atlas/sources#which-version-of-the-docs).

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  knowledge: {
    atlas: {
      tagPattern: '<dir>-v<version>',
      sources: [{ name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' }],
      ignoreTags: ['legacy-*'],
    },
  },
} satisfies VulcanConfigType;
```

To configure external repositories, see the [atlas sources reference](/references/atlas/sources).

## check.doctor

The `doctor` object tells [`vulcan project doctor`](/references/commands/doctor#private-values) what the project has decided. Nothing is required.

| Option                       | Type                                         | Default                                             | Meaning                                                |
| ---------------------------- | -------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------ |
| `privateValues.acknowledged` | `Array<{ path, types?, reason, standing? }>` | the shipped `**/Dockerfile*` row for `machine-path` | Files that may keep private values, each with a reason |

- `path` is a glob relative to the repo root (no absolute path, no `..`).
- `types` is some of `private-key`, `token`, `url-credentials`, `ipv4`, `machine-path` (all when absent).
- `reason` is required and not blank.

An acknowledged file is counted in one summary line, never dropped silently. A row marked `standing: true`, such as the Dockerfile row VULCAN ships, is not reported when it matches no file and does not start the summary on its own.

## check.layout

The `layout` object of the `check` group sets what [`vulcan check layout`](/references/commands/layout) reads as a finding. Nothing is required. It is not [`project.layout`](#project-layout), which names the folders of a monorepo.

| Option          | Type       | Default | Meaning                                                                                                  |
| --------------- | ---------- | ------- | -------------------------------------------------------------------------------------------------------- |
| `maxLines`      | `number`   | `600`   | A source file with more lines, a test file excepted, is a `long-file` finding                            |
| `minSubfolders` | `number`   | `3`     | A folder with at least this many subfolders may keep no loose source file but its index (`mixed-folder`) |
| `pluralAllow`   | `string[]` | `[]`    | Role words that end in s and are not plurals, added to the shipped list (`plural-suffix`)                |
| `generated`     | `string[]` | `[]`    | Globs relative to the repo root of generated files, which `long-file` skips                              |

## check.commit

The `commit` object configures `vulcan check commit` and the `commit-msg` hook that `vulcan project sync` installs in each clone. Every check is off until you turn it on, so a project that sets nothing gets no hook.

| Option                    | Type                 | Default                                     | Meaning                                                   |
| ------------------------- | -------------------- | ------------------------------------------- | --------------------------------------------------------- |
| `message.agent.signature` | `'allow' \| 'deny'`  | `'allow'`; `'deny'` with the `venizia` pack | `'deny'` rejects an agent's signature in a commit message |
| `message.agent.names`     | `string[]`           | `[]`                                        | Agent names added to the shipped list                     |
| `message.agent.allow`     | `string[]`           | `[]`                                        | Whole co-author names never flagged                       |
| `message.subject`         | `{ pattern, hint? }` | none                                        | The project's one-line shape for the first line           |

`vulcan project sync` writes the block to the manifest only when a check is on, and the command reads it from there. See [vulcan check commit](/references/commands/commit-check) for what is checked and what the hook does.

### check.commit.message.agent.signature

`'deny'` rejects a `Co-Authored-By` or `Signed-off-by` trailer, or a `Generated with` line, that names an agent. It also makes `sync` install the hook and write Claude Code's empty `attribution` into `.claude/settings.json`. `'allow'` checks and installs nothing, and removes what `sync` wrote.

### check.commit.message.agent.names

Agent names added to the shipped list: a co-author whose name begins with one is flagged, and so is a `Generated with` line that names one. Spaces, case and hyphens do not matter. Used only with `'deny'`; it cannot remove a shipped name.

### check.commit.message.agent.allow

Whole co-author names never flagged, for a person who shares a name with an agent (`Claude Dupont`); an agent's address still is. Used only with `'deny'`.

Every entry of `names` and `allow` holds a letter or a digit; the config refuses an entry of punctuation or spaces.

### check.commit.message.subject

The project's one-line shape: the first line of a message must match `pattern`, a regular expression source (an invalid one is refused when the config loads). `hint` is shown beside a failure. Setting it installs the hook too.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  check: {
    commit: {
      message: {
        agent: { signature: 'deny', names: ['windsurf'], allow: ['Claude Dupont'] },
        subject: { pattern: '^\\[#\\d+\\] ', hint: '[#N] type(scope): subject' },
      },
    },
  },
} satisfies VulcanConfigType;
```

## common.theme

The colours, fonts and corner radius of the pages VULCAN makes.

The token names are fixed. The values come from a preset and from your project.

`vulcan project sync` resolves the set, checks it, and writes it to `.agents/local/vulcan.manifest.json`. [`vulcan page new`](/references/commands/visualize) and [`vulcan board show`](/references/commands/board) read it from there.

A spec's own `accent` wins over the project's.

A project with no `theme` gets the `venizia` preset.

| Option       | Type                                          | Default      | Meaning                                                                                                            |
| ------------ | --------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------ |
| `preset`     | `'venizia' \| 'slate'`                        | `'venizia'`  | The values every token starts from                                                                                 |
| `accent`     | `string`                                      | the preset's | A six-digit hex colour, such as `#8a5a20`, for marks and fills; the accent tint and the text on it are derived     |
| `accentDark` | `string`                                      | derived      | Needs `accent`. The same colour on the dark ground                                                                 |
| `accentText` | `string`                                      | `accent`     | Needs `accent`. A darker colour for text, when `accent` is too light to read as text on the page                   |
| `tokens`     | `Record<string, string \| { light?, dark? }>` | `{}`         | A colour for one token: a hex (six digits, or eight with an alpha channel) for both modes, or one per mode         |
| `font`       | `string`                                      | the preset's | The sans font stack. `vulcan board show` keeps its own font and ignores this                                       |
| `mono`       | `string`                                      | the preset's | The monospace font stack. `vulcan board show` keeps its own and ignores this                                       |
| `radius`     | `string`                                      | `'4px'`      | The corner radius: `0`, or a number with `px`, `rem` or `em`, such as `4px` or `0.25rem`; anything else is refused |

The `venizia` preset is the bronze accent (`#8a5a20` light, `#dead6a` dark).

`slate` keeps the same grounds, text and states with a slate accent (`#3f5266`, `#9fb4cc`).

When `accentDark` is absent, `accent` is mixed toward white (up to 60%) until it passes the contrast check.

The tokens are:

- `ground`, `bg`, `line`, `line-strong`, `ink`, `body`, `muted`, `accent`, `accent-ink`, `accent-soft`, `accent-text`
- `ok`, `wait`, `fail`, `info`, with a `-soft` tint each

A preset gives every token a value for both the light and the dark mode.

Text needs a 4.5:1 contrast and marks 3:1, on the light and on the dark ground.

That covers:

- `ink`, `body`, `muted` and `accent-text` on `bg` and `ground` (and on the three greys of the board's panes, which are the same in every project)
- `accent-ink` on `accent`
- `ink`, `body` and `muted` on `accent-soft` (the tint of a selected card)
- each state on its tint
- `accent` and the states as marks

A pair below it is refused when the config loads. The error carries the pair, the colours and the ratio it reached. The pair is never swapped for another colour.

An accent close to the fixed `blocked` red or `done` green of the visualize pages gets a warning, because those state colours do not change.

A colour that carries an alpha channel is judged over the ground it sits on.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  common: {
    theme: {
      preset: 'slate',
      tokens: { 'line-strong': '#6b6b6b', ok: { dark: '#3ddc97' } },
      radius: '2px',
    },
  },
} satisfies VulcanConfigType;
```

`theme: { accent: '#8a5a20', accentDark: '#dead6a' }` means the `venizia` preset.

## common.local

The `local` object configures what VULCAN keeps tidy in `.agents/local/` by itself ([The .agents folder](/guides/core-concepts/the-agents-folder#the-automatic-clean)).

| Option      | Type      | Default       | Meaning                                                                                       |
| ----------- | --------- | ------------- | --------------------------------------------------------------------------------------------- |
| `autoClean` | `boolean` | `true`        | The session-start hook cleans the safe part of `.agents/local/` by itself, at most once a day |
| `tmp`       | `string`  | `.agents/tmp` | A folder of the project, written from its root, for the temporary files of a session          |

### common.local.autoClean

The safe part is stale `tmp/`, browser folders older than an hour, event rows past their limits, and release candidates whose version is tagged. It never removes a worktree or a clone. `false` turns it off; `sync` then writes `local: { autoClean: false }` to the manifest.

`VULCAN_AUTO_CLEAN=off` in the environment turns it off for one shell.

### common.local.tmp

It is written like a [layout](#project-layout) folder: 1 to 4 plain lower-case segments, never absolute, never climbing, so `tmp` (recommended) or `tools/tmp`, not `.tmp`.

`vulcan project sync` creates it, adds it to `.gitignore` when it is outside `.agents/local/`, and writes it to the manifest. The guard, the session digest, the session-start export, `vulcan project clean` and `vulcan package add` then use it. To keep Claude Code's own temp files in the project too, export `CLAUDE_CODE_TMPDIR` in your shell (see [Agents](/references/agents#temporary-files)).

A browser puts a socket below it, so a deep checkout sets it short; `vulcan project doctor` fails when even this folder is too deep.

## common.remove

`common.remove` takes items out of the seven arrays that add up ([how layers combine](#how-layers-combine)), after all layers are in. Each key is an array by its group path, each value the names of the items: the string itself, a preset's `spec`, an atlas source's `name`, or `path|type,type` for an acknowledgement.

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  common: {
    remove: { 'knowledge.atlas.sources': ['vulcan'] },
  },
} satisfies VulcanConfigType;
```

A name that matches nothing is reported by `vulcan project doctor` and by `vulcan config effective` under `unmatchedRemove`.

## A complete config

The example below shows a typical configuration. It sets the common keys and leaves the rest at their defaults:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  project: {
    name: 'shop-suite',
    layout: { backend: 'services', shared: 'libs' },
    packages: [
      { dir: 'core', name: '@venizia/shop-core' },
      { dir: 'api', name: '@venizia/shop-api', path: 'services/api', aliases: ['server'] },
      { dir: 'worker', name: '@venizia/shop-worker', retired: true },
    ],
  },
  agent: {
    list: ['claude'],
    rules: {
      'V-W02-001': 'on-user-word',
    },
    digest: {
      oftenDropped: ['V-B00-001', 'V-P01-003', 'V-B00-002'],
    },
    claude: {
      settings: {
        permissions: {
          allow: ['Bash(bun test)'],
        },
      },
    },
  },
  knowledge: {
    bundle: '.agents/knowledge',
    wiki: 'docs/wiki/content',
    changelogs: 'docs/wiki/content/changelogs',
    okf: {
      renderers: ['source-map', { id: 'makefile-targets' }],
      regions: [
        { id: 'packages-table', file: 'overview/monorepo-layout.md', renderer: 'packages-table' },
      ],
      coverage: [{ name: 'packages', path: 'packages/*' }],
    },
    atlas: {
      tagPattern: '<dir>-v<version>',
      sources: [{ name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' }],
      ignoreTags: ['legacy-*'],
    },
  },
} satisfies VulcanConfigType;
```

## Environment variables

The variables the cli reads. The atlas server has variables of its own (`VULCAN_ATLAS_*`, `VULCAN_NPM_REGISTRY`, `VULCAN_GITHUB_API_URL`, `VULCAN_GITHUB_URL`, `VULCAN_CODELOAD_URL`); they are not listed here. A variable set to `off` means exactly the word `off`.

- `VULCAN_ACTOR`, read by `vulcan event add`, the event hook: The name of the writer of an event line; it wins over the name Claude Code gave the session (see [vulcan event](/references/commands/event))
- `VULCAN_AUTO_CLEAN`, read by the session-start hook: `off` turns the daily automatic clean of `.agents/local/` off for the shell (see [local](#common-local))
- `VULCAN_OWNER_REPLY`, read by the session-start hook: `off` leaves the owner shape card and the profile card out of the session; an agent that starts a session sets it, an owner who exported it by mistake is told by `vulcan project doctor` (see [owner](#agent-owner))
- `VULCAN_GUARD_DEADLINE_MS`, read by the Antigravity and Codex hooks and the omp and pi file: a positive integer, in milliseconds, that shortens the 25 s (30 s on omp and pi) deadline of the guard process; a longer value or anything else is ignored, and a timeout denies the call
- `VULCAN_EVENTS_WAIT_MS`, read by the omp events file: a positive integer, in milliseconds, that shortens the 5 s the file waits at the end of a turn and at shutdown for the event processes it started; a longer value or anything else is ignored
- `VULCAN_GUARDS`, read by the guard hooks: `off` switches the git, outside, runner and flow guards off for one session, never the guard on database writes and deploys; set it only for the command that needs it (see [Hooks and guards](/guides/core-concepts/hooks-and-guards))
- `VULCAN_GUARD_ASKS`, `VULCAN_GUARD_OUTSIDE`, read by the guard hooks: `deny` holds every ask, or every write outside the project, as a block, whatever the manifest says; the strictest of the variable and the manifest wins (see [guard](#guard)). Set them in the shell that starts the agent, never in the project's settings
- `VULCAN_NO_INSTALL`, read by `init`, `add`, `upgrade`: `1` prints the install, `git init`, `sync` and the checks as `skipped` and writes the files; VULCAN's own tests use it
- `VULCAN_CONFIG`, `VULCAN_MANIFEST`, `VULCAN_PROJECT_ROOT`, read by `okf` and `atlas`: Set by `vulcan atlas` or `vulcan okf` for the tool it starts: the resolved config as JSON, the manifest rendered fresh, the project root (see [vulcan atlas/okf](/references/commands/#okf-and-atlas))
- `VULCAN_BUN`, `VULCAN_GIT`, read by `init`, `add`: Replace the `bun` and `git` those commands run; for tests
- `VULCAN_DIST_TAGS`, read by `upgrade`: The dist-tags as JSON in place of the registry read of `--nightly`; for tests
- `CLAUDE_PROJECT_DIR`, read by the hooks: The project root, set by Claude Code (and by the pi guards extension when it runs a guard script); without it the hooks use the working directory
- `CLAUDE_ENV_FILE`, read by the session-start hook: The file Claude Code hands a start hook to export variables from; the hook appends `export TMPDIR=<project>/.agents/tmp` (or the `common.local.tmp` folder)
- `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CONFIG_DIR`, read by the event hook: The session id, and the folder whose `sessions/*.json` names the session (default `~/.claude`), to find the session's name

## See also

- [Sync command reference](/references/commands/sync)
- [Doctor command reference](/references/commands/doctor)
- [Rules reference](/references/rules)
