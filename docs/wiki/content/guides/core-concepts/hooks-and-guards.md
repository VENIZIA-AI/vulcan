---
title: Hooks and guards
description: Understand what the guard hooks stop, when they ask or refuse, which coding agents run them, and where they stop helping.
---

# Hooks and guards

A rule written in a file can be forgotten mid-session. A guard is a hook that runs before the agent acts, reads the command or the file path, and asks you or refuses. A hook is a small script the agent runs at a fixed point in its work.

```bash
$ echo '{"tool_name":"Bash","tool_input":{"command":"kubectl apply -f deploy.yaml"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This command looks like an action the base rules reserve for a human:\n  - V-W01-002: deploying or hot-applying to a cluster\n\nThe rules reject \"it is only dev\", \"it is only a test row\" and \"it is reversible\".\nProduce the script, the SQL or the manifest and hand it over instead of running it."},"permissionDecision":"ask","permissionDecisionReason":"..."}
```

The reason is shown to you. This answer carries `permissionDecision` twice, under `hookSpecificOutput` for Claude Code and at the top level for Copilot.

## The guards

### guard-writes

`guard-writes` checks Bash commands against a table and asks you before the ones that match.

- It asks about, for example, a database write, a migration, a deploy, a cloud resource change or an HTTP request that sends data. Your project adds its own commands in `guard.writes.commands`.
- It does not read the scripts a command runs.
- How unreadable input is handled depends on the agent integration; do not rely on an ask.

