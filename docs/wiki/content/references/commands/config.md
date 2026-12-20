---
title: vulcan config
description: Show the config as the commands read it, merged from the shipped defaults, the config of each rule pack and the project file, list the values the project file repeats, and put its keys in order.
---

# vulcan config

```text
vulcan config effective
vulcan config diff
vulcan config format [--check]
vulcan config codemod <config-groups|type-names|config-types|events-use|events-store|quantities|rules-tree|rule-ids> [<dir>] [--write] [--split] [--reverse]
vulcan config codemod --list
```

The commands read one config: the shipped defaults, then the config of each rule pack the project turns on (`packs`), then `.configs/vulcan.config.mts`, merged as plain data and checked by one schema. This command shows that result. It is read-only and works in the project root or below.

## effective and diff: the output

- `vulcan config effective` prints JSON with three parts: `config` (the merged config, every default filled in, in the seven groups), `from` (the layer that set each value: `base`, `pack <name>` or `project`; a scalar by its dotted path in the groups (`agent.digest.oftenDropped[P-09]`, `board.page.title`, `project.name`), an item of an array as `path[identity]`) and `unmatchedRemove` (the `remove` entries that matched no item: a stale opt-out).
- `vulcan config diff` lists the values the project file states that a shipped layer already gives, by the same paths. They can be deleted from the project file. It does not rewrite the file: the config is TypeScript and may hold code.

The `config effective` output of a project that writes its name and turns on the `venizia` pack, cut to a few keys:

```json
{
  "config": {
    "project": { "name": "acme" },
    "guard": { "outside": "deny" }
  },
  "from": {
    "project.name": "project",
    "guard.outside": "pack venizia"
  },
  "unmatchedRemove": []
}
```

Exit codes: `0` shown; `1` when the config cannot be loaded; `2` on bad input (no subcommand, or an unknown argument).

## format

`vulcan config format` rewrites `.configs/vulcan.config.mts` so the top-level keys of its default-export object come in one order, the same in every project:

| Group                | Keys                                          |
| -------------------- | --------------------------------------------- |
| 1. Identity          | `name`, `project`                             |
| 2. Rules             | `agents`, `packs`, `rules`, `digest`, `owner` |
| 3. Apps and packages | `layout`, `packages`, `presets`               |
| 4. Guards            | `guard`, `commit`                             |
| 5. Events            | `events`, `board`                             |
| 6. Knowledge         | `knowledge`, `okf`, `atlas`                   |
| 7. Tools             | `claude`, `doctor`, `local`, `theme`          |
| 8. Opt-outs          | `remove`, always last                         |

That is the order of the flat file of the earlier releases. A file written in the groups (`project`, `agent`, `guard`, `board`, `knowledge`, `check`, `common`) has the groups in that order, and inside each group its keys in this order (`guard` keeps its keys as written):

| Group       | Keys                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| `project`   | `name`, `key`, `layout`, `packages`, `presets`                                                             |
| `agent`     | `list`, `packs`, `rules`, `digest`, `owner`, `claude`                                                      |
| `board`     | `events`, `page`, `provider`                                                                               |
| `knowledge` | `bundle`, `wiki`, `changelogs`, `migrationFrom`, `codemodCommand`, `datedUntil`, `siteUrl`, `okf`, `atlas` |
| `check`     | `doctor`, `commit`, `layout`                                                                               |
| `common`    | `theme`, `local`, `remove` (last)                                                                          |

A file with any top-level key that is not one of the seven groups is ordered as a flat file, and its inner keys are not ordered.

`--check` and `config-order` name an inner key with its group (`agent.list`). A group whose value is an imported module or a variable is not touched. A group with a spread or a computed key is refused with the group named.

In a flat file, a key the list does not name (`provider`, or one a newer VULCAN added) goes after the listed keys and before `remove`, in the order the file had it.

- The file is parsed with TypeScript, never run. The object is the one of `export default { ... }`, also behind `satisfies VulcanConfigType`, `as const`, parentheses or `defineConfig(...)`.
- A file in order is left as it is, byte for byte, so running it twice changes nothing.
- A last key with no comma keeps having none.
- It refuses, and exits `2` with the reason, when:
  - the object has a spread (`...base`) or a computed key (`[name]: ...`), whose keys are known only when the config runs
  - the default export is not an object literal
  - the file has no `export default`
  - a key must move and a line of that object is shared with another, which also counts for the first key on the line of `{`
  - after the move, TypeScript would report a syntax error, for example because of a comma after a comment

The reason names the file, and the line where there is one. For a refusal inside a group it names the file and the group, with no line.

