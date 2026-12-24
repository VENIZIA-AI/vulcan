---
title: guard configuration
description: Reference for guard.toolOwnedPaths, guard.outside, guard.asks, guard.writes.commands, guard.git.askPush, guard.runners.allow, and guard.antigravity.runWorkflow.
difficulty: intermediate
---

# guard configuration

The `guard` group configures the write, git, runner, and tool guards that run before agent actions. Return to the [Configuration overview](/references/configuration/) for loading rules and environment variables.

## guard {#guard}

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `toolOwnedPaths` | `string[]` | `[]` | Absolute globs of tool-managed stores allowed by `guard-outside` |
| `outside` | `'ask' \| 'deny'` | `'ask'` (`'deny'` in `venizia`) | Action on writes outside the project (`V-B01-001`) |
| `asks` | `'ask' \| 'deny'` | `'ask'` | Action for any call that would ask a human |
| `writes.commands` | `Array<object>` | `[]` | Extra project commands `guard-writes` asks about |
| `git.askPush` | `string[]` | `[]` | Branch patterns a plain `git push` asks about |
| `runners.allow` | `string[]` | `[]` | Unscoped package names allowed for runner commands |
| `antigravity.runWorkflow` | `{ use: boolean }` | `{ use: false }` | Allows Antigravity's `run_workflow` tool when `true` |

`writes.trustedScripts` is refused; delete it. `vulcan project sync` writes these settings into `.agents/local/vulcan.manifest.json`; run `sync` after every change.

> [!WARNING]
> Setting VULCAN_GUARD_ASKS=deny or VULCAN_GUARD_OUTSIDE=deny in the launch environment overrides the manifest and ignores `guard.toolOwnedPaths`, `guard.runners.allow`, and `guard.antigravity.runWorkflow`.
> Hooks run with `bun --no-env-file --config=/dev/null`, so project `.env` or `bunfig.toml` files cannot disable guards.

Manifest failure modes:

- **Invalid config:** `vulcan project sync` fails; previous manifest stays active.
- **Missing manifest with a config file:** sets both `asks` and `outside` to `'deny'` until `sync` runs.
- **Unreadable manifest:** sets `asks` to `'deny'` and leaves `outside` as `'ask'`.

`guard` is a drift guard, not a hard boundary. `guard-outside` always denies agent writes to protected policy and package files ([protected files](/references/hooks/guard-outside#the-files-the-guards-protect)).

### guard.toolOwnedPaths

Absolute globs (`~` and `$NAME` allowed; unset variables allow nothing) extending the built-in allow list:

- Package caches: `$BUN_INSTALL/install/**`, `~/.bun/install/**`, `~/.npm/_cacache/**`, `~/.npm/_logs/**`, `~/.pnpm-store/**`, `~/.local/share/pnpm/store/**`, `~/.yarn/berry/cache/**`, `~/.yarn/cache/**`
- Runtime dir: `$XDG_RUNTIME_DIR/**`
- Claude memory/plans: `$CLAUDE_CONFIG_DIR/projects/*/memory/**`, `~/.claude/projects/*/memory/**`, `$CLAUDE_CONFIG_DIR/plans/**`, `~/.claude/plans/**`
- Device files: `/dev/null`, `/dev/stdout`, `/dev/stderr`, `/dev/tty`

Git config (`~/.gitconfig`) and `PATH` dirs (`~/.bun/bin`) are not built in. Protected policy files stay denied even if matched.

### guard.outside

Controls writes outside the project root (`V-B01-001`). `'deny'` refuses them and suggests `<tmp>/<task>/`, `.agents/local/worktrees/`, or `.agents/local/clones/`. Unparseable shell lines (such as unresolvable variable targets) are denied in both modes; literal same-line assignments (`S=dir; ... > $S/a`, `export X=dir`, `for i in 1 2`) resolve first. Use `'deny'` in auto mode.

### guard.asks {#guard-asks}

`'deny'` refuses every call that would prompt a human: `guard-writes` commands (`V-W01-001`, `V-W01-002`, `guard.writes.commands`), `git.askPush` targets, `git push --mirror`, `git reset --hard`, force-pushes to unprotected branches, force-deletes of unmerged branches, outside writes, unreadable hook inputs, guard crashes, and timeouts.

### guard.writes.commands

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `rule` | `'V-W01-001' \| 'V-W01-002'` | required | Database write (`V-W01-001`) or deploy (`V-W01-002`) |
| `what` | `string` | required | Label shown when asking, 1 to 120 chars |
| `pattern` | `string` | required | Valid JavaScript regex, 1 to 500 chars |
| `ignoreCase` | `boolean` | `false` | Case-insensitive match |

Legacy IDs `V-W-02` (`V-W01-001`) and `V-W-03` (`V-W01-002`) remain accepted until `0.6.0`. Note that `sync` writes `V-W-02`/`V-W-03` into the manifest until `0.6.0` for compatibility with pinned hooks.

### guard.runners.allow {#guard-runners-allow}

Unscoped package names allowed for runner commands (`bunx`, `bun x`, `bun create`, `bun add -g`, `npx`, `npm exec`, `npm x`, `npm init`, `npm create`, `pnpx`, `pnpm dlx`, `pnpm create`, `yarn dlx`, `yarn create`, including behind `corepack`).

- Lowercase letters, digits, `.`, `_`, `-` (or `@scope/name`; scoped packages pass automatically with a plain version or tag).
- Version/tag suffixes (`shadcn@latest`) pass; aliasing (`shadcn@npm:ardor`, `github:` specs) is refused.
- Unlisted unscoped packages and disallowed specs are refused by `vulcan check runners` and `RunnerGuard` (`V-S01-002`).

### guard.antigravity.runWorkflow {#guard-antigravity-runworkflow}

`{ use: false }` (default) denies Antigravity's `run_workflow` tool because its Python script cannot be read (`V-W00-001`). `{ use: true }` enables it, triggers a `run-workflow` warning in `vulcan project doctor`, and is written to the manifest only when on. Ignored when `VULCAN_GUARD_ASKS=deny` or `VULCAN_GUARD_OUTSIDE=deny` is set.

### guard.git.askPush

Branch patterns matched by a plain `git push` in `guard-git`. Wildcard `*` allowed; valid characters are letters, digits, `.`, `_`, `/`, `*`, and `-`.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  guard: {
    toolOwnedPaths: ['/srv/build-cache/**'],
    outside: 'deny',
    writes: { commands: [{ rule: 'V-W01-002', what: 'deploying', pattern: '\\bmake deploy-' }] },
    git: { askPush: ['develop', 'main'] },
    runners: { allow: ['shadcn'] },
  },
} satisfies VulcanConfigType;
```
