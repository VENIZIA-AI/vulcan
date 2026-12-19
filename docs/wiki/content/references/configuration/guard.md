---
title: guard configuration
description: Reference for guard.toolOwnedPaths, guard.outside, guard.asks, guard.writes.commands, guard.git.askPush, guard.runners.allow, and guard.antigravity.runWorkflow.
difficulty: intermediate
---

# guard configuration

The `guard` group configures the write, git, runner, and tool guards that run before agent actions.
Return to the [Configuration overview](/references/configuration/) for loading rules and environment variables.

## guard

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `toolOwnedPaths` | `string[]` | `[]` | Absolute globs of tool-managed stores allowed by `guard-outside` |
| `outside` | `'ask' \| 'deny'` | `'ask'` (`'deny'` in `venizia`) | Action on writes outside the project (`V-B01-001`) |
| `asks` | `'ask' \| 'deny'` | `'ask'` | Action for any call that would ask a human |
| `writes.commands` | `Array<object>` | `[]` | Extra project commands `guard-writes` asks about |
| `git.askPush` | `string[]` | `[]` | Branch patterns a plain `git push` asks about |
| `runners.allow` | `string[]` | `[]` | Unscoped package names allowed for runner commands |
| `antigravity.runWorkflow` | `{ use: boolean }` | `{ use: false }` | Allows Antigravity's `run_workflow` tool when `true` |

`writes.trustedScripts` is refused; delete it if a config still sets it.

`vulcan project sync` writes these settings into `.agents/local/vulcan.manifest.json`, which the hooks read at runtime.
Run `vulcan project sync` after any change.

> [!WARNING]
> Setting `VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny` in the launch environment overrides the manifest and ignores `guard.toolOwnedPaths`, `guard.runners.allow`, and `guard.antigravity.runWorkflow`.
> Hooks run with `bun --no-env-file --config=/dev/null` so project `.env` or `bunfig.toml` files cannot disable guards.

How manifest and config failures affect guards:

- **Invalid config:** `vulcan project sync` fails, and the previous manifest remains active.
- **Missing manifest with a config file:** sets both `asks` and `outside` to `'deny'` until `vulcan project sync` runs.
- **Unreadable manifest:** sets `asks` to `'deny'` and leaves `outside` as `'ask'` until repaired or re-synced.

