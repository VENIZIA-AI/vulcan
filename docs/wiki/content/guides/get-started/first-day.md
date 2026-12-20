---
title: First day with VULCAN
description: Work through the four daily tools in VULCAN across an agent session, a guard, a knowledge page, and atlas.
---

# First day with VULCAN

This page walks you through the four tools you touch during daily work with VULCAN. Work through it once, from top to bottom. Start when your project is set up and `vulcan project doctor` passes.

Two terms come up throughout. A *hook* is a small script that the agent runs at a fixed point in a session, such as session start or before a tool call. VULCAN ships and wires these scripts. A *guard* is a hook that checks a command or a file write before the agent carries it out.

The four steps:

- **1. Start an agent session** - the session-start hook and `AGENTS.md`. In Claude Code, a short digest prints to session context; the rules block of `AGENTS.md` reaches every agent that reads it.
- **2. Watch a guard work** - the guard-writes hook. It asks before a command that VULCAN lists, such as a database write or a deploy, or one your project adds (wired for Claude Code, omp, pi and Antigravity; this guard's ask was not part of the omp, pi and Antigravity checks; see [Which agents are guarded](#which-agents-are-guarded)).
- **3. Write one knowledge page** - the OKF conformance gate. A new concept page passes the strict check.
- **4. Ask atlas** - the atlas MCP server. A search returns hits with a short snippet; the full body comes from `get`.

## 1. Start an agent session

In Claude Code, the session-start hook runs by itself at session start. It injects a short digest into session context. The digest points to the rules. It says where scratch files go and how to answer the owner. It also reports a config or setup problem if there is one.

The rules are described after the sample below.

You can run the hook yourself to see the digest. It does more than print. Like a real session start, it may start the daily [automatic clean](/guides/core-concepts/the-agents-folder#the-automatic-clean): it removes old temporary files, browser leftovers, tagged release candidates, and event files past their limits. An events folder can be outside the project. That section says how to turn it off. The hook may also start the board, when both `board.serve.autoStart` and the event log are on. Run it from the project root. The hook uses `CLAUDE_PROJECT_DIR` or the working directory. The output is under 2 KB:

```text
$ bun node_modules/@venizia/vulcan/base/hooks/session-start.ts
# VULCAN session

The rules are in AGENTS.md ("Rules that must not be skipped"); the full text is `node_modules/@venizia/vulcan/base/rules/` (one file per rule) and `.agents/rules/`.

Use the project tmp folder (`$TMPDIR`) for scratch files, not the tool's offered scratchpad in /tmp; guard-outside refuses that.

## How to answer the owner
...
```

The rules live in the block "Rules that must not be skipped" of `AGENTS.md`. It holds your project's rule choices, the limits on database writes, deploys and other shared writes, where scratch files go, and the rules sessions drop most.

To inspect hook configuration and events, see [Hooks](/references/hooks/).

## 2. Watch a guard work

The guard inspects a command before the agent runs it; the writes guard is the one that asks here. In Claude Code, it asks before the database, deploy, cloud, migration and request commands that VULCAN lists, and those your project adds. The other agents differ; see [Which agents are guarded](#which-agents-are-guarded).

To test a cluster deployment command, run the guard against `kubectl apply`:

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"kubectl apply -f deploy.yaml"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This command looks like an action the base rules reserve for a human:\n  - V-W01-002: deploying or hot-applying to a cluster\n\nThe rules reject ... hand it over instead of running it."},"permissionDecision":"ask","permissionDecisionReason":"..."}
```

The output is shortened with `...`. The guard matched rule V-W01-002 and returned an ask decision. The second pair of keys repeats the first for Copilot.

When Claude Code shows you the ask, you decide whether to allow the run. In an auto mode an ask can be approved with no person answering. Set [`guard.asks: 'deny'`](/references/configuration/guard#guard-asks) and run `vulcan project sync` to make the guard refuse instead. The guards are not a sandbox.

To test a database write, run the guard against a SQL statement:

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"psql -c \"DELETE FROM invoices\""}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This command looks like an action the base rules reserve for a human:\n  - V-W01-001: writing to a database\n\nThe rules reject ... hand it over instead of running it."},"permissionDecision":"ask","permissionDecisionReason":"..."}
```

This command matches rule V-W01-001 and returns an ask decision.

To test a read-only command, run the guard against `ls -la`:

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"ls -la"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
```

The process prints `{"decision":"allow"}` and exits with code 0; the Claude Code wrapper in `settings.json` turns that into silence. An empty output is never read as an allow.

Two more guards run in the same process: `guard-git` and `guard-outside` ([Hooks](/references/hooks/)).

## 3. Write one knowledge page

VULCAN organizes documentation into an Open Knowledge Format (OKF) v0.2 bundle. A *concept page* is one page that explains a single idea of your product.

`demo-app` is an example product. Write the concept page as given, and delete it and its index line after step 4: it is not a fact about your project.

The `overview` directory does not exist after adopting. Create it under `.agents/knowledge/`. Then create `.agents/knowledge/overview/what-is-demo-app.md`:

```md
---
type: Concept
title: What demo-app is
description: demo-app is a small invoicing service that bills in euros and sends a PDF by mail.
---

# What demo-app is

demo-app turns an order into an invoice. The invoice is numbered per calendar year and mailed as a PDF.
```

To register the concept, add this line to `.agents/knowledge/index.md`. If the `vulcan:scaffold` line is still there, replace it with this line:

```md
- [What demo-app is](/overview/what-is-demo-app.md) - the product in one page.
```

To check conformance and link validity, run `vulcan okf check` with the strict flag:

```text
$ bun node_modules/.bin/vulcan okf check --strict
check: OK - OKF v0.2 + house rules - 2 files, 1 concepts
```

The result `2 files, 1 concepts` holds when the bundle has only these files.

## 4. Ask atlas

atlas indexes your documentation and returns hits to the queries an agent sends over MCP. MCP is the protocol agents use to call tools such as atlas.

You do not point atlas at any file. `vulcan atlas` reads your current config each time it starts. The [adopt guide](/guides/get-started/adopt-vulcan) covers the project setup atlas reads.

`vulcan project sync` writes the server into `.mcp.json` when you chose an agent that reads it (Claude Code, omp or Copilot CLI). The other agents get their own MCP file; `vulcan agent list` shows which. The entry is:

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

To view the tools atlas provides, run `vulcan atlas tools`. There are seven tools. Each description opens with when to call the tool. Most name your project; `get` does not:

```text
$ bun node_modules/.bin/vulcan atlas tools
search   When the user asks how something works in demo-app, how to build something in it, or about this project's conventions, search here before you answer from memory
get      After `search`, read the hit here before you rely on it
symbol   Before you import or call an export of demo-app, get its real signature, import path and source line here instead of recalling it
version  When a version, an upgrade or an installed @venizia/* package comes up in demo-app, check here
changes  When the user asks what changed, what a release added or what breaks on upgrade in demo-app, list the entries here
migrate  When the user asks what to change to upgrade or roll back a @venizia/* package, or how to move an app between two versions of demo-app, plan it here before you answer
presets  When you are asked to create a new app or package in demo-app, ask here which preset and which exact command to use before you write any file
```

An agent searches with `search` and reads a hit with `get`. For the page you wrote, `search` with the query `invoice` returns one hit:

| Field of a hit | What it holds |
|---|---|
| `id` | The chunk, such as `okf:overview/what-is-demo-app.md#` |
| `corpus` | `knowledge` (your bundle) or another corpus atlas serves |
| `title` | The page title |
| `headingPath` | The headings above the hit |
| `anchor` | The heading anchor of the hit, empty for the opening chunk of a document |
| `score` | The rank, which depends on your bundle |
| `snippet` | At most 300 characters, never the body |
| `source` | The name of the source |

A `#` at the end of an `id` means the hit is the opening chunk of the document, with no heading anchor. Call `get` with the `id` minus that `#` (`okf:overview/what-is-demo-app.md`) to return the markdown body of the page.

The first reply of the server also carries `instructions`. Claude Code and omp add them to the agent's context; other agents vary ([Coding agents](/references/agents)).

To run the server by hand, send it JSON-RPC lines on stdin (`vulcan atlas mcp --root .`); the [atlas tools reference](/references/atlas/tools) shows a `search` request and a `get` request with their replies.

## Which agents are guarded

How the guards are wired depends on the agent you picked. `vulcan project sync` writes the wiring; [Hooks](/references/hooks/) has the detail.

The session digest from step 1 runs only in Claude Code. The write guard from step 2 is wired per agent, as the table shows. `sync` writes `.claude/settings.json` only when Claude Code is among your agents: with Cursor or Copilot alone, they get no guard.

| Agent | Guard wiring | Verified |
|---|---|---|
| Claude Code | hooks in `.claude/settings.json` (guards, session digest) | yes |
| omp | `.omp/hooks/pre/vulcan-guards.ts` | refusals, with a real model |
| pi | `.pi/extensions/vulcan-guards.ts` | refusals, with a scripted provider |
| Antigravity | a `vulcan-guards` entry in `.agents/hooks.json` | refusals |
| Codex | `.codex/hooks.json` | NOT VERIFIED |
| Cursor | reads Claude's `.claude/settings.json`, no file written | NOT VERIFIED |
| Copilot (CLI, VS Code) | reads Claude's `.claude/settings.json`, no file written | NOT VERIFIED |

Pi loads its file after you trust the project, and Codex runs its file only after you trust it in `/hooks`. Codex and Cursor cannot ask, so an ask becomes a deny. On Antigravity, `--dangerously-skip-permissions` approves an ask.

What "verified" covers, and what it does not, is in [How mature it is](/guides/get-started/what-is-vulcan#how-mature-it-is). Do not rely on a guard marked NOT VERIFIED.

## See also

- [Rules and slots](/guides/core-concepts/rules-and-slots)
- [Hooks and guards](/guides/core-concepts/hooks-and-guards)
- [Knowledge bundle](/guides/core-concepts/knowledge-bundle)
- [atlas](/guides/core-concepts/atlas)
- [References](/references/)
