---
title: atlas
description: Reference for atlas CLI commands, MCP server setup, and manifest requirements.
---

# atlas

atlas is the MCP search server and project-memory tool shipped with VULCAN.
It runs as `vulcan atlas <command>`.
Use atlas to search documentation, read sections, look up exported symbols, and inspect releases.

To see the tools the server offers, run `atlas tools`; to fetch the external sources, run `atlas pull`:

```text
$ bun node_modules/.bin/vulcan atlas tools
$ bun node_modules/.bin/vulcan atlas pull
```

| Command | What it does |
|---|---|
| `mcp` | Serves the project over stdio (default when started by a client) |
| `tools` | Prints the tools the server offers, one per line |
| `pull` | Fetches every external source, or one named source |
| `status` | Shows the declared sources, what the last run recorded and which package copies atlas reads ([Pull](#pull)) |
| `index --out <dir>` | Builds and signs the index of HEAD into `<dir>` |
| `index keygen` | Writes the key pair for the index |
| `index publish` | What the CI action runs |
| `surface gen\|check` | Writes or checks `.agents/knowledge/reference/public-surface.md` from built `.d.ts` files |
| `api gen\|check` | Writes or checks one API reference page for each package entry under the wiki, from the built `.d.ts` files |
| `symbols` | Prints what the `symbol` tool reads from built `.d.ts` declaration files |
| `releases` | Prints what the `version` and `changes` tools read from the git tags of this project |
| `changelogs check` | Checks changelog `migration:` blocks; `--history --base <ref>` adds git checks ([Changelogs](#changelogs)) |
| `changelogs notes --version <X.Y.Z>` | Prints a version folder's notes; `--migration` prints the path of its `migration.yaml` when it has migration blocks |
| `migrate plan\|apply` | Plans what an app must change to move a package between two releases, or runs the plan's codemods |
| `help` | Prints the usage line and exits with code 0 |

The full usage line of the CLI is:

```text
$ bun node_modules/.bin/vulcan atlas help
usage: vulcan-atlas [mcp] [--root <dir>] [--source <owner/repo>@<ref>]... [--cache-dir <dir>] | pull [--source <name>] [--cache-dir <dir>] [--no-prebuilt] [--warm] | index --out <dir> [--key-env <name>] [--repo <owner/name>] [--root <dir>] | index keygen | index publish [--key-env <name>] | tools [--root <dir>] | status [--root <dir>] | <surface|api|symbols|releases|changelogs check|changelogs notes> | migrate plan [--package <name>] [--from <version>] --to <version|latest|next> [--app <dir>] [--format md|json] [--verbose] [--root <dir>] [--source <owner/repo>@<ref>]... [--cache-dir <dir>] [--no-prebuilt] | migrate apply [--package <name>] [--from <version>] --to <version|latest|next> [--app <dir>] [--force] | help
```

`mcp` takes `--cache-dir <dir>`, which says where atlas keeps what it fetches. `pull --warm` fetches and indexes only what the cache lacks; `pull --no-prebuilt` builds every source here instead of downloading its prebuilt index. The sources in `knowledge.atlas.sources` are not included in what `releases` prints. For `migrate`, see [`migrate`](/references/atlas/tools#migrate).

## Starting the server

To register atlas with an MCP client, add the `atlas` server entry to `.mcp.json`:

```json
{
  "mcpServers": {
    "atlas": {
      "command": "bun",
      "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."]
    }
  }
}
```

### A cold start answers at once

The server answers `initialize` and `tools/list` as soon as it starts, whether or not any source is cached. The project itself is read first. Each remote source is fetched and indexed in the background, in a child process of its own.

- **A source joins as it is ready.** At most as many are built at once as there are cores, fewer when free memory is short.
- **A source is served from its last good index at once.**
  - The server records each source it built in `.agents/local/cache/atlas/status.json`.
  - On the next start it answers from that index immediately and checks the remote in a child process.
  - When the child finishes, the fresh index replaces the old one in place.
  - A source with a recorded index is therefore never "still being indexed" for the calls that wait.
  - A remote that is down keeps the last good index.
  - The failure is recorded and named in the notice, not reported as unserved.
  - The older index is served only while a fresh start would serve the same thing: the same source, a complete set of this atlas's index format and, for docs pinned to the installed version, the tag the installed packages decide now.
  - After an upgrade of a package or of atlas the source builds from nothing.
  - `migrate` and `tools` always wait for the fresh build.
- **A call waits, then says what it left out.**
  - A `search`, `get`, `symbol`, `version`, `changes` or `migrate` call waits up to 20 seconds for the sources still being indexed, then answers from the ones that are ready.
  - A call that names a `source` waits only for that one.
  - The answer carries `notServed`:
    - It says how many sources are ready (`ready: { count, total }`, the project counted on both sides).
    - It gives, for each source that is building, the time spent and the time a build usually takes (`building`: `elapsed` and `expected`, each `{ value, unit }` in seconds).
    - It names the ones served from an older commit or tag while they refresh, or that could not be refreshed (`stale`).
    - It lists the ones that failed with the reason, what the answer covers, and `retryIn` (`{ value, unit }` in seconds: the time left by the usual duration, 30 when none was recorded, never under 5).
  - A source that failed never stops the others or the server.
  - An error from a call names it too.
  - `presets` needs no source and never waits.
- **`instructions` is a snapshot.**
  - It lists a source that is still being indexed as `INDEXING`.
  - A client reads it once, so rely on `notServed` in the answers.
- **Run `vulcan atlas status` and `vulcan project doctor`.**
  - `status` prints what the last server run recorded for each source (state, seconds, the usual build time, the last error).
  - `status` exits 1 when a source was never served or has been building for over ten minutes in a server that still runs (a build left by a closed session is not hung).
  - `vulcan project doctor` warns about those and about a failed refresh.
  - A server started with `--cache-dir` leaves `.agents/local/atlas-cache-base` so both find its record.
- **The settings are environment variables.**
  - `VULCAN_ATLAS_CALL_WAIT_SECONDS` sets how long a call waits (default `20`).
  - `VULCAN_ATLAS_INDEX_JOBS` sets how many sources are built at once.
  - `VULCAN_ATLAS_INDEX_TIMEOUT_SECONDS` is `600` by default; a source that takes longer is stopped and reported as failed.

### Options

| Option | Type | Default | Meaning |
|---|---|---|---|
| `--root <dir>` | Path | Working directory | Root directory of the project to serve |
| `--source <owner/repo>@<ref>` | String | None | External repository source to fetch and serve |
| `--cache-dir <dir>` | Path | `.agents/local/cache` under the root | Where atlas keeps what it fetches |
| `--no-prebuilt` | Flag | Off | Never download a prebuilt index; build every source here |

With `--no-prebuilt`, every source's index is built here (see [the prebuilt index](/references/atlas/sources#prebuilt-index)).

To ensure atlas finds `.agents/atlas.manifest.json`, pin `--root .` in `.mcp.json`. A project that publishes nothing has no descriptor: atlas reads its own project from `.agents/local/vulcan.manifest.json` then.
Without `--root`, atlas uses the current working directory of the launching process.
If an editor starts in a subdirectory, atlas fails to locate the project manifest.

Pass `--source <owner/repo>@<ref>` to serve external documentation alongside your project.
Without `@<ref>`, `--source` uses `develop`.
Git URLs are accepted in place of `owner/repo`.
atlas performs a git partial clone and sparse checkout under `.agents/local/cache/atlas/v1/` in the project (gitignored).
`--cache-dir <dir>` puts the cache in another directory (a relative path is taken from the project root, which is the working directory unless `--root` is given); outside a project it defaults to the root directory's `.agents/local/cache/`.

### Terminal versus client execution

The usage shortcut applies only with no arguments at all and stdin a TTY.
Running `vulcan atlas` with no arguments prints usage and exits with code 0.
Flags `--help` and `-h` also print usage and exit with code 0.
Running `vulcan atlas --root .` at a terminal starts the server because arguments are present.
When an MCP client launches atlas, stdin is a pipe.
atlas then starts the MCP server over stdio and answers JSON-RPC requests.

### The nothing to serve error

atlas ships code only and carries no built-in documentation corpus.
If you start atlas outside a VULCAN project without `--source`, it exits with code 2.
The example below was run outside any project:

```text
$ bun node_modules/.bin/vulcan atlas tools
vulcan-atlas: nothing to serve at /tmp/wiki-empty - run in a project (`vulcan project sync` writes .agents/atlas.manifest.json), or pass --source <owner/repo>@<ref>
usage: vulcan-atlas [mcp] [--root <dir>] [--source <owner/repo>@<ref>]... [--cache-dir <dir>] | pull [--source <name>] [--cache-dir <dir>] [--no-prebuilt] [--warm] | index --out <dir> [--key-env <name>] [--repo <owner/name>] [--root <dir>] | index keygen | index publish [--key-env <name>] | tools [--root <dir>] | status [--root <dir>] | <surface|api|symbols|releases|changelogs check|changelogs notes> | migrate plan [--package <name>] [--from <version>] --to <version|latest|next> [--app <dir>] [--format md|json] [--verbose] [--root <dir>] [--source <owner/repo>@<ref>]... [--cache-dir <dir>] [--no-prebuilt] | migrate apply [--package <name>] [--from <version>] --to <version|latest|next> [--app <dir>] [--force] | help
```

To resolve this error, run atlas inside a VULCAN project.
You can also provide `--source`.

## What atlas reads

atlas reads only the project manifest, never the configuration file.
Through `vulcan atlas` or `vulcan okf`, the manifest is rendered fresh from configuration on each run (`VULCAN_MANIFEST`).
The command [vulcan project sync](/references/commands/sync) writes the committed copy.

### Manifest fields

atlas reads the following fields from `.agents/atlas.manifest.json`. These are the fields atlas reads, not necessarily all of them. The file is generated by `vulcan project sync`; its first key, `$generated`, only says so, and atlas ignores it.

| Field | Type | Default | Meaning |
|---|---|---|---|
| `schemaVersion` | Number | None (required) | Must be 1; any other value stops atlas |
| `name` | String | Folder name | Project name reported in results; server names itself `<name>-atlas` |
| `packages` | Array | `[]` | Package entries in release order; only `dir` is required |
| `release.tagPattern` | String | `<dir>-v<version>` | Template pattern for release tags |
| `release.legacyTagPatterns` | Array | None | Templates of an earlier tag layout, read after `release.tagPattern` |
| `release.ignoreTags` | Array | `[]` | Glob patterns of tags that atlas ignores |
| `sources` | Array | `[]` | External sources; `ref` defaults to `develop`; git URLs are accepted |
| `knowledge.bundle` | String | `.agents/knowledge` | Path to the knowledge bundle directory |
| `knowledge.wiki` | String | None | Path to the wiki documentation directory |
| `knowledge.changelogs` | String | None | Path to the dated changelog directory |
| `knowledge.migrationFrom` | String (`YYYY-MM-DD` or `X.Y.Z`) | None | With a day, the first day whose Breaking Change entries must carry a `migration:` block; with a version, see the notes |
| `knowledge.datedUntil` | String (`YYYY-MM-DD`) | None | The last date a dated changelog file may carry |
| `knowledge.siteUrl` | String | None | Address of the project's wiki |
| `knowledge.codemodCommand` | Array | `['devz', 'codemod']` | The command that runs codemods |

Notes on the fields:

- `schemaVersion`: any other value stops atlas with `atlas: the manifest is schemaVersion X; @venizia/vulcan-atlas reads 1 - upgrade @venizia/vulcan`.
- `packages`: the defaults are name = `dir`, path = `packages/<dir>`, aliases `[]`, retired `false`; an invalid npm name is an error.
- `release.tagPattern`: written from `knowledge.atlas.tagPattern` in configuration. It may hold `<dir>`, `<version>`, `<issue>` and `<date>`; the config refuses any other `<word>`.
- `release.legacyTagPatterns`: written from `knowledge.atlas.legacyTagPatterns` in configuration. A tag they read is a release and keeps its name.
- `sources`: an entry missing `name` or `repo` is dropped. So is an entry whose name is not a valid source name, or whose repository or ref starts with `-`.
- `knowledge.migrationFrom`: with a day, `changelogs check` never reads an earlier entry. With a version, version folders from that version on are the changelog and dated files are history.

## Tools

To inspect the tools the server offers without an MCP client, run `vulcan atlas tools`:

```text
$ bun node_modules/.bin/vulcan atlas tools
search   When the user asks how something works in my-product and ignis, how to build something in it, or about this project's conventions, search here before you answer from memory
get      After `search`, read the hit here before you rely on it
symbol   Before you import or call an export of my-product and ignis, get its real signature, import path and source line here instead of recalling it
version  When a version, an upgrade or an installed @venizia/* package comes up in my-product and ignis, check here
changes  When the user asks what changed, what a release added or what breaks on upgrade in my-product and ignis, list the entries here
migrate  When the user asks what to change to upgrade or roll back a @venizia/* package, or how to move an app between two versions of my-product and ignis, plan it here before you answer
presets  When you are asked to create a new app or package in my-product and ignis, ask here which preset and which exact command to use before you write any file
```

What the `symbol` tool answers with, including its `declaration` field, is described on the [atlas tools reference](/references/atlas/tools#symbol).

Each description opens with when to call the tool, and names the projects the server holds. The text is rendered from the config when the server starts. The command prints only the first sentence of each; a client gets the full description.

### What the server tells the agent

An agent that is not told when to use atlas answers from memory. The server therefore sends the agent two texts of its own, both built from the project's config:

- **`instructions`**, in the reply to `initialize`. A client can add it to the agent's context. It names the corpora (this project and every `knowledge.atlas.sources` entry), the four triggers (`symbol`; `search` then `get`; `version` or `changes`; `presets`), the rule not to answer from memory, and when a how-to-build question must search first.
- **The tool descriptions** above.

This example shows the start of the `instructions` text of a project:

```text
Atlas holds the real code and docs of my-product (this repository) and ignis. Do not answer facts about my-product and ignis from memory when atlas can answer them: call `symbol` for each export before you write code that imports their packages (`@venizia/*`, `api`), `search` then `get` when the user asks how something works or which convention applies, `version` or `changes` for a release or an upgrade, `presets` before you create an app or package.

Before you answer how to build something in my-product and ignis (a feature, a controller, a service, a repository, a datasource) or how a convention is organised, call `search` and read the hits with `get`; do not answer from the files you happen to open. A plan never says "check atlas" for a step you have not done: call it first.

Skills: a request matches one, load it before you answer. A workflow question counts.
- `vulz-build`: the user asks to build, add or implement something, asks how a feature would be built here
- `vulz-docs`: the user asks to update the wiki or the docs, document a change or a feature, refresh a page
```

The `instructions` text contains:

- The first paragraph alone carries the corpora, the rule and the four triggers in at most 512 characters, with at most four sources named.
- The second says:
  - that a question about how to build something here must `search` first
  - that a plan never says "check atlas" for a step not done
- A third lists the project's skills, one line each with its "Use when" trigger (cut at about 110 characters), and says to load a matching skill before answering, a workflow question included.

The skill lines are read from disk each time a client connects, from:

- the shipped skills of the installed `@venizia/vulcan` (`node_modules/@venizia/vulcan/base/skills`)
- your own in `.agents/skills`, the set `vulcan project sync` links

A project skill whose name matches a shipped skill is left out.

Adding and describing skills works as follows:

- A skill you add, rename or delete shows on the next connect.
- Nothing is written by hand and `AGENTS.md` does not grow.
- Start a skill's `description` with what it does, then a `Use when ...` sentence.
- `vulcan project doctor` warns, without failing, about one with no such sentence.

The lines after them say how each source was reached; a source that is offline or unavailable is named there. `vulcan project sync` writes an "Atlas" block into `AGENTS.md` that names the sources and the rule, and the base rule `V-P00-002` states it ([Rules](/references/rules)).

For tool arguments and reply schemas, see the [atlas tools reference](/references/atlas/tools).

## Why atlas shows develop

`develop` is the ref a source is configured with, not always the one its docs are read at. Atlas reads the docs of a remote source at the release your project has installed. It reads them at the configured ref when no release of the source is installed, when the installed version has no release tag or the tag cannot be fetched, or with `pin: 'ref'` on the source.

- The start line of a source that is still indexing says the docs are read at your installed release, else the ref. A client reads that line once and keeps it for the session.
- `vulcan atlas status` names the ref the last build read.
- The `version` tool says how each source was pinned, and why.

## Pull

To see what atlas reads, run `vulcan atlas status` (`--root <dir>` for another project). It lists the sources the project declares, each with the ref the last build read (the configured ref until one has run), and, for each `@venizia/*` package the app declares, the copy atlas reads its symbols from (the first one found, nearest the root) with its version and folder, then every other copy found, and says when the versions differ. It reads the disk only, so after an update the ref is the old one until a server has looked again.

To fetch external sources, run `vulcan atlas pull`.
Inside a project, it fetches sources declared in the manifest plus any `--source` arguments.
Sources come only from the manifest and `--source`; no user-level file is read.
To fetch a single named source, pass `--source <name>`. `--warm` fetches and indexes only what the cache lacks (`pull` otherwise builds again); the server runs `pull --warm --json --only <name>` in a child process for each source it indexes in the background.
`pull` prints a line for each remote source (`pull: <name> <8-character sha> (<mode>)`).
Repository-mode sources print nothing because atlas reads project files directly.
For source caching and configuration details, see the [atlas sources reference](/references/atlas/sources).

## Index

`vulcan atlas index --out <dir>` builds the search index of HEAD of the repository it runs in and signs it.
It writes two files, named by the commit:

| File | Holds |
|---|---|
| `<sha>.atlas.gz` | The gzip of the commit's `index.sqlite`, and nothing else |
| `<sha>.atlas.json` | An envelope: the payload as base64, and an ed25519 signature over those exact bytes |

- The payload names:
  - the index format
  - the commit
  - the repository (`owner/name`, lowercase)
  - the size of the decompressed index
  - the sha256 of the gz
  - the fingerprint of the repository's tags
  - the release table
- The index is built from the tracked files of the commit, in a scratch worktree under `.agents/tmp/`, so an untracked, ignored or edited file never reaches it.
- The rows are the ones `pull` builds for the same commit.

| Flag | Default | Meaning |
|---|---|---|
| `--out <dir>` | None (required) | Where the pair is written; must be inside the project |
| `--key-env <name>` | `ATLAS_INDEX_KEY` | The environment variable that holds the private key |
| `--repo <owner/name>` | `GITHUB_REPOSITORY`, else the GitHub `origin` | The repository the pair is valid for |
| `--root <dir>` | Working directory | The repository to index |

Without a key the command writes nothing and says so.

`vulcan atlas index keygen` writes a key pair.

- The private key goes to `.agents/local/atlas-index.key` with mode 0600, and only while `.agents/local/` is gitignored.
- It never overwrites a key.
- The public key is printed, together with the command that stores the private key as the Actions secret `ATLAS_INDEX_KEY`.

### Publishing from CI

`vulcan atlas index publish` builds the pair of HEAD and attaches it to the release `atlas-index` of the repository named by `GITHUB_REPOSITORY`.
The composite action `VENIZIA-AI/vulcan/.github/actions/atlas-index` runs it as one step of a job that has already installed the project:

```yaml
on:
  push:
    branches: [main, develop]

permissions:
  contents: write

jobs:
  atlas-index:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: oven-sh/setup-bun@v2
      - run: bun install
      - uses: VENIZIA-AI/vulcan/.github/actions/atlas-index@<tag or commit>
        env:
          ATLAS_INDEX_KEY: ${{ secrets.ATLAS_INDEX_KEY }}
```

The job needs:

- `contents: write`
- the whole history (`fetch-depth: 0`: a shallow checkout is refused, because its release table would come from part of the history)
- the private key as the secret `ATLAS_INDEX_KEY`

The action runs `bun run vulcan atlas index publish`, so that command must work in the job.

It publishes only when all of these hold; otherwise it uploads nothing, says why and succeeds:

- the event is a `push` or a manual run (`workflow_dispatch`), never a pull request or anything else;
- the ref is the default branch, `develop`, or a tag whose commit is on one of them (never the tag `atlas-index` itself), or the run was given a `ref` that passes the check below;
- `ATLAS_INDEX_KEY` is set and the job has its token.

#### A pair a push never made

A push made with the Actions token (for example the release commit and tag a release workflow pushes) starts no workflow, so such a commit gets no pair from a push trigger.
Two ways to make it:

- **A step of the same job.** Give the action a `ref` after the push: `with: { ref: <the tag> }`.
- **A manual run.**
  - Add a `workflow_dispatch` trigger with a `ref` input and hand that input to the action as its `ref`: `gh workflow run <workflow>.yml --ref develop -f ref=vulcan-v0.4.8` (in VULCAN the job is picked too: `gh workflow run deploy-docs.yml --ref develop -f job=atlas-index -f ref=vulcan-v0.4.8`).
  - Start it on the default branch or `develop`.

The action then publishes the pair of that tag or branch instead of HEAD (`vulcan atlas index publish --ref <name>`, which the action runs).

- Only a manual run may give a `ref`.
- The name must be the plain name of a tag or a branch of the checkout:
  - a commit hash, `HEAD`, a `refs/` path, an option or a revision expression such as `develop~1` is refused before git is asked anything
  - so is a name whose commit is on neither the default branch nor `develop`
- The `ref` is never checked out as the workflow's checkout.
- The pair is built in a scratch worktree of its commit, after the check.

What it does, in order:

1. builds and signs the pair
2. makes the release `atlas-index` if it is not there (a pre-release that is not the latest release; its tag is made once and never moved)
3. removes any older pair of the same commit
4. uploads the gz and then the envelope
5. prunes

- Every URL comes from `GITHUB_REPOSITORY`.
- The action has no input that names another repository.
- The token goes to the API host and to the upload host the API names only if it is the API's own.

Retention is fixed.

- The release keeps the pairs of the newest 20 branch heads and of every release-tag commit, never more than 300 pairs in all.
- Past 300 the oldest tag pairs go first.
- A pair with a file missing is left for a day, in case a run is still uploading it, and then removed.
- A file on the release that is not a pair is never touched.
- A reader that finds no pair builds the index itself, so an old pinned release is slower, not broken.

A pair built from a checkout with part of the history says so (`history: false` in the envelope), and a reader then computes the release table itself.

## Staying current while the server runs

An MCP server lives as long as the agent session that started it, often for days. It does not serve what it resolved at its start for that long: while it runs it looks again when a tool is called and the interval has passed since the last look. The look runs in the background, so no tool call waits for it:

- **A remote source** is asked for its ref again (`git ls-remote`, as a start does). A ref that moved is pulled and the source's index, release table and symbols are replaced; a release tag pushed since refreshes only the release table. `version` and `changes` therefore report a release that shipped after the session began.
- **The project itself** recomputes its release table when its HEAD or one of its tags changed (its search index already follows the files).
- **A failure keeps what was served.** An offline machine or a down remote leaves the source on its cache, and the server logs one line to stderr.

`VULCAN_ATLAS_REFRESH_SECONDS` sets the interval in seconds (default `300`); `0` turns the refresh off, so a server serves what its start resolved. The `instructions` text a client received at the start (the commit it names for each source) is not rewritten; ask `version` for the current releases. `vulcan atlas pull` still refreshes the cache by hand, and a running server picks up a manual pull at such a look.

## Surface

To manage the public API surface snapshot, use `vulcan atlas surface`:

```text
$ bun node_modules/.bin/vulcan atlas surface
usage: vulcan atlas surface gen|check
```

Running bare `surface` prints the usage line and exits with code 2.
`vulcan atlas surface gen` writes `.agents/knowledge/reference/public-surface.md` and prints `wrote <path>`.
`vulcan atlas surface check` verifies the snapshot against current built declaration files.
It prints a fresh, stale or not set up line.
`surface check` fails with exit code 1 when the file is missing, and says no public surface is committed yet and to run `surface gen` once; it does not call that stale.
It also fails, as stale, when exported symbols were added, removed, or changed kind.
`surface` needs the same built `.d.ts` declaration files as `symbols`.
It finds them from each package's `exports` field, not a fixed `dist/`.

## API reference

To write the API reference of the project's packages, run `vulcan atlas api`:

```text
$ bun node_modules/.bin/vulcan atlas api
usage: vulcan atlas api gen|check | undocumented [--package <dir, name or path>]...
```

`api gen` writes `references/api/<entry>.md` under the wiki directory of the manifest (`knowledge.wiki`), one page for each `exports` entry (`@scope/name/subpath` becomes `scope-name-subpath.md`) and an `index.md` that counts the exports and the ones with TSDoc.

### What a page holds

- An export is listed once, on the entry that declares it (the most specific entry of the package that owns its source file).
- An entry that only re-exports it names that entry in a short list at the end of its page.
- A page lists every export it declares:
  - by name with its kind
  - its TSDoc as prose
  - its declaration without that comment (members keep theirs)
  - the source file (no line number, so the check fails only when the API or its TSDoc changes)
- The exports with no TSDoc are named at the top.
- An export whose TSDoc says `@internal` is left out of the page and of its counts.
- A re-export of a third-party declaration shows its signature only.
- A module re-exported as a namespace lists [its members](#namespaces).
- An entry whose page would pass 45,000 characters is split ([long entries](#long-entries)).
- The text on a page comes from the comment as written.
- Markup the comment did not mean (an angle bracket, a double brace) is escaped outside code.
- A TSDoc comment that is not in the built `.d.ts` is shown as undocumented, because `api` reads those files.

### Generated pages

- The pages are generated: link to them from a guide and never edit them.
- A page that no longer matches the declarations is rewritten by the next `gen`.
- A generated page whose entry was removed is deleted by the next `gen`.
- The only files `gen` deletes are the ones that carry the generated note.

`api check` fails with exit code 1 and names the files when a page is missing, changed or no longer generated. A project with no `knowledge.wiki` gets an error, and `api` needs the same built `.d.ts` files as `symbols`.

### Namespaces

An export written `export * as X from`, or `import * as X` followed by `export { X }` (also `export { X as Y }`), is listed
with its members, each with its type and TSDoc, as the members of a class are:

```ts
export declare namespace HTTP {
    /** The verbs. */
    const Methods: {
        readonly GET: "get";
    };
    namespace Status {
        const OK: 200;
    }
}
```

- Members are sorted by name. An overloaded function shows every overload.
- A member exported under another name than it is declared with has a comment, `// exported as`, that gives it.
- Nested namespaces are listed down to 8 deep. A module already listed in the same export, a cycle included, is named instead.
- A member that comes from a third-party package is named only.
- The text is cut at 40,000 characters and says so, as for a long class.
- It needs declaration files: for a package that publishes its TypeScript source, the record says `namespace X` only.

The `symbol` tool answers with this text, cut at 10,000 characters, looked up by the name of the namespace, not of a member.

### Long entries

A very long page makes a large chunk, so a long entry is split:

- Its page keeps the same address and a heading for every export, so a link to an export still lands there.
- That page holds no code, but it grows with the number of exports.
- Each heading links to the declaration on a part, `<entry>--part-<n>.md`, titled `@scope/name (n of m)`.
- Link to the entry page from your own text: the address of a part can change when the API does.
- An export too long for any page has a part of its own.
- The next `gen` removes the parts an entry no longer needs.

### Find exports without TSDoc

To find the exports that have no TSDoc, run `vulcan atlas api undocumented`; it writes no page.

- It lists, for each entry, the exports that have a declaration and no TSDoc, and exits 1 when there are any.
- `--package <dir, name or path>` (repeatable) limits it to some packages: the `dir` id, the npm name or the path from the project root (`packages/core`).
- `--package=<value>` works too, and a retired package matches nothing.
- A value that matches no package, or a `--package` with no value, stops the command with exit 2 before anything is read, and names it.
- "build the packages first" is said only when packages matched and have no exports.
- It is the check to run when public exports must carry TSDoc: an `@internal` export, a re-export of a third-party declaration and a module re-exported as a namespace are not counted.
- Unlike `gen` and `check`, it also reads a package that publishes its TypeScript source (an `exports` entry that points at a `.ts` file).
- The compiler reads the source, and a record keeps the TSDoc above each export and a signature built from names and types only:
  - no body
  - no initializer
  - no default argument
  - no `export default` expression
- A target is found under `types`, `import`, `default` or `bun`, also nested one under another.
- A subpath with a `*` is not read.

## Symbols

To inspect what the `symbol` tool reads, run `vulcan atlas symbols`:

```text
$ bun node_modules/.bin/vulcan atlas symbols
{
  "generatedFrom": "dist",
  "packages": [
    "api"
  ],
  "symbols": [],
  "packageMap": [
    {
      "dir": "api",
      "name": "@demo/api",
      "aliases": []
    }
  ]
}
```

The output above shows a project with one package before a build.
To populate the `symbols` array, build your packages first.
atlas reads exported symbols directly from built `.d.ts` files found through each package's `exports` field.
It does not commit or require a static symbol table file.
When no live package exists, `symbols`, `surface gen` and a `surface check` of an existing file fail with "add packages to .configs/vulcan.config.*"; a `surface check` with no file says it is not set up before it reads any package.

## Releases

To inspect what the `version` and `changes` tools read, run `vulcan atlas releases`:

```text
$ bun node_modules/.bin/vulcan atlas releases
{
  "livePackages": [
    "api"
  ],
  "releases": {},
  "changelogs": [],
  "versionFolders": [],
  "packageMap": [
    {
      "dir": "api",
      "name": "@demo/api",
      "aliases": []
    }
  ]
}
```

The output above shows a project with one package before any git tags exist.
To populate the `releases` map, tag releases matching `release.tagPattern`.
By default, the template is `<dir>-v<version>`, such as `api-v1.0.0`.
atlas computes releases directly from git tags and commit history when it reads a source.
Without a git root or commits, atlas finds zero releases and returns the "no releases" message.

A changelog entry can also carry a `migration:` block in its frontmatter, and the table holds it for the entry (`changelogs[].migration`): how an app upgrades and downgrades across the entry. An entry whose block is invalid carries none.

## Changelogs

`vulcan atlas changelogs check` (or `vulcan check changelog`) validates the `migration:` blocks of the entries in `knowledge.changelogs`.
It also checks version folders.
It exits `0` when every entry conforms and `1` when one does not, printing `<file>: <message>` for each problem on stderr.
An unknown subcommand or wrong arguments exit `2`.

- **Shape**: each item has `id` (lower-case words joined by `-`, unique across the folder), `symbols` (at least one export name, `Name.member` or module specifier), `upgrade` and `downgrade` (each `before` and `after`, or `steps`; only an `upgrade` may hold `steps` together with `before` and `after`), and optionally `data` and `codemod`.
- **Who owes a block**: an entry with a `Breaking Change` or `Breaking` badge (the badge line or `badges:`) dated on or after `knowledge.migrationFrom`; the short spelling is also reported there: use `Breaking Change`. With `migrationFrom` set to a version, dated files owe no block. With no `migrationFrom` nothing is owed, but a block that is present is still checked.
- **Who is skipped**: an entry dated before `knowledge.migrationFrom`.
- **Also reported**: a dated entry after `knowledge.datedUntil`.
- **Git checks**: `--history --base <ref>` adds checks that need git, such as that a released version folder did not change.
- **`codemod`**: lower-case words joined by `-` (it reaches a command line, so never starts with `-`), and a name the project's runner prints with `--list` (`devz codemod --list` unless `knowledge.codemodCommand` sets another). The runner is the bin in `node_modules/.bin`, else the `bin` of a package of the project. When it cannot be found, is not inside a package of the project, or cannot list, the command says why; it fails if `knowledge.codemodCommand` is set or an item names a codemod.

## Why a result is empty

When an atlas tool has nothing to read, it answers with an error whose message explains why.

- **`symbol`**: `no symbols - build the packages first: atlas reads their exports' .d.ts`
  - Meaning: Built `.d.ts` files are missing from package exports targets.
  - Fix: Build the packages.
- **`symbol`**: `none of its packages is installed here or on npm`
  - Meaning: Remote source packages are not installed in `node_modules` or cached from npm.
  - Fix: Install the packages or publish them.
- **`version`, `changes`**: `no releases: no tag matches <pattern> in this ref's history`
  - Meaning: Git repository contains no tags matching `release.tagPattern`.
  - Fix: Create git tags matching `release.tagPattern`.
- **`version`, `changes`**: `no release history: <name> was fetched without git`
  - Meaning: Git is missing, atlas used a tarball with no history.
  - Fix: Install git and restart atlas.
- **`changes`**: `no dated changelog entries: the manifest declares no changelog directory - set knowledge.changelogs; atlas reads files named YYYY-MM-DD-<slug>.md from it` (the message goes on to describe the file layout)
  - Meaning: Manifest does not declare `knowledge.changelogs`.
  - Fix: Set `knowledge.changelogs` in configuration and run `vulcan project sync`.
- **`changes`**: `no dated changelog entries in <dir> - atlas reads files named YYYY-MM-DD-<slug>.md from it` (the message goes on to describe the file layout)
  - Meaning: Changelog directory contains no dated files.
  - Fix: Add dated changelog files with `packages:` frontmatter.

## See also

- [atlas tools](/references/atlas/tools)
- [atlas sources](/references/atlas/sources)
- [Configuration](/references/configuration/)
