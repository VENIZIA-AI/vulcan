---
title: vulcan check layout
description: List the file names with a plural role, the folders that mix subfolders and loose files, and the long source files of a project, and adopt the ones it has with a baseline.
---

# vulcan check layout

This page shows you how to run the layout check and how to read its report. It also shows how to start using the check when your project already has findings you do not plan to fix right now.

`vulcan check layout` reads the source files that git tracks in the package and layout folders of the project. It lists what it finds. One finding is a single file or folder that breaks one rule of the check. Run the check to see how your files are laid out. Also run it when `vulcan project doctor` reports the `file-layout` warning. The doctor runs this same check.

## Synopsis

```text
vulcan check layout [--write-baseline | --prune-baseline]
```

Run it from the project root: it reads the files git tracks in the folder it runs in, using the same read-only git query as the hooks.

```bash
bun node_modules/.bin/vulcan check layout
```

## Output

Each finding is one line on stderr, then a summary line. Each finding line has the level (`warning` or `info`), the rule name in brackets, the path, and the message. The summary counts the new findings, the ones in the baseline, and the stale baseline entries:

```text
$ bun node_modules/.bin/vulcan check layout
  warning [plural-suffix] src/user.helpers.ts: the role "helpers" is plural: name the file user.helper.ts
  warning [mixed-folder] src: 3 subfolders beside 2 loose file(s) (main.ts, util.ts): move the files into a subfolder; only index.ts or index.tsx stays beside subfolders
  info [long-file] src/db/schema.ts: 812 lines, over check.layout.maxLines (600): split it by concern (in the baseline)
vulcan check layout: 2 new, 1 in the baseline, 0 stale baseline entries
```

Two findings are new, so they come out as `warning`. The third is already in the project's baseline, so it comes out as `info`.

## What it reads

The check looks inside two sets of folders, called the source roots.

- **The source roots.**
  - The path of every package of `packages` that is not retired.
  - Every `backend`, `frontend` and `shared` folder of `layout` (never `other`).
  - A config that names neither falls back to every outermost folder named `src`.
- **The source files.** A tracked file under a root that ends in `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` or `.cjs`. Tests are source files too, with no length limit. The content of a symbolic link is not read, so it gets no `long-file` finding; its name is still checked and counted.

## The rules

| Rule | A finding | What to do |
|---|---|---|
| `plural-suffix` | A file name has a plural role part, like `user.helpers.ts` or `order.services.test.ts` | Use the singular the message gives, like `user.helper.ts` |
| `mixed-folder` | A folder holds subfolders with loose source files beside them | Move the loose files into a subfolder |
| `utility-name` | A source file is named `utility`, `utilities`, `util` or `utils` (`utils.ts`), has one of them as its role part (`record.util.ts`), or sits in a folder of that name, in any case, once per file | Name the class for what it is (V-C01-001), or add the finding to the baseline |
| `acronym-name` | A source file exports a name that spells an acronym in mixed case (`HttpSender`, `JsonValue`, `IApiPart`); the acronyms are API, GRPC, HTTP, IPC, JSON, SQL, UID and URL, once per file, not in a test | Spell the acronym in upper case (`HTTPSender`, V-C08-001), or add the finding to the baseline |
| `long-file` | A source file is over the line limit | Split it by concern |

### Mixed folder

- The folder sits under a root. The root itself counts too.
- It holds at least `check.layout.minSubfolders` subfolders (3).
- A loose source file other than `index.ts` or `index.tsx` sits beside those subfolders.
- A subfolder is any folder with a tracked file, `__tests__` included.

### Long file

- The file has more lines than `check.layout.maxLines` (600).
- It is not generated.
- It is not a test. A test sits under a `__tests__` folder, or is named `*.test.*` or `*.spec.*`.

### Plural

