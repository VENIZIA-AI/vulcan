---
title: Hooks and guards
description: Understand what the guard hooks stop, when they ask or refuse, which coding agents run them, and where they stop helping.
---

# Hooks and guards

A guard is a hook that runs before the agent acts. It inspects the command or file path, then asks you to confirm or refuses the call.

## The guards

- **`guard-writes`:** checks Bash commands for protected actions (`V-W01-001`, `V-W01-002`) such as database writes, migrations, deploys, cloud changes and HTTP requests that send data, plus patterns in `guard.writes.commands`. It does not read the contents of scripts a command runs.
- **`guard-git`:** checks `git` and `gh` commands (plus runner and package-swap checks). It refuses deleting, renaming or force-pushing `develop` or `main`, `gh pr create` without `--base`, and any line it cannot read. It asks before `reset --hard`, `branch -D` on an unmerged branch, other force-pushes, `git push --mirror` and branches in `guard.git.askPush`.
- **`guard-outside`:** checks files, worktrees and clones created outside the project (`V-B01-001`). It asks by default, or denies when `guard.outside` or `guard.asks` is `deny` (the `venizia` pack sets `guard.outside: 'deny'`). It always denies writes to guard policy files, recognized agent scratchpads and calls with unreadable parts.

Two session hooks run alongside the guards: `session-start` prints a short session digest and sets `TMPDIR` on Claude Code, and `subagent-start` gives each subagent a small rules card.

### When every ask is held

An ask turns into a hard denial when `guard.asks` or `VULCAN_GUARD_ASKS` is `deny`, when the local manifest is missing or unreadable in a project with a config, or when the agent cannot ask (Codex and Cursor show an ask as a deny). See [When an ask becomes a denial](/references/hooks/#when-an-ask-becomes-a-denial) for all causes.

## Your own deploy, migrate and push rules

List project deploy or migrate commands in `guard.writes.commands` (for example `make deploy-develop-*` or `bun run migrate:up`), and protected branches in `guard.git.askPush`. Run `vulcan project sync` afterward so the manifest updates. See [guard-writes reference](/references/hooks/guard-writes#your-own-commands) for syntax.

## What the guards are not

The guards catch accidental or drifting commands. They are not a sandbox.

When `guard-git` or `guard-outside` cannot read a line in full, it denies the command. `guard-writes` asks only for commands it recognizes. For hard guarantees, use controls the agent cannot change, such as remote branch protection.

## When a hook cannot run

If a guard fails to run, it may not protect the call. Do not rely on an ask prompt as your only check. Run `vulcan project doctor` after install, sync or upgrade to check generated files and manifests; note that `doctor` does not prove your agent executes the hooks.

`VULCAN_GUARDS=off` disables the git, outside, runner and flow guards (plus event, board and rules-before-edit hooks) for one session. It does **not** disable `guard-writes` (`V-W01-001`, `V-W01-002`) or opaque-tool guards, and setting it in `.env` has no effect (hooks run with `--no-env-file`). Set it only for the single command that needs it.

## Which agents run them

| Agent | How the guards run | Checked |
| --- | --- | --- |
| Claude Code | Hooks in `.claude/settings.json` | Real sessions |
| omp | `.omp/hooks/pre/vulcan-guards.ts` | Real model, partial |
| pi | `.pi/extensions/vulcan-guards.ts` | SDK with scripted provider |
| Antigravity | `vulcan-guards` entry in `.agents/hooks.json` | CLI, partial |
| Codex | Hook in `.codex/hooks.json` | **NOT VERIFIED** |
| Cursor | Reads `.claude/settings.json` | **NOT VERIFIED** |
| Copilot | Reads `.claude/settings.json` | **NOT VERIFIED** |

- `vulcan project sync --agents <list>` chooses which agents get entries.
- On Antigravity, `deny` holds, but `--dangerously-skip-permissions` approves `ask`.
- On Codex, trust the hook in `/hooks`; asks show as deny.
- On pi, trust the project first.
- **NOT VERIFIED** means built from docs and unit tests only, never run in that agent.

See [Hooks reference](/references/hooks/) for per-agent gaps and details.

## Your own hooks

Add project hooks under `agent.claude.settings.hooks` in `.configs/vulcan.config.mts`, using Claude Code's settings shape. `vulcan project sync` merges them into `.claude/settings.json`.

## See also

- [Hooks reference](/references/hooks/)
- [Coding agents](/references/agents)
