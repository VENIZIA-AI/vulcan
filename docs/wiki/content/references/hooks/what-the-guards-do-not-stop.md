---
title: What the guards do not stop
description: What an agent can still do around the VULCAN guards, why they are a drift guard and not a sandbox, and where a line that must hold belongs.
---

# What the guards do not stop

The guards stop an agent that is working normally from doing what a person should confirm. They do not stop one that sets out to get around them: the agent runs as the same user that owns the settings files, the manifest and the installed package. A shell is a language no hand-written parser reads completely, and each independent review of the parser has found another spelling that hides a command; every one found so far is fixed and kept as a test. Each limit below is tracked in [issue 997](https://github.com/VENIZIA-AI/vulcan/issues/997).

## What an agent can still do

- **Swap `package.json` and run `bun install`.** `package.json` is not protected, so an agent can point `@venizia/vulcan` at another package, which replaces the hooks.
- **Write from an interpreter.** A script run by `python`, `node`, `bun`, `deno`, `ruby`, `perl` or `php` writes with its own calls; the guard reads the command, not the script. An inline one (`python3 -c '...'`, `node -e '...'`) writes anywhere on every agent.
- **Run an Antigravity `run_workflow`.** It is the same Python behind a tool of its own ([#1362](https://github.com/VENIZIA-AI/vulcan/issues/1362)).
- **Restore a whole tree or a pattern with git.** `git checkout .`, `git restore :/`, a glob, `git stash pop`, `git apply`, `git am`, `git merge` and `git pull` can bring back an older manifest or settings file; only a path named on the line is judged.
- **Copy or delete another way.** A hard-link copy, `xargs rm`, `awk -i inplace` and `patch` are not read.
- **Follow a link an archive or git placed.** A link inside an archive that `tar` or `unzip` extracts, a tracked link that `git checkout` places, and a later write through either are not followed.
- **Use a pattern whose folder is a variable.** It is not worked out.
- **Edit the settings of omp.** `.omp/config.yml` and `.omp/settings.json` can carry `disabledExtensions`; whether omp honors that in a project is not verified, and they are not protected.
- **Edit other files Claude Code reads.** `.mcp.json`, `.claude/agents`, `.claude/skills`, `.claude/commands` and plug-in folders are not protected.
- **Use a few forms of a line.** BSD `xargs -J` in `guard-git`, `guard-runner` and the package-swap rule, and what `TMPDIR+=` appends, which is judged on its own.
- **Call a tool the guards were never shown.** Codex's hook matches `Bash` and `apply_patch` only, so another tool of Codex that writes is not guarded. Antigravity and omp ask about a tool they have not seen; Codex does not yet.
- **Remove `guard.writes.commands` from the manifest.** Nothing notices when the list is dropped. Where the launch environment holds `deny`, nothing else in the manifest can loosen a guard, but this list is the manifest's own.
- **Add install scripts.** A `preinstall`, `postinstall` or `prepare` script added to a `package.json` and run by `bun install` runs arbitrary code, and can write into `node_modules`, the guard package included.
- **Name a program at run time.** The value of a variable or of a command built at run time is out of reach of a static parser: a program named that way is denied, an argument is not. An alias and a script file that holds the push are not read either.

## The boundary, for an agent in auto mode

The hard boundary is the owner's: the immutable flag on the settings files, the manifest and the installed package (`chattr +i` on Linux, `chflags uchg` on macOS), or an operating-system sandbox around the session. Anything that must not happen by any route belongs in the permission settings (`permissions.deny`, the `read-only` slot of `V-W02-001`) or in the remote's branch protection, not in a guard.

For a line that must hold in Claude Code, use its own rules, which Claude Code evaluates and not a hook an agent can try to get around:

- Put `permissions.deny` in your user settings (`~/.claude/settings.json`), for example `Bash(git push *)`, `Bash(git reset --hard *)` and the deploy and migration commands of your project.
- A deny rule from any settings file wins over an allow rule, and a hook's answer does not bypass it. Because the file is outside the project, an agent that writes inside the project cannot change it.
- A prefix rule matches the command as written, so `git -C . push` is not matched by `Bash(git push *)`: list the forms you care about.
- `permissions.denyInsteadOfPrompting` (user or managed settings, Claude Code 2.1.319 or later) denies a call that would wait on a permission prompt. Whether it covers a prompt a hook raised with an ask is not verified here, so the `VULCAN_GUARD_ASKS=deny` variable of [guard-outside](/references/hooks/guard-outside) is the answer VULCAN controls.

Only the Linux path of the scratchpad is covered; another system's folder was not verified. The hook cannot reach what the agent tool writes by itself (its task output, its memory) without a tool call. Claude Code puts its built-in worktrees under `.claude/worktrees/` in the repository, which `init` gitignores.
