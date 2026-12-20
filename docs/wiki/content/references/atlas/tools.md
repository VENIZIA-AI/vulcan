---
title: atlas tools
description: Arguments, schemas, and return formats for the seven atlas MCP tools.
---

# atlas tools

atlas serves seven tools over newline-delimited JSON-RPC 2.0 stdio. Run `bun node_modules/.bin/vulcan atlas tools` to print their declarations without an MCP client.

| Tool | Required | Purpose |
|---|---|---|
| `search` | `query` | Search wiki, changelog, and knowledge bundle chunks |
| `get` | `id` | Read one chunk or a whole document |
| `symbol` | `name` | Locate an exported TypeScript symbol and its declaration |
| `version` | None | Compare installed `@venizia/*` packages against the release table |
| `changes` | None | List changelog entries between two versions or two dates |
| `migrate` | `to` | Plan an upgrade or rollback for installed packages (read-only) |
| `presets` | None | Return preset, folder, and exact `vulcan package add` command |

## Ids

Citations use `<corpus>:<path>#<anchor>`. Corpus prefixes are `wiki`, `changelog` (dated stem without `.md`, or version folder name), and `okf` (note: pass `knowledge` as the `corpus` filter in `search`, or `all`).

| Id | Points at |
|---|---|
| `wiki:guides/core-concepts/components-guide.md#step-4-create-the-controller` | One step of a wiki guide |
| `okf:overview/design-decisions.md#decorator-based-dependency-injection` | One section of a knowledge concept |
| `changelog:2026-09-02-bundle-safe-helpers#what-changed` | One section of a changelog entry |
| `okf:process/release-publish.md#steps` | One section of a process page |

Omitting `#<anchor>` reads the whole document in order. When a body exceeds `maxChars`, `get` returns a base64 `next` cursor; pass it as `cursor` for the next slice.

## search

| Option | Type | Default | Meaning |
|---|---|---|---|
| `query` | String | required | Query string (min 2 chars) |
| `corpus` | String | `'all'` | `'all'`, `'wiki'`, `'changelog'`, or `'knowledge'` |
| `source` | String | None | Restrict hits to one source |
| `limit` | Number | `10` | Max hits (`1` to `50`) |
| `offset` | Number | `0` | Non-negative starting offset |

```json
{
  "total": 1,
  "returned": 1,
  "hits": [
    {
      "id": "okf:overview/what-is-demo-app.md#",
      "corpus": "knowledge",
      "title": "What demo-app is",
      "headingPath": "What demo-app is",
      "anchor": "",
      "score": -0.9779894330587897,
      "snippet": "# What demo-app is\n\ndemo-app turns an order into an invoice ... ",
      "source": "demo-app"
    }
  ]
}
```

- `score` compares hits inside one source only. Lower is better.
- With several sources, hits take turns round-robin, with your project's own source first.
- When `query` matches one exported identifier exactly, the reply also includes a brief `symbol` record.
- Replies cap at 2,000 characters and always keep at least one hit. Pass `nextOffset` as `offset` for the next page.
- A `query` under 2 characters returns error `-32602`.

## get

| Option | Type | Default | Meaning |
|---|---|---|---|
| `id` | String | required | Chunk or whole-document ID |
| `source` | String | None | Disambiguates when multiple sources share an ID |
| `maxChars` | Number | `8000` | Max Unicode code points (`500` to `50000`) |
| `cursor` | String | None | Base64 offset from a prior response |

Replies with `id`, `title`, `headingPath`, `body`, optional `next` cursor, and `source` (always present on chunk reads; on whole-doc reads only when passed). Unknown IDs return `-32602` (`unknown id; ids come from search`); invalid cursors return `-32602` (`invalid cursor`).

## symbol

| Option | Type | Default | Meaning |
|---|---|---|---|
| `name` | String | required | Exported symbol name |
| `package` | String | None | Package name or alias to disambiguate |

A single match returns a flat record (here `name: "OfficialPresets"`; `docs` is cut to one id and the declaration to its method):

```json
{
  "source": "vulcan",
  "name": "OfficialPresets",
  "package": "@venizia/vulcan-atlas",
  "subpath": ".",
  "specifier": "@venizia/vulcan-atlas",
  "category": "class",
  "file": "packages/atlas/src/tools/common/official-presets.ts",
  "line": 35,
  "signature": "class OfficialPresets",
  "docs": [
    "changelog:0.4.9#atlas-exports-in-classes"
  ],
  "declaration": "export declare class OfficialPresets {\n    static idOf(opts: {\n        spec: string;\n    }): string;\n}"
}
```

- `source` names the source that holds the symbol.
- `docs` holds up to 5 chunk IDs documenting the symbol.
- `origin` gives `version` for a remote source, plus `installedAt` when read from an installed copy rather than the newest npm release.
- `external: true` marks a third-party re-export whose `file` sits inside `node_modules`.
- `declaration` holds the built `.d.ts` text up to 10,000 characters. `truncated: true` means part was left out.
- `declarationOf` points to an earlier match that shares the same declaration.
- Replies cap at 2,000 characters before declarations, dropping `docs` first and then trailing matches.
- Multiple matches return `matches: [...]`. An unknown name returns `matches: []` and up to 5 `closest` names.
- Empty `name` or a missing symbol table returns `-32602`. Remote sources reload when the installed version changes; run `vulcan atlas status` if `origin` looks old.

