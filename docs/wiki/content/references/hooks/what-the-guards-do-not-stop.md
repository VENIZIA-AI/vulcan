---
title: What the guards do not stop
description: What an agent can still do around the VULCAN guards, why they are a drift guard and not a sandbox, and where a line that must hold belongs.
---

# What the guards do not stop

The guards stop normal drift so a human confirms risky calls. They do not stop deliberate bypass: the agent runs as the same user who owns the settings, manifest, and installed package. No static parser reads shell completely, and each parser review fix is kept as a test. Each limit below is tracked in [issue 997](https://github.com/VENIZIA-AI/vulcan/issues/997).

## What an agent can still do

- **Swap `package.json` and run `bun install`.** `package.json` is not protected, so an agent can point `@venizia/vulcan` at another package.
- **Write from an interpreter.** Scripts run by `python`, `node`, `bun`, `deno`, `ruby`, `perl`, or `php` write via their own APIs. Inline calls (`python3 -c '...'`, `node -e '...'`) write anywhere on every agent.
- **Restore a whole tree with git.** `git checkout .`, `git restore :/`, `git stash pop`, `git apply`, `git am`, `git merge`, and `git pull` can restore an older manifest or settings file; only explicit paths or plain globs are judged.
- **Copy, delete, or link another way.** `xargs rm`, `awk -i inplace`, and `patch` are not read. Writes through a hard link made in an earlier call or by a script are not followed.
- **Follow links from archives or git.** Links inside an archive (`unzip` or `tar` without `-C`) and tracked links placed by `git checkout`, plus later writes through them, are not followed.
- **Use a glob whose folder is a variable.** It is not resolved.
- **Edit omp settings.** `.omp/config.yml` and `.omp/settings.json` are not protected and can carry `disabledExtensions` (whether omp honors this in a project is not verified).
- **Edit other Claude Code files.** `.mcp.json`, `.claude/agents`, `.claude/skills`, `.claude/commands`, and plugin folders are not protected.
- **Use unparsed shell forms.** BSD `xargs -J` in `guard-git`, `guard-runner`, and package-swap checks; `TMPDIR+=` is judged on its own.
- **Call an unguarded tool.** Codex's hook matches `Bash` and `apply_patch` only, so other Codex write tools are unguarded. Antigravity and omp ask about unknown tools; Codex does not yet.
- **Remove `guard.writes.commands` from the manifest.** Nothing detects that list being dropped. Launch env `deny` prevents other manifest loosening, but this list comes only from the manifest.
- **Add install scripts.** `preinstall`, `postinstall`, or `prepare` scripts added to `package.json` run arbitrary code during `bun install` and can alter `node_modules`, including the guard package.
- **Build names at run time.** Variable or computed program names are denied, but computed arguments are not. Aliases set in an earlier call or sourced file, and script files holding a push, are not read.

## The boundary, for an agent in auto mode

Hard boundaries belong to the owner: immutable flags on settings, manifest, and installed package (`chattr +i` on Linux, `chflags uchg` on macOS), or an OS sandbox around the session. Anything that must never happen belongs in `permissions.deny` (the `read-only` slot of `V-W02-001`) or remote branch protection, not in a hook guard.

For hard limits in Claude Code, use Claude Code's own rules:

- Put `permissions.deny` in user settings (`~/.claude/settings.json`), such as `Bash(git push *)`, `Bash(git reset --hard *)`, and project deploy/migration commands.
- A deny rule in any settings file overrides allow rules and hook replies; because `~/.claude/settings.json` sits outside the project, an agent limited to the project cannot edit it.
- Prefix rules match the literal command written, so `Bash(git push *)` does not match `git -C . push`: list every form you want blocked.
- `permissions.denyInsteadOfPrompting` (user or managed settings, Claude Code 2.1.319+) denies calls that would wait on a prompt. Whether it covers a hook `ask` is not verified here; use `VULCAN_GUARD_ASKS=deny` ([Hooks](/references/hooks/#settings-that-hold-for-every-guard)) for the switch VULCAN controls.
