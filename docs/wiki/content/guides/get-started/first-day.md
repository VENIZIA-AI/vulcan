---
title: First day with VULCAN
description: Work through the four daily tools in VULCAN across an agent session, a guard, a knowledge page, and atlas.
---

# First day with VULCAN

Walk through these four steps once after `vulcan project doctor` passes.

A *hook* is a script the agent runs at a fixed point (such as session start or before a tool call). A *guard* is a hook that checks a command or file write before it runs.

1. **Start an agent session** - session-start digest and `AGENTS.md`.
2. **Watch a guard work** - `guard-writes` asks before listed risky commands.
3. **Write one knowledge page** - passes `vulcan okf check --strict`.
4. **Ask atlas** - search hits and read full bodies over MCP.

## 1. Start an agent session

In Claude Code, `session-start.ts` runs automatically and prints a short digest (under 2 KB) pointing to `AGENTS.md` ("Rules that must not be skipped"), `$TMPDIR`, the owner reply shape, and any setup problems.

> [!WARNING]
> Running `session-start.ts` directly has real side effects. Like a session start, it can trigger the daily [automatic clean](/guides/core-concepts/the-agents-folder#the-automatic-clean) (deletes old temp files, browser leftovers, tagged release candidates, and old event rows in `vulz.db`) and start the board when both `board.serve.autoStart` (in `.agents/local/profile.json`) and `board.events.hooks.use` are on.

```text
$ bun node_modules/@venizia/vulcan/base/hooks/session-start.ts
# VULCAN session

The rules are in AGENTS.md ("Rules that must not be skipped"); ...
```

Details: [Hooks](/references/hooks/).

## 2. Watch a guard work

Test the guard against a deploy command (`V-W01-002`):

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"kubectl apply -f deploy.yaml"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This command looks like an action the base rules reserve for a human:\n  - V-W01-002: deploying or hot-applying to a cluster\n..."},"permissionDecision":"ask","permissionDecisionReason":"..."}
```

The second pair of top-level keys repeats the nested output for Copilot. Database writes such as `psql -c "DELETE FROM invoices"` return the same `ask` shape under `V-W01-001`.

In auto mode, an ask can be approved without a human. Set [`guard.asks: 'deny'`](/references/configuration/guard#guard-asks) and run `vulcan project sync` to force a refusal. Guards are not a sandbox.

A read-only command such as `ls -la` prints `{"decision":"allow"}` and exits `0` (the Claude Code wrapper turns this into silence; empty output is never treated as allow). The same process also runs `guard-git` and `guard-outside` ([Hooks](/references/hooks/)).

## 3. Write one knowledge page

Create this temporary concept page (delete it and its index line after step 4):

```md
---
type: Concept
title: What demo-app is
description: demo-app is a small invoicing service that bills in euros and sends a PDF by mail.
---

# What demo-app is

demo-app turns an order into an invoice. The invoice is numbered per calendar year and mailed as a PDF.
```

Save it as `.agents/knowledge/overview/what-is-demo-app.md`, add this line to `.agents/knowledge/index.md` (replacing `vulcan:scaffold` if present), and run the strict check:

```md
- [What demo-app is](/overview/what-is-demo-app.md) - the product in one page.
```

```text
$ bun node_modules/.bin/vulcan okf check --strict
check: OK - OKF v0.2 + house rules - 2 files, 1 concepts
```

## 4. Ask atlas

`vulcan project sync` registers atlas in `.mcp.json` for Claude Code, omp, and Copilot CLI (other agents use their own file; check `vulcan agent list`):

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

`vulcan atlas tools` lists the seven tools:

| Tool | When to call |
| --- | --- |
| `search` | How something works, how to build it, or project conventions |
| `get` | Read the full markdown body of a hit returned by `search` |
| `symbol` | Real signature, import path, and source line of an export |
| `version` | Version, upgrade, or installed `@venizia/*` package |
| `changes` | What changed, was added, or breaks on upgrade |
| `migrate` | Plan an upgrade or rollback between two versions |
| `presets` | Which preset and exact command to use for a new app or package |

A `search` hit returns `id`, `corpus`, `title`, `headingPath`, `anchor`, `score`, `snippet` (at most 300 characters), and `source`. A trailing `#` in `id` (such as `okf:overview/what-is-demo-app.md#`) marks the opening chunk; strip the `#` when calling `get`.

The server's first reply carries `instructions` (surfaced by Claude Code and omp; other agents vary - see [Coding agents](/references/agents)). For raw JSON-RPC examples, see [atlas tools](/references/atlas/tools).

## Which agents are guarded

The session digest from step 1 runs only in Claude Code. `sync` writes `.claude/settings.json` only when Claude Code is selected: Cursor or Copilot alone get no guard.

| Agent | Guard wiring | Verified |
| --- | --- | --- |
| Claude Code | `.claude/settings.json` (guards, session digest) | yes |
| omp | `.omp/hooks/pre/vulcan-guards.ts` | refusals, real model |
| pi | `.pi/extensions/vulcan-guards.ts` | refusals, scripted provider |
| Antigravity | `vulcan-guards` in `.agents/hooks.json` | refusals |
| Codex | `.codex/hooks.json` | NOT VERIFIED |
| Cursor | reads `.claude/settings.json`, no file written | NOT VERIFIED |
| Copilot (CLI, VS Code) | reads `.claude/settings.json`, no file written | NOT VERIFIED |

- Pi loads its file only after you trust the project. Codex runs `.codex/hooks.json` only after you trust it in `/hooks`.
- Codex and Cursor cannot ask, so an ask becomes a deny.
- On Antigravity, `--dangerously-skip-permissions` approves an ask.

See [How mature it is](/guides/get-started/what-is-vulcan#how-mature-it-is) for what was tested. Do not rely on a guard marked NOT VERIFIED.

## See also

- [Rules and slots](/guides/core-concepts/rules-and-slots)
- [Hooks and guards](/guides/core-concepts/hooks-and-guards)
- [Knowledge bundle](/guides/core-concepts/knowledge-bundle)