## version

Optional `cwd` (default: current directory). Reads root and monorepo app `package.json` files and replies with `installed` (map to version or `null`), `snapshot` (newest versions in release table), and `behind` (array of `{ package, installed, newest }`). Missing `package.json` returns `{"installed": {}}`.

## changes

| Option | Type | Default | Meaning |
|---|---|---|---|
| `package` | String | None | Package name or alias (omitted: date window across all packages) |
| `from` | String | Earlier release/date | Start version or `YYYY-MM-DD` date (exclusive for dates) |
| `to` | String | Newest release/date | End version or `YYYY-MM-DD` date (inclusive for dates) |
| `offset` | Integer | `0` | Page start in newest-first order (`nextOffset` from previous call) |

With `package`, `from` and `to` must be recorded versions. Without `package`, they must be `YYYY-MM-DD` dates.

| Field | Meaning |
|---|---|
| `package` | Package name, or `null` for a date window. |
| `from` / `to` | Start (exclusive for dates) and end (inclusive for dates) of the window. |
| `entries` | Changelog entries with `id`, `date`, `title`, `badge`, `packages`, and optional `migration`. |
| `nextOffset` | Offset to pass for the next page when `truncated` is `true`. |

Replies cap at 2,000 characters and always keep at least one entry. `Breaking` is normalized to `Breaking Change`. Errors (`-32602`): unknown package, unknown version, version passed without package, or a declared package with no recorded release.

## migrate

Plans an upgrade or rollback without editing files.

| Option | Type | Default | Meaning |
|---|---|---|---|
| `to` | String | required | Version, `latest` (newest stable), or `next` (newest overall) |
| `package` | String | All served installed packages | Package to move (required when `to` or `from` is a version) |
| `from` | String | Installed version | Starting version |
| `app` | String | Server working directory | App directory to scan |

Top-level reply fields:

| Field | Meaning |
|---|---|
| `plans` | One migration plan per served installed package. |
| `skipped` | Installed packages the release table cannot place, with reason. |
| `unserved` | Installed packages no atlas source serves. |
| `notServed` | Sources still indexing, failed, or stale. `apply` refuses unless `--force`. |

Each plan holds:

| Field | Meaning |
|---|---|
| `direction` | `upgrade`, `downgrade`, or `none`. |
| `apply` | `vulcan migrate apply` command to run linked codemods, when present. |
| `entries` | Number of changelog entries in the window. `0` proves nothing. |
| `note` | Warning, such as `latest` being older than an installed prerelease. |
| `steps` | Ordered migration steps with `change`, `codemod`, and `touches` (`name`, `re-export`, or `module`). |
| `unstructured` | Breaking entries with no `migration` block. Read each with `get`. |
| `behind` | Set when npm has a newer release than atlas. `apply` refuses unless `--force`. |
| `unreadable` | App files that could not be read. |

### What the scan reads

Reads static imports, re-exports, `export *`, and string `import()` in `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs` (skipping `node_modules`, `dist`, `build`, `coverage`, dot-folders). Does **not** scan `require()` or destructured namespaces; matches by name without types (locals can shadow imports). Empty `touches` does not prove safety.

## presets

Returns the preset, target folder, and exact `vulcan package add` command from the manifest (recorded `inProject: true` entries first, then official `ignis` and `ardor` as `inProject: false`). Always call before writing files for a new app or package.

| Option | Type | Default | Meaning |
|---|---|---|---|
| `type` | String | `app` | `app`, `lib`, or `shared` |
| `name` | String | `<name>` | Lowercase letters, digits, and `-` |
| `side` | `backend` or `frontend` | Both | Narrows `app` entries |

Entry fields: `preset`, `summary`, `folder` (`null` if missing or multiple; then `folders` is listed and the command holds a placeholder), `command` (frontend ends with `--api <backend app> | --no-api`), `inProject`, plus `side` for `type: "app"`. If no preset matches or `type` is unsupported, `presets` is empty and `note` tells you to ask the user instead of hand-writing `package.json`, `tsconfig`, or scripts.

## Using the tools from a client

All logs go to stderr; replies are JSON text in `result.content[0].text`. Tool and argument errors use JSON-RPC code `-32602`. atlas speaks MCP protocol `2025-06-18` only; repository mode reports server name `<project>-atlas`.

## Errors

| Tool | Condition | Message or behavior |
|---|---|---|
| `search` | Unknown `source` | `unknown source 'x'; known sources: a, b` |
| `get` | ID in multiple sources | `id '...' is in more than one source (a, b) - pass source` |
| `version`, `changes` | No matching release tags | `no releases: no tag matches <pattern> in this ref's history` |
| `version`, `changes` | Remote fetched without git | `no release history: <name> was fetched without git` |
| `version` | Unparseable manifest | `unreadable package.json: <file path>` |
| `version` | Missing `package.json` | Answers `{"installed": {}}` |

## See also

- [atlas](/references/atlas/)
- [sources](/references/atlas/sources)
