---
title: atlas tools
description: Arguments, schemas, and return formats for the seven atlas MCP tools.
---

# atlas tools

atlas speaks MCP protocol `2025-06-18` over newline-delimited JSON-RPC 2.0 stdio (server name `<project>-atlas`). Logs go to stderr; replies are JSON text in `result.content[0].text`. Invalid tool arguments return code `-32602`.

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

Citations use `<corpus>:<path>#<anchor>`. Corpus prefixes are `wiki`, `changelog` (dated stem without `.md`, or version folder name), and `okf` (pass `knowledge` as the `corpus` filter in `search`).
Example: `wiki:guides/core-concepts/components-guide.md#step-4-create-the-controller`.
Omitting `#<anchor>` reads the whole document.

## search

| Option | Type | Default | Meaning |
|---|---|---|---|
| `query` | String | required | Query string (min `2` chars; shorter returns `-32602`) |
| `corpus` | String | `'all'` | `'all'`, `'wiki'`, `'changelog'`, or `'knowledge'` |
| `source` | String | None | Restrict hits to one source |
| `limit` | Number | `10` | Max hits (`1` to `50`) |
| `offset` | Number | `0` | Non-negative starting offset |

- Lower `score` is better; scores compare only within one source.
- Multiple sources interleave round-robin, your project first.
- An exact exported identifier match includes a brief `symbol` record.
- Replies cap at `2,000` characters while keeping at least one hit; pass `nextOffset` as `offset` for the next page.
- Unknown `source` returns `unknown source 'x'; known sources: ...`.

## get

| Option | Type | Default | Meaning |
|---|---|---|---|
| `id` | String | required | Chunk or whole-document ID |
| `source` | String | None | Required when multiple sources share an ID |
| `maxChars` | Number | `8000` | Max Unicode code points (`500` to `50000`) |
| `cursor` | String | None | Base64 `next` cursor from a prior response |

Returns `id`, `title`, `headingPath`, `body`, optional `next`, and `source` (always on chunk reads; on whole-doc reads only when passed).
Errors (`-32602`): unknown ID (`unknown id; ids come from search`), invalid cursor (`invalid cursor`), or ambiguous ID without `source`.

## symbol

| Option | Type | Default | Meaning |
|---|---|---|---|
| `name` | String | required | Exported symbol name |
| `package` | String | None | Package name or alias to disambiguate |

A single match returns a flat record with `source`, `name`, `package`, `subpath`, `specifier`, `category`, `file`, `line`, `signature` (max `300` chars), `docs` (up to `5` chunk IDs), and `declaration` (built `.d.ts` up to `10,000` chars; `truncated: true` if cut).

- Multiple matches return `{ matches: [...] }`, reusing identical declarations via `declarationOf`.
- Unknown names are not errors: they return `{ name, matches: [], closest }` with up to `5` suggestions.
- `origin` gives `version` for a remote source (plus `installedAt` when read from an installed copy rather than npm).
- `external: true` marks a third-party re-export whose `file` sits inside `node_modules`.
- Look up namespaces by the namespace name, not a member name.
- Replies cap at `2,000` characters before declarations (`docs` dropped first, then trailing matches). Empty `name` or a missing symbol table returns `-32602`.

## version

Accepts optional `cwd` (string). Returns `installed`, `snapshot`, and `behind` (`{ package, installed, newest }`), comparing installed `@venizia/*` packages against the release table and reporting how each remote source was pinned (see [Which version of the docs](/references/atlas/sources#which-version-of-the-docs)).
A missing `package.json` returns `{"installed": {}}`; an unparseable one returns `unreadable package.json: <file path>`.

## changes

| Option | Type | Default | Meaning |
|---|---|---|---|
| `package` | String | None | Package name or alias (omitted: date window across all packages) |
| `from` | String | Earlier release/date | Start version or `YYYY-MM-DD` (exclusive for dates) |
| `to` | String | Newest release/date | End version or `YYYY-MM-DD` (inclusive for dates) |
| `offset` | Integer | `0` | Page start, newest first (`nextOffset` from previous call) |

With `package`, `from` and `to` must be recorded versions; without it, they must be `YYYY-MM-DD` dates.
Replies cap at `2,000` characters while keeping at least one entry, returning `package`, `from`, `to`, `entries` (`id`, `date`, `title`, `badge`, `packages`, optional `migration`), and `nextOffset` when truncated.
`Breaking` normalizes to `Breaking Change`.
Errors (`-32602`): unknown package, unknown version, version passed without `package`, or declared package with no recorded release.

## migrate

Plans an upgrade or rollback without editing files.

| Option | Type | Default | Meaning |
|---|---|---|---|
| `to` | String | required | Version, `latest` (newest stable), or `next` (newest overall) |
| `package` | String | All served installed packages | Required when `to` or `from` is a version |
| `from` | String | Installed version | Starting version |
| `app` | String | Server working directory | App directory to scan |

Top-level reply holds `plans`, `skipped`, `unserved`, and `notServed` (`apply` refuses when `notServed` is present unless `--force`).
Each plan holds `direction` (`upgrade`, `downgrade`, `none`), `apply`, `entries` (`0` proves nothing), `note`, `steps` (`change`, `codemod`, `touches` with `name`/`re-export`/`module`), `unstructured` (breaking entries lacking a `migration` block), `behind` (npm newer than atlas; `apply` refuses unless `--force`), and `unreadable`.

The scanner reads static imports, re-exports, `export *`, and string `import()` in `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs` (skipping `node_modules`, `dist`, `build`, `coverage`, dot-folders).
It ignores `require()` and destructured namespaces, and matches by name without types (locals can shadow imports). Empty `touches` does not prove safety.

## presets

Returns the preset, target folder, and exact `vulcan package add` command from the manifest (recorded `inProject: true` first, then official `ignis` and `ardor` as `inProject: false`). Call it before creating any new app or package.

| Option | Type | Default | Meaning |
|---|---|---|---|
| `type` | String | `'app'` | `'app'`, `'lib'`, or `'shared'` |
| `name` | String | `'<name>'` | Lowercase letters, digits, and `-` |
| `side` | String | Both | `'backend'` or `'frontend'` (narrows `type: 'app'`) |

Each entry holds `preset`, `summary`, `folder` (`null` with `folders` list when missing or multiple), `command` (frontend ends with `--api <backend app> | --no-api`), `inProject`, and `side` for apps.
If `presets` is empty, follow `note` and ask the user instead of hand-writing `package.json`, `tsconfig`, or scripts.

## See also

- [atlas](/references/atlas/)
- [atlas sources](/references/atlas/sources)