`guard` is a drift guard, not a hard boundary.
`guard-outside` denies agent writes to policy files and package files (see [the files the guards protect](/references/hooks/guard-outside#the-files-the-guards-protect)).

### guard.toolOwnedPaths

Absolute globs for stores a tool manages itself; `~` and `$NAME` are allowed.
Patterns containing an unset variable allow nothing.

Entries extend the built-in allow list:

- Package manager caches (`$BUN_INSTALL/install/**`, `~/.bun/install/**`, `~/.npm/_cacache/**`, `~/.npm/_logs/**`, `~/.pnpm-store/**`, `~/.local/share/pnpm/store/**`, `~/.yarn/berry/cache/**`, `~/.yarn/cache/**`)
- Runtime directory (`$XDG_RUNTIME_DIR/**`)
- Claude memory and plans folders (`$CLAUDE_CONFIG_DIR/projects/*/memory/**`, `~/.claude/projects/*/memory/**`, `$CLAUDE_CONFIG_DIR/plans/**`, `~/.claude/plans/**`)
- Device files (`/dev/null`, `/dev/stdout`, `/dev/stderr`, `/dev/tty`)

Git config files (such as `~/.gitconfig`) and directories on `PATH` (such as `~/.bun/bin`) are not in the built-in list.
Protected policy files are always denied even if matched by `toolOwnedPaths`.

### guard.outside

Controls how `guard-outside` handles writes outside the project root (`V-B01-001`).

- `ask` prompts the owner.
- `deny` refuses the write and suggests the project tmp folder (`<tmp>/<task>/`, where `<tmp>` is `common.local.tmp` from `.agents/local/profile.json`, else the manifest's `tmp` entry rendered from config, else `.agents/tmp`), plus `.agents/local/worktrees/` for worktrees and `.agents/local/clones/` for clones.
- Unparseable shell lines (such as a variable target that cannot be resolved) are denied in both modes, never asked.
  Literal same-line assignments (`S=dir; ... > $S/a`, `export X=dir`, `for i in 1 2`) are resolved first.
- Set `deny` when running an agent in auto mode, because asks can be approved without human review.

### guard.asks

Controls whether guards prompt or refuse any call that requires human confirmation.

- `ask` leaves the call to the owner.
- `deny` refuses every call that would ask and notes that asks are denied. This covers:
  - `guard-writes` commands (`V-W01-001`, `V-W01-002`) and `guard.writes.commands`
  - pushes matching `git.askPush` and `git push --mirror`
  - `git reset --hard`, force-pushes to unprotected branches, and force-deletes of unmerged branches
  - writes outside the project
  - unreadable hook inputs, guard crashes, and timeouts

Use `outside` when you only want to block out-of-project writes.
Set `VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny` in the launch shell (see [Environment variables](/references/configuration/#environment-variables)), never in `.claude/settings*.json`.

### guard.writes.commands

Extra project commands that `guard-writes` asks about alongside its built-in table.

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `rule` | `'V-W01-001' \| 'V-W01-002'` | required | Database write (`V-W01-001`) or deploy (`V-W01-002`) |
| `what` | `string` | required | Short action label shown when asking, 1 to 120 chars |
| `pattern` | `string` | required | JavaScript regex, 1 to 500 chars; invalid regex fails config |
| `ignoreCase` | `boolean` | `false` | Match `pattern` case-insensitively when `true` |

The legacy rule IDs `V-W-02` (maps to `V-W01-001`) and `V-W-03` (maps to `V-W01-002`) are accepted until `0.6.0`.

### guard.runners.allow

Unscoped package names that package runners (`bunx`, `bun x`, `bun create`, `bun add -g`, `npx`, `npm exec`, `npm x`, `npm init`, `npm create`, `pnpx`, `pnpm dlx`, `pnpm create`, `yarn dlx`, `yarn create`, also behind `corepack`) may run in this project, such as `shadcn`.

- Names use lowercase letters, digits, `.`, `_`, and `-` (or `@scope/name`, though scoped packages need no entry).
- A version or tag suffix (`shadcn@latest`) is allowed; package aliasing (`shadcn@npm:ardor`) is refused.
- Unlisted unscoped packages (and scoped packages with disallowed version specs such as `npm:` or `github:` aliases) are refused by `vulcan check runners` and by the runner guard (`RunnerGuard`, run in the `git` guard stage under `V-S01-002`). Any scoped package `@scope/name` with a plain version or tag passes.

### guard.antigravity.runWorkflow

`{ use: false }` (default) denies Antigravity's `run_workflow` tool because its Python script cannot be read by the guards (`V-W00-001`).
`{ use: true }` lets it run.

Because the Python script can edit any file including guard policy, `vulcan project doctor` warns (`run-workflow`) when this switch is on.
`vulcan project sync` writes it to the manifest only when enabled.
It is ignored whenever `VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny` is set in the launch environment.

### guard.git.askPush

Branch patterns that a plain `git push` asks about in `guard-git`.
Use `*` as a wildcard. Only letters, digits, `.`, `_`, `/`, `*`, and `-` are allowed.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  guard: {
    toolOwnedPaths: ['/srv/build-cache/**', '~/.cache/my-tool/**'],
    outside: 'deny',
    writes: {
      commands: [{ rule: 'V-W01-002', what: 'deploying', pattern: '\\bmake deploy-' }],
    },
    git: { askPush: ['develop', 'main'] },
    runners: { allow: ['shadcn'] },
  },
} satisfies VulcanConfigType;
```
