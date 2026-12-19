---
title: vulcan okf and vulcan atlas
description: Run the shipped okf and atlas tools at the version pinned by the project, and the environment variables the command sets for them.
---

# vulcan okf and vulcan atlas

`vulcan okf <args...>` and `vulcan atlas <args...>` run a shipped tool at the version pinned by `@venizia/vulcan`.
`okf` resolves to `@venizia/vulcan-okf` (`vulcan-okf`) and `atlas` to `@venizia/vulcan-atlas` (`vulcan-atlas`); see [okf](/references/okf/) and [atlas](/references/atlas/).
Everything after the scope goes to the tool. A bare `vulcan atlas` started by an agent (stdin is a pipe) is the MCP server and ends with its input; at a terminal it prints help. The old `x <tool>` form of both still runs, with a notice that names the new form.

## Environment variables

When the project has a configuration file, `vulcan okf` and `vulcan atlas` set three environment variables:

| Variable              | Purpose                                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| `VULCAN_PROJECT_ROOT` | Project root path, read by atlas and okf                                                              |
| `VULCAN_CONFIG`       | Resolved project configuration serialized as JSON, including resolved packages                        |
| `VULCAN_MANIFEST`     | Manifest rendered fresh on each run, so atlas never reads a stale committed file; only atlas reads it |

When the project has no configuration file, they set none of these variables.
The child process still inherits the full process environment.
This behavior allows atlas to inspect external sources without a local project configuration.