- The role is every part between the stem and the extension. The stem (`constants.ts`) is not read.
- A role word of one or two letters is not a plural.
- A longer role word is plural when it ends in `s` and is not on the list of words that only look plural.
- That list is `access`, `alias`, `analysis`, `canvas`, `class`, `css`, `process`, `status`, `stories`, plus the project's `check.layout.pluralAllow`.
- The singular drops the `s`, turns `ies` into `y`, and knows `aliases`, `analyses`, `classes`, `indices`, `processes` and `statuses`.

### Generated

- The opening comment lines say `generated` or `do not edit`, in any case. These are the first 10 lines, up to the first line that is not a comment.
- Or the path of the file matches a glob of `check.layout.generated`.
- Words in code do not count, like `import ... from './generated-block.ts'`.

## Configuration

You can change the limits of the check in `check.layout` in `.configs/vulcan.config.mts`; every field has a default:

| Field | Default | What it does |
|---|---|---|
| `maxLines` | `600` | A source file with more lines is a `long-file` finding; a test file is not counted |
| `minSubfolders` | `3` | A folder with at least this many subfolders may keep no loose source file but its index |
| `pluralAllow` | `[]` | Role words that end in s and are not plurals, added to the shipped list |
| `generated` | `[]` | Globs relative to the root of generated files, which `long-file` skips |

```ts
export default {
  check: {
    layout: { maxLines: 800, pluralAllow: ['news'], generated: ['src/generated/**'] },
  },
} satisfies VulcanConfigType;
```

## The baseline

Your project may already have findings you cannot fix right away. The baseline lists the findings your project has decided to keep. Record them there, and you can adopt the check now instead of fixing everything first.

`vulcan check layout --write-baseline` writes every finding into `.configs/vulcan/layout/baseline.json`, a JSON list of `{ "rule", "path" }` sorted by path, and exits `0`. It prints `wrote <n> finding(s) to .configs/vulcan/layout/baseline.json` on stdout, where `<n>` is the number of findings it wrote. Commit the file.

From then on, a finding the baseline holds is `info`, and a new one is a `warning`. An entry that no longer matches a finding is listed as stale. After a rename or a split, run `vulcan check layout --prune-baseline`: it drops the stale entries from the file, adds none, and then lists the findings as a plain run does, so a new finding stays a `warning` and still exits `1`. It prints `pruned 2 stale entries from .configs/vulcan/layout/baseline.json, 5 kept` (`entry` for one) on stdout, or `nothing to prune in <file>` and writes nothing when no entry is stale. `--write-baseline` also drops them, but accepts every current finding as well.

A baseline whose entries are not `{ rule, path }` with a known rule stops the check and is named.

The guards protect `.configs/vulcan/**`. The baseline file sits inside that folder.

If your project used an earlier 0.5.0 prerelease, its baseline may still sit at `.configs/layout-baseline.json`. That path is not read: while a file is there the check stops, and names the command that moves it:

```sh
mkdir -p .configs/vulcan/layout && mv .configs/layout-baseline.json .configs/vulcan/layout/baseline.json
```

## Exit codes

- `0`:
  - Each finding on its own is either in the baseline or a `long-file` one, so the two kinds can be mixed. A `long-file` finding is printed as a warning and never fails the command.
  - Or `--write-baseline` wrote the baseline.
  - A stale entry never changes the exit code, and neither does `--prune-baseline` that removed it.
- `1`:
  - At least one `plural-suffix`, `mixed-folder` or `utility-name` finding the baseline does not hold.
  - Or the check cannot run:
    - The config cannot be loaded.
    - The baseline is not valid.
    - The folder is not in a git work tree.
    - `git ls-files` gave no listing (git failed, took over 5 s, or listed over 256 MB).
- `2`: The arguments are not `check` with at most one of `--write-baseline` and `--prune-baseline`.

## See also

- [`vulcan project doctor`](/references/commands/doctor/repo-hygiene-checks#file-layout): the `file-layout` warning.
- [Configuration](/references/configuration/check#check-layout): `check.layout`.
