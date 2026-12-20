---
title: Hooks and guards
description: Understand what the guard hooks stop, when they ask or refuse, which coding agents run them, and where they stop helping.
---

# Hooks and guards

A guard is a hook that runs before the agent acts. It reads the command or file path, then asks you first or refuses the call.

For example, when the agent tries to run `kubectl apply -f deploy.yaml`, the guard stops the command and asks you to confirm.

## The guards

### guard-writes

Checks Bash commands against a table of protected actions (`V-W01-001`, `V-W01-002`). It asks before database writes, migrations, deploys, cloud resource changes, and HTTP requests that send data. It also asks before commands you list in `guard.writes.commands`.

It does not read the contents of scripts a command runs. See [guard-writes reference](/references/hooks/#guard-writes).

### guard-git

Guards `git` and `gh` commands against risky history and branch changes. See [guard-git reference](/references/hooks/#guard-git).

- **Refuses:** deleting, renaming or force-pushing `develop` or `main`, `gh pr create` without `--base`, and a line it cannot read. The [reference](/references/hooks/#guard-git) lists the rest.
- **Asks:** `reset --hard`, `branch -D` on an unmerged branch, other force-pushes, and `git push --mirror`.
- **Asks:** pushes to branches listed in `guard.git.askPush`.

### guard-outside

Guards against files, worktrees, and clones created outside the project (`V-B01-001`). By default it asks before allowing them. It denies them instead when `guard.outside` or `guard.asks` is set to `deny`.

It always denies writes to guard policy files and recognized agent scratchpad folders. It also denies calls with parts it cannot read. See [guard-outside reference](/references/hooks/guard-outside).

### The other hooks

- `session-start` prints a short session digest and sets `TMPDIR` on Claude Code.
- `subagent-start` gives each subagent a small rules card when it starts.

### When every ask is held

An ask turns into a hard denial when strict mode is enabled (`guard.asks` or `VULCAN_GUARD_ASKS` is `deny`). It also turns into a denial when the local manifest is missing or unreadable in a project with a config, and where the agent cannot ask (Codex and Cursor print an ask as a deny).

See [When an ask becomes a denial](/references/hooks/#when-an-ask-becomes-a-denial) for the full list of causes.

## Your own deploy and migrate commands

List project deploys or migrations in `guard.writes.commands`, such as `make deploy-develop-*` or `bun run migrate:up`. List protected push branches in `guard.git.askPush`.

Run `vulcan project sync` after changing them so the manifest updates. See [guard-writes reference](/references/hooks/guard-writes#your-own-commands) for syntax.

## What the guards are not

The guards catch accidental or drifting commands. They are not a sandbox.

When `guard-git` or `guard-outside` cannot read a line in full, it denies the command. `guard-writes` asks only for commands it recognizes.

For hard guarantees, use controls the agent cannot change, such as remote branch protection.

## When a hook cannot run

If a guard fails to run, it may not protect the call. Do not rely on an ask prompt as your only check.

Run `vulcan project doctor` after install, sync, or upgrade to verify generated files and manifests. Note that `doctor` does not prove your agent executes the hooks.

Review suggested commands before running them. Some change or remove files.

`VULCAN_GUARDS=off` disables the git, outside, runner, and flow guards for one session. It does **not** disable database-write or deploy guards (`V-W01-001`, `V-W01-002`). Set it only for the single command that needs it.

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

- `vulcan project sync` writes the non-Claude entries above. Choose agents with `vulcan project sync --agents <list>`.
- On Antigravity, `deny` holds, but `--dangerously-skip-permissions` approves `ask`.
- On Codex, trust the hook in `/hooks`; asks show as deny.
- On pi, trust the project first.
- **NOT VERIFIED** means built from docs and unit tests only, never run in that agent.

See [Hooks reference](/references/hooks/) for per-agent gaps and details.

## Your own hooks

Add project hooks under `agent.claude.settings.hooks` in `.configs/vulcan.config.mts`. Use Claude Code's settings shape. `vulcan project sync` merges them into `.claude/settings.json`.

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
