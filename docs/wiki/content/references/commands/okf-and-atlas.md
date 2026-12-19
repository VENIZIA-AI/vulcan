---
title: vulcan okf and vulcan atlas
description: Run the shipped okf and atlas tools at the version pinned by the project, the environment variables the command sets for them, and its exit codes.
---

# vulcan okf and vulcan atlas

`vulcan okf <args...>` and `vulcan atlas <args...>` run a shipped tool at the version pinned by `@venizia/vulcan`. `okf` resolves to `@venizia/vulcan-okf` and `atlas` to `@venizia/vulcan-atlas`; see [okf](/references/okf/) and [atlas](/references/atlas/).

```text
$ bun node_modules/.bin/vulcan okf check
$ bun node_modules/.bin/vulcan atlas status
```

Everything after the scope, `--help` included, goes to the tool. A bare `vulcan atlas` started by an agent (stdin is a pipe) is the MCP server and ends with its input; at a terminal it prints help. The retired `x` form of both still runs, with a notice that names the new form.

## Environment variables

When the project has a configuration file, the command sets three environment variables for the tool:

| Variable | Purpose |
|---|---|
| `VULCAN_PROJECT_ROOT` | Project root path, read by atlas and okf |
| `VULCAN_CONFIG` | The resolved project configuration as JSON, including resolved packages |
| `VULCAN_MANIFEST` | The manifest rendered fresh on each run, so atlas never reads a stale committed file; only atlas reads it |

With no configuration file it sets none of them, and the tool still inherits the full environment, so atlas can inspect external sources without a project config.

## Exit codes

| Exit | When |
|---|---|
| `0` | The tool worked |
| `1` | The package cannot be resolved, or a config file exists and is invalid (the tool does not run) |
| `2` | The tool got an unknown subcommand, a usage error, or has nothing to serve |
| Other | The tool's own exit code |
