---
title: vulcan commands
description: All vulcan command scopes, exit codes, and CI check behavior.
---

# vulcan commands

Run the project bin at the root: `bun node_modules/.bin/vulcan`. The unscoped npm name `vulcan` belongs to another package. In a workspace, pass `--app <folder>` where supported.

- `--help` on a scope prints its commands, except `okf` and `atlas`, which pass `--help` to the tool. `vulcan help [<scope>]` does the same.
- Unknown top-level command exits `1`. Unknown action on a known scope, or `event`/`flow`/`migrate` with no action, exits `2`.
- `vulcan help` and `vulcan version` exit `0`; `vulcan help <unknown>` exits `2`.

## The scopes

| Scope | Purpose | Reference |
| --- | --- | --- |
| `project` | `init`, `sync`, `doctor`, `upgrade`, `clean` | [init](/references/commands/init), [sync](/references/commands/sync), [doctor](/references/commands/doctor), [upgrade](/references/commands/upgrade), [clean](/references/commands/clean) |
| `package` | `add`, `codemod`, `diff` | [add](/references/commands/add), [codemod](/references/commands/codemod), [preset](/references/commands/preset) |
| `agent` | `list`, `add`, `remove`, `setup` | [agents](/references/commands/agents) |
| `config` | `effective`, `diff`, `format`, `codemod` | [config](/references/commands/config) |
| `rules` | `search`, `get`, `list` | [rules](/references/commands/rules) |
| `check` | `commit`, `changelog`, `runners`, `layout` | [commit](/references/commands/commit-check), [changelog](/references/commands/changelog), [runners](/references/commands/runners), [layout](/references/commands/layout) |
| `migrate` | `plan`, `apply`, `notes` | [migrate](/references/commands/migrate), [changelog](/references/commands/changelog) |
| `flow` | `add`, `set`, `show` | [flow](/references/commands/flow) |
| `event` | `add`, `tail`, `commit-hook`, `ship` | [event](/references/commands/event/) |
| `board` | `show`, `serve`, `ingest` | [board](/references/commands/board) |
| `page` | `new`, `schema` | [visualize](/references/commands/visualize) |
| `profile` | User reply preferences | [profile](/references/commands/profile) |
| `okf`, `atlas` | Shipped tools (args passed through) | [below](#okf-and-atlas), [okf](/references/okf/), [atlas](/references/atlas/) |

## Exit codes

- `0`: success.
- `1`: check failed or command error.
- `2`: invalid call (unknown action, missing or bad flag).

Some commands exit `1` for unknown arguments and others `2`, so scripts should test zero vs non-zero. Wrapper commands forward the child's exit code, except `project init` without `--preset`, which exits `1` when `bun add` fails.

CI and hook commands:

| Command | Exits `1` when | Notes |
| --- | --- | --- |
| `project doctor` | Contract violation or unknown arg | Exits `0` when conformant |
| `package diff --check` | File differs or missing | Without `--check`, reports and exits `0` |
| `config format --check` | Key out of order | Missing config exits `2` |
| `check commit` | Agent signature or bad subject | Config with no manifest denies agent signatures until `sync`; no config exits `0` |
| `check changelog` | Non-conformant entry or uncheckable codemod names | Exits `0` when valid |
| `check runners` | Tracked file runs an unscoped package | Git listing failure exits `2` |
| `check layout` | Non-baselined finding except `long-file` | `long-file` only warns |
| `okf check` | Bundle error | Warnings alone exit `0`, even with `--strict` |
| `migrate plan`, `apply` | Plan/codemod failure or refused `apply` | Bad flags exit `2` |
| `event ship` | Transport halted or lock held | Idle, done, or inactive exits `0` |

## okf and atlas

`vulcan okf <args...>` and `vulcan atlas <args...>` run `@venizia/vulcan-okf` and `@venizia/vulcan-atlas` at the version `@venizia/vulcan` pins. Every argument after the scope, `--help` included, goes to the tool.

- A bare `vulcan atlas` starts the MCP server when stdin is piped, and prints help at a terminal.
- With a config file, `vulcan` validates it (exit `1` when invalid, and the tool does not run) and sets `VULCAN_PROJECT_ROOT` and `VULCAN_CONFIG` (read by both) and `VULCAN_MANIFEST` (atlas only). With none, nothing is set.
- The tool's own exit code comes back: `2` for an unknown subcommand, a usage error or nothing to serve.
- The retired `x` form of both still runs, with a notice that names the new form.

## See also

- [make targets](/references/commands/make-targets)
- [Configuration](/references/configuration/)