The rule IDs are `V-W01-001` and `V-W01-002`. The [guard-writes reference](/references/hooks/#guard-writes) has more.

### guard-git

`guard-git` guards against `git` and `gh` commands that lose history or a protected branch.

It refuses, for example:

- deleting, renaming or force-pushing `develop` or `main`, and `gh pr merge --delete-branch` on a pull request headed by one of them;
- `gh pr create` without `--base`;
- a blanket stage, such as `git add -A`, of more than 50 changed paths;
- some commands that fetch a package by name, and commands that change or replace the installed guard package;
- a command line it cannot read in full;
- in a project that logs events and has a `project.key`, some commits and pull requests with no flow (`V-P02-002`).

It asks about, for example, `reset --hard`, `branch -D` of an unmerged branch, other force-pushes, `git push --mirror` and a push to a branch listed in `guard.git.askPush`.

The [guard-git reference](/references/hooks/#guard-git) has more.

### guard-outside

`guard-outside` guards against files, worktrees and clones created outside the project.

- It asks (`V-B01-001`), or denies when `guard.outside` or `guard.asks` is `deny`.
- It denies, for example, a part of a call that it reports as unreadable, a recognised write into the agent tool's scratchpad folder, and a write it reads to a file the guards take their policy from.
- How unreadable input is handled depends on the agent integration; do not rely on an ask.

The [guard-outside reference](/references/hooks/#guard-outside) has more.

### The other hooks

`session-start` prints a short digest, a summary of the session setup, into the session. It can hold a config problem, a "Setup missing" note, the scratch folder line and the owner cards. In Claude Code, it also exports `TMPDIR` (`.agents/tmp` by default) into every Bash command ([Temporary files](/references/agents#temporary-files)).

`subagent-start` gives every subagent a small rules card. The shape of replies to the owner is a card in the digest, not a check ([The owner and the reply shape](/guides/core-concepts/owner-and-replies)). Each hook is described in the [Hooks reference](/references/hooks/).

`vulcan project sync` writes `.agents/local/vulcan.manifest.json` and `.agents/atlas.manifest.json` from the config (`atlas.manifest.json` only in a repository that publishes), and `vulcan project doctor` fails a copy that is stale or edited by hand ([The generated manifest](/references/hooks/#the-generated-manifest)).

### When every ask is held

An ask becomes a denial in each of these cases: `guard.asks` is `deny`; `VULCAN_GUARD_ASKS=deny` is set in the environment the agent starts from; the local manifest cannot be read; or a project with a config has no local manifest. VULCAN is built to turn some asks into denials under Cursor. This is **NOT VERIFIED** and does not cover every failure.

`VULCAN_GUARD_OUTSIDE=deny`, and a missing manifest in such a project, also make `guard-outside` deny an outside write.

## Your own deploy and migrate commands

The guards know a fixed list of commands (`kubectl apply`, `docker compose up`, `db:migrate`, and the others). A project whose deploys are `make deploy-develop-*` or whose migrations are `bun run migrate:up` lists them in the config (`guard.writes.commands`).

It also lists the branches a plain `git push` should ask about (`guard.git.askPush`). `vulcan project sync` writes both to the manifest and the guards ask on a match, inside compound commands too.

How to write them, and a Claude Code only second layer through `permissions.ask`, are in the [guard-writes reference](/references/hooks/guard-writes#your-own-commands).

## What the guards are not

They are meant for accidental and drifting commands: a force-push because a flag looked right, or a write outside the project because a path was relative. They are not a sandbox. A shell is a language no hand-written parser reads completely, and each review of the parser has found spellings it missed. See the [Hooks reference](/references/hooks/).

When `guard-git` or `guard-outside` cannot read a line in full, it denies the command. `guard-writes` asks only for the commands it can name.

Permission rules (`permissions.deny`) and the `read-only` option of `V-W02-001` add layers, but none of them is complete. For anything that must never happen, use a control the agent cannot change, such as branch protection on the remote.

## When a hook cannot run

A guard that cannot run may not protect a call. What happens depends on the guard and on the agent, so do not take a missing warning as proof that a guard ran.

Run `vulcan project doctor` after an install, a sync or an upgrade. Read what it reports, and check each suggested command before you run it: some change or remove files. Doctor checks the files in your project, such as the generated agent settings and the manifest. It does not show that your agent runs the hooks.

The [Hooks reference](/references/hooks/) has sections for [omp and pi](/references/hooks/#the-guards-on-omp-and-pi), [Antigravity](/references/hooks/#the-guards-on-antigravity) and [Codex, Cursor and Copilot](/references/hooks/#the-guards-on-codex-cursor-and-copilot). Some failure details depend on the agent and may be out of date, so do not rely on them for protection. Behaviour marked **NOT VERIFIED** has not been checked.

`VULCAN_GUARDS=off` switches off the git, outside, runner and flow guards for a session, on every agent; it does not switch off the guard on database writes and deploys (`V-W01-001`, `V-W01-002`). Do not rely on the other guards while it is set. Set it only for the command that needs it.

## Which agents run them

| Agent | How the guards run | Checked |
|---|---|---|
| Claude Code | Hooks in `.claude/settings.json` | Real sessions |
| omp | `.omp/hooks/pre/vulcan-guards.ts`, written by `vulcan project sync` | omp 18.8.9 with a real model |
| pi | `.pi/extensions/vulcan-guards.ts`, written by `vulcan project sync` | pi 1.4.0, scripted provider (see below) |
| Antigravity | A `vulcan-guards` entry in `.agents/hooks.json`, written by `vulcan project sync` | `agy` 1.4.7 (see below) |
| Codex | A hook in `.codex/hooks.json`, written by `vulcan project sync` (see below) | **NOT VERIFIED** |
| Cursor | Reads the Claude hooks in `.claude/settings.json` | **NOT VERIFIED** |
| Copilot (CLI and VS Code) | Reads the Claude hooks in `.claude/settings.json` | **NOT VERIFIED** |

Notes on the table:

- A version under Checked covers a few calls, not every path; the Hooks reference says what was not verified for [omp and pi](/references/hooks/#the-guards-on-omp-and-pi) and [Antigravity](/references/hooks/#the-guards-on-antigravity).
- pi asks you to trust the project first. It was checked through its SDK with a scripted provider, not a real model.
- Antigravity: a `deny` holds; `agy --dangerously-skip-permissions` approves an `ask`.
- Codex runs its hook after you trust it in `/hooks`. It cannot ask, so an ask is shown as a deny.

NOT VERIFIED means built from the agent's documentation and unit tests, and never run in that agent. omp and pi run all three guards: `guard-writes`, `guard-git` and `guard-outside`. Choose your agents with `vulcan project sync --agents <list>` ([Coding agents](/references/agents)).

## Your own hooks

Put a project hook under `agent.claude.settings.hooks` in `.configs/vulcan.config.mts`, in Claude Code's own settings shape; `vulcan project sync` merges it into `.claude/settings.json` next to the shipped ones:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    claude: {
      settings: {
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'bun .agents/hooks/check-lint.ts' }] },
          ],
        },
      },
    },
  },
} satisfies VulcanConfigType;
```

## See also

- [Hooks reference](/references/hooks/)
- [Coding agents](/references/agents)