`--check` writes nothing to the file. With the keys in order it prints `the keys of the config are in order` and exits `0`. Otherwise it names the keys that move (the fewest whose move puts the rest in order) and the order they take, and exits `1`, for CI. Its two lines go to stderr, and `the order` lists the top-level keys. For a config whose keys are `name`, `packages`, `remove`, `rules`, `atlas`:

```text
$ bun node_modules/.bin/vulcan config format --check
2 key(s) out of order: rules, atlas; run `bun node_modules/.bin/vulcan config format`
the order: name, rules, packages, atlas, remove
```

`vulcan project doctor` notes the same as [`config-order`](/references/commands/doctor/project-checks#config-order).

A writing run that moved keys prints `moved <keys>; the order: <keys>`.

Exit codes: `0` formatted or already in order; `1` with `--check` when a key would move; `2` on bad input, no `.configs/vulcan.config.mts`, or a config whose keys cannot be ordered.

`config format` **writes** the file; `--check` only reports. An agent never runs the writing form (see the guards below).

## codemod

### config-groups

`vulcan config codemod config-groups` moves the keys of `.configs/vulcan.config.mts` into the seven groups (`project`, `agent`, `guard`, `board`, `knowledge`, `check`, `common`). It is the codemod `vulcan migrate apply` links for the move: `apply` runs `config codemod config-groups . --write` in the app. It reads the file as TypeScript text and never runs it. Review the diff before you commit.

| Option    | What it does                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------- |
| none      | Lists what it would write (`would write  .configs/vulcan.config.mts`) and writes nothing              |
| `--write` | Writes the files, and deletes the modules it folds in                                                 |
| `--split` | Writes one module per group under `.configs/vulcan/`, and a config that composes them (details below) |
| `--list`  | Names the codemods                                                                                    |
| `<dir>`   | The project folder; default `.`                                                                       |

It says there is nothing to do and exits `0` when:

- there is no config file
- the config has no key
- the file is already in groups and `--split` is not given

With `--split`:

- It writes one module per group under `.configs/vulcan/` (`project.mts`, `agent.mts`, ...) and a config that composes them.
- The modules of the old split (`claude.mts`, `doctor.mts`, `okf.mts`, `packages.mts`) are folded into the groups and deleted.
- An import a value uses is carried into the module one folder deeper.

With `--split`, the codemod finds a value through the config's imports: a named re-export (`export { packages } from './packages.mts'`) or `export * from './packages.mts'`, through more than one index. A chain of re-exports more than three deep is refused.

Without `--split`, the file stays one file.

- For each module under `.configs/vulcan/` that the config reaches through its imports and re-exports, its type becomes the group's (`VulcanConfig['claude']` is `VulcanConfig.AgentType['claude']`, `['doctor']` is `VulcanConfig.CheckType['doctor']`, `['okf']` is `VulcanConfig.KnowledgeType['okf']`, `['packages']` is `VulcanConfig.ProjectType['packages']`).
- The quoted remove paths are renamed to the group paths.

It refuses, with the reason and nothing written (exit `2`), with and without `--write`:

- a config with a spread or a computed key
- a key that is not a config key
- `doctor` with a `layout` key
- `knowledge` as a variable beside `okf` or `atlas`
- an object on one line that holds a comment
- a `project` that is not an object literal
- a result that would lose a comment or an import
- a name that the config imports or declares at the top level, when the result would use it without importing or declaring it
- a result that would have a syntax error
- with `--split`:
  - an import that no value uses
  - a statement besides the imports and `export default`
  - a module that is not under `.configs/vulcan/` (or is a link out of it)
  - a module that holds more than the type import and its one exported const (another export, a local name, a statement: the reason names the line)
  - an index (`index.mts`, or another file the run follows) with more than re-exports of what the run folds, with an `export * as`, or with two `export *` that give the same name from different modules
  - a group of a grouped file that is not an object literal
  - a `vulcan:apps` block without `const apps`
  - a chain of re-exports more than three deep
  - a `.configs/vulcan/<group>.mts` that is already there and is not what the run writes

A refusal and a note name the file, the line where there is one, and the kind of problem. They do not repeat the text of the config. When a note's line is not the one the file has after the run, the note says which text the line counts in.

A comment counts as kept when its words appear anywhere in the output. Its place is not checked.

What config-groups does not check:

- relative `import()`, import types, `require` and `import.meta` in a moved value
- an import with the same name as its group
- an import with no names (`import {} from`)
- a name hidden by a nested scope; a name inside a function that matches a top-level name can also be refused by mistake
- a comment inside an import that is copied into two modules

An object written on one line with `//` or `/*` inside a string is refused as if it held a comment: put each key on its own line.

With `--split`, the `vulcan:apps` block of a monorepo (markers and `apps`) moves to `.configs/vulcan/project.mts` as `export const apps`, and a group that reads `apps` imports it from there. A block without a `project` group to sit in is refused.

It deletes only the modules it folded, only under `.configs/vulcan/`.

There is no way back: the downgrade is to restore the earlier config from git. With `--reverse`, which `vulcan migrate apply` passes on a rollback, `config-groups` and `type-names` change nothing, print `not reversible: restore the config from git` and exit `2`, so `apply` lists the step as manual. Run `vulcan migrate apply --to <old version>` **before** you downgrade `@venizia/vulcan`: an older `config codemod` rejects `--reverse`.

### type-names

`vulcan config codemod type-names` renames the keys that said `kind`: `kind` is `type` and `presetKind` is `presetType` in every package entry of the config (an object with a `dir` and a `name`), and `kinds` is `types` in every acknowledgement of `check.doctor.privateValues.acknowledged` (an object with a `path` and a `reason`). It reads `.configs/vulcan.config.mts`, the modules of `.configs/vulcan/` and the `vulcan:apps` block. Run it once; a second run changes nothing. `--split` is for `config-groups` only.

### events-use

`vulcan config codemod events-use` changes `board.events.log` to `board.events.hooks.use`: `events: { log: true }` becomes `events: { hooks: { use: true } }`. It reads `.configs/vulcan.config.mts` and the modules of `.configs/vulcan/`, keeps the comments around each key and every other key as written (a comment inside the value of `log` goes), and changes nothing else. It writes nothing, and says which line and why, for a `board` or an `events` that is not an object written out in the file (a shorthand, an identifier or a spread), a computed key, a `log` that is not `true` or `false`, a file that has both `log` and `hooks`, a spread inside `events`, and a config still in the flat shape (run `config-groups` first). `--reverse` turns `hooks: { use: x }` back into `log: x`, and `vulcan migrate apply` passes it on a rollback. Run it once; a second run changes nothing.

### events-store

`vulcan config codemod events-store` deletes `board.events.maxFiles`, which is gone: the event log is one database whose rows go by `maxSize` and `maxAge`. It reads `.configs/vulcan.config.mts` and the modules of `.configs/vulcan/`, takes the key with its comma (and its line, when it stands alone), and keeps every other key and comment as written. It writes nothing, and says which line and why, for a `board` or an `events` that is not an object written out in the file. `--reverse` is refused: the value of a deleted key is not known. Run it once; a second run changes nothing.

### quantities

`vulcan config codemod quantities` rewrites the keys of `board.events` that hold a quantity with a unit as `{ value, unit }`: `maxSize: '50MB'` is `maxSize: { value: 50, unit: 'megabyte' }`, `maxAgeDays: 7` is `maxAge: { value: 7, unit: 'day' }`, and in each transport entry `timeoutMs: 10000` is `timeout: { value: 10, unit: 'second' }` (in milliseconds when it is not a whole number of seconds) and `rotate: { ms: 600000 }` is `rotate: { interval: { value: 10, unit: 'minute' } }`. It reads `.configs/vulcan.config.mts` and the modules of `.configs/vulcan/`, keeps every other key and comment as written, and names the line and the reason for a value that is not written out as a literal, with nothing of the file changed. `--reverse` is refused. Run it once; a second run changes nothing.

### rules-tree

`vulcan config codemod rules-tree` moves the project's own rules from the one file of tables, `.agents/rules.md`, into one file per rule, `.agents/rules/<group>/general/<ID>.md` (the group is the folder of the ID letter: `W` is `write`, `S` `security`, `P` `process`, `B` `build`, `C` `code`).

- Each file has the frontmatter `id`, `title`, `description`, `group`, `topic` and, when the row has a third cell, `enforcement`. The title and the description are the first sentence of the rule, cut at a word (60 and 160 characters). The rule text and the enforcement cell are kept as written.
- The "Must read first" row of `AGENTS.md` that names `.agents/rules.md` names `.agents/rules/` instead. `knowledge.okf.contents.files` needs no change: a listed file that is not there is skipped.
- Prose outside the rule tables moves into `.agents/rules/README.md` under `## Carried over from .agents/rules.md`. Dropped: the title (first non-comment heading), headings above a rules table, group index or contents block (stacked headings too), the rule table header, the group index table, the generated contents block and the template intro. Kept: every other heading one level deeper (H6 stays H6), non-rules tables, one blank line between blocks and fenced blocks as written.
- No link is rewritten in prose, rule text or enforcement. The command lists relative inline and reference-style links outside code spans and fenced blocks (`README.md` sits one folder deeper than `.agents/rules.md`, a rule file three) so you can fix them by hand; URLs, schemes, absolute paths and pure `#anchor` links are skipped, and HTML links are not scanned.
- It writes nothing, and names the line or path, for a row with a base ID (`V-...`), an ID whose letter has no group, an ID twice, a rule file that is there already or a rule with no text.
- `--reverse` rebuilds `.agents/rules.md` from the tree, one table per group, and deletes the rule files; rule rows keep their links as written. A group that mixes rules with and without an enforcement cell gets an empty cell for the ones without. `README.md` prose is not carried back.
- A project that has both layouts reads the tree. Run it once; a second run changes nothing.

### rule-ids

`vulcan config codemod rule-ids` rewrites the rule IDs that a rule lists as an alias (`V-W-02`) to the ID it goes by now (`V-W01-001`), as whole words: in the config files under `.configs/` (the keys of `rules`, `agent.digest.oftenDropped`, the `rule` of a guard command) and in the project's own rules, `.agents/rules/` and `.agents/rules.md`. Changelogs, migration files and test fixtures are outside those folders and are not read. The map is the aliases the shipped rules list, so a release whose rules list none changes nothing. `--reverse` puts the earlier IDs back; without `--write` it lists what it would write. `migrate apply` runs it when a release renumbers the rules.

### config-types

`vulcan config codemod config-types` renames the types a config imports from `@venizia/vulcan`:

| Earlier                                                                                            | Now                                                   |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `VulcanConfig` as the type of the whole file                                                       | `VulcanConfigType`                                    |
| `VulcanConfig.Project`, `.Agent`, `.Guard`, `.Board`, `.Knowledge`, `.Check`, `.Common`, `.Groups` | `VulcanConfig.ProjectType` and the others with `Type` |
| `TFlatConfig`                                                                                      | `TVulcanConfigInput`                                  |
| `TResolvedConfig`                                                                                  | `TVulcanConfigOutput`                                 |

- It reads `.configs/vulcan.config.mts`, the standard modules of `.configs/vulcan/` and every module under that folder they import. It reads no other file of the project: rename the names there by hand.
- The import changes with the names: `VulcanConfig` stays imported where a group type is read, and `VulcanConfigType` is imported where the file uses the type of the whole file. An alias (`VulcanConfig as C`) keeps working.
- It prints a note, and leaves that text as written, when:
  - a re-export of `VulcanConfig`, `TFlatConfig` or `TResolvedConfig` from `@venizia/vulcan` is in the file
  - a type is read through `import('@venizia/vulcan')` or through `import * as` of one of those names
  - it sees a group name it does not know
- It also prints a note, and changes nothing in that file, when:
  - a file exports the import again
  - a file imports the same name twice
  - a file declares one of the new names itself where a change would collide with it
  - a file reads a key of the flat shape (`VulcanConfig['claude']`): run `config-groups` first, which retypes it

Check each noted place by hand.

- Without `--write` it lists what it would write. With `--reverse` it renames in the other direction.
- `config-groups` writes the new names already.

**Agents do not run it.** The guards deny a `vulcan` command that writes the config or its modules: `config format` without `--check` and `config codemod ... --write`. The read-only forms stay allowed: `config format --check`, `config codemod` without `--write`, `--list`. The owner runs the writing forms.

## The merge

The old flat shape is refused when the config is loaded.

| Kind                                                           | Rule                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Object                                                         | merged key by key                                                               |
| Array listed below                                             | adds the later layer's items after the earlier layers' (details below)          |
| Any other array (`packages`, `agent.claude.settings.hooks`...) | replaced by the later layer, as a scalar                                        |
| Scalar                                                         | the later layer wins; the project file is always last                           |
| `remove`                                                       | `common.remove` of the project file takes items out of an array (details below) |

The "Array listed below" rule:

- It adds: the items of the later layer come after those of the earlier layers.
- An item the earlier layers already hold is not added again (a string), or replaces it in its place (an object of the same identity).
- Items are compared with the earlier layers only, so a layer that lists an item twice keeps both.
- An item is named by itself (a string) or by its `spec` (`presets`), its `name` (`knowledge.atlas.sources`) or its `path` and its sorted `types` (`check.doctor.privateValues.acknowledged`, written `path|type,type`).

The `remove` rule:

- `common.remove` of the project file, such as `common: { remove: { 'knowledge.atlas.sources': ['vulcan'] } }`, takes items out of an array after all layers are in, wherever they came from.
- The keys are the arrays shipped defaults can add to, by their group path: `agent.claude.settings.permissions.allow`, `agent.claude.settings.permissions.ask`, `agent.claude.settings.permissions.deny`, `project.presets`, `knowledge.atlas.sources`, `agent.digest.oftenDropped` and `check.doctor.privateValues.acknowledged`.

## Where the shipped layers are

- `base/defaults.config.json` in the package: what suits any project.
- `base/packs/<name>.config.json`: what suits the stack of that rule pack.

Both are written in the groups. A shipped layer may set only `project.presets`, `agent.claude`, `agent.digest`, `guard`, `check` and `knowledge` without `okf`: a project's own facts (its name, layout, packages, agents, owner, packs, board, theme) are not defaults, and a shipped file that sets one is refused with its group path.

- Only a plain object (a literal or JSON) is merged into; a key named `__proto__` stays a key, which the schema refuses.
- Every value is checked by the schema of the project config.
- A layer that is not valid stops the command that loads the config and is named by its own file (`base/packs/<name>.config.json`) with the problem: reinstall the package, do not upgrade.

## What the shipped layers hold

| Layer                            | Holds                                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------------- |
| `base/defaults.config.json`      | The read-only allow list for Claude Code and its denies, digest rule ids, one acknowledgement |
| `base/packs/venizia.config.json` | The stack's presets, atlas sources, script allow lines and two deny settings                  |

`base/defaults.config.json` holds:

- the allow list for Claude Code of commands that only read (42 lines: 28 commands and 14 git read subcommands)
- 14 companion denies for flags of those commands that write a file or run a program the repository names (`date -s`, `rg --pre`, `git ... --output`, `git cat-file --filters`...)
- the 12 rule ids the session digest repeats (`agent.digest.oftenDropped`)
- one standing acknowledgement, `**/Dockerfile*` with `types: ['machine-path']` (paths inside a container, under `/home`)

`base/packs/venizia.config.json` holds:

- the presets `ignis` and `ardor`
- the atlas sources `ignis`, `ardor` and `vulcan`
- five allow lines that run the stack's project scripts: `bun run typecheck`, `bun run test`, `bun run lint`, `bun test`, `bun check`
- `guard.outside: 'deny'` (a write outside the project is refused, not asked about)
- `check.commit.message.agent.signature: 'deny'` (no agent signature in a commit message)

The project file overrides both.

The base denies no git write: a project that wants that picks the `read-only` choice of rule `V-W02-001`, or lists its own denies. What these lists do not cover, stated so no one relies on them:

- An allow rule matches the command line as written. A flag glued to its value (`-ofile`), a short flag inside a group (`-uz`), an environment prefix (`GIT_EXTERNAL_DIFF=./x git diff`), quoting and a shell redirect (`jq ... > file`) are not matched by a pattern. Whether Claude Code's own matcher splits an environment prefix or quoting is **not verified** here.
- What stands behind them are the write guards (`guard-outside`, `guard-writes`, the protected files): they refuse a redirect or a known write form that targets a file outside the project or a protected one. They do not read every flag of every command, and a flag glued to its value is not among the forms they know.
- The `--ext-diff` and `--textconv` denies of the git commands are a second line, not the control: `diff.external` and a textconv filter apply from the repository's own git config whether or not the flag is on the command line, so the real control is the config of the repository you open.
- `git *--output*` is one deny for every git read subcommand (it also refuses any git command that merely contains the text, such as a commit message that names the flag: reword the message): `git log`, `diff`, `show`, `rev-list` and `blame` all create or truncate the file `--output` names. Setting the clock with `date -s` needs root; a grouped form (`date -us`) is not matched, and widening the pattern would refuse `date -u +%s`.
- The coreutils of some systems (uutils) accept a unique prefix of a long option, so a pattern for a long flag may be sidestepped on them; ripgrep and the git read subcommands reject prefixes, which the patterns rely on. Reads of `/proc/<pid>/environ` and `jq env` can show environment values; restricting which paths a command reads is out of scope for an allow list.
- The `rg --pre` and `--hostname-bin` denies stop a program being named on the command line (ripgrep does not accept a prefix of those flags).

To take a shipped line out:

- use `common: { remove: ... }`, described under The merge, with the array `agent.claude.settings.permissions.allow` to take a shipped allow line out
- the same `remove` works on the `ask` array (`agent.claude.settings.permissions.ask`) and on the `deny` array (`agent.claude.settings.permissions.deny`) too, for a shipped deny that refuses a command your own allow line used to permit

`vulcan config effective` shows what is in, and `--diff` which of your lines repeat it.

## See also

- [Configuration](/references/configuration/): every key.
