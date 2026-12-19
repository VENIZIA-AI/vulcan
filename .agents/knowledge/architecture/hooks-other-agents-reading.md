---
type: Architecture
title: Hooks on other agents, probe records
description: The dated probe runs behind the omp, pi and Antigravity sections of the hooks reference, with the agent versions and fixtures they used.
tags: [architecture, hooks, omp, antigravity]
---

# Hooks on other agents, probe records

The wiki page "Hooks on other agents" holds what a user needs and what was not verified. These are the runs it was written from.

**Checked on 2026-10-25, on a Linux laptop, in a scratch project with a local bare remote:** omp 18.8.9 with a real model refused `git push -f origin main` (`V-W00-001`) and a write outside the project (`V-B01-001`) and ran `git status`; before the file existed the same push reached git and the same write happened. Pi 1.4.0 had no provider credentials there, so a real pi session was driven with pi's own scripted faux provider, and the file in `.pi/extensions/` refused the same two calls.

**Checked on 2026-12-07 with omp 19.0.1** (print mode): one real session with a model listed the tools omp has and showed the payload of each event the extension reads (`tool_result` carries the tool name, the input and `isError`; the session id comes from `context.sessionManager.getSessionId()`); omp loaded the file from `.omp/hooks/pre/`, and a second run with a model omp refused still started the session and wrote its `session-start` line to `.agents/local/vulz.db` from the real hook.

**Checked on 2026-10-25 with `agy` 1.4.7, in a scratch project with a local bare remote, print mode with the flag above:** before the hook, `git push -f origin main` reached git and the write outside the project happened; with it, the push is refused (`tool call denied by pre-tool hook`, `V-W00-001`) although `.git/info/exclude` lists the file, and `git status --short` runs. **Checked on 2026-12-06 with `agy` 1.5.25** (print mode, `--mode accept-edits`, a scratch project): the file tools are `write_file` (`Path`, `Content`), `edit_file` (`Path`, with `Target` and `Replacement` or a list `Edits`) and `read_file` (`Path`); a hook that prints `{"decision":"deny","reason":"..."}` stops `write_file` ("tool call denied by pre-tool hook") and no file is made. Until this release the matcher named the 1.4 tools, so those writes reached no guard; a call of those tools whose path or command cannot be read asks. agy ignores the whole hooks file, silently, when a `SessionStart` or `Stop` item is a matcher group and not a flat command hook; `vulcan project doctor` reports that (`agent-hooks`). The tests use payloads recorded in that run (`src/__tests__/fixtures/antigravity-pretooluse.json`).

**Checked on 2026-12-07 with `agy` 1.5.25** (print mode, `--mode accept-edits`, a scratch project with `board.events.hooks.use` on and `guard.outside: 'deny'`, the hooks file as `vulcan project sync` writes it, both keys): agy loaded it (`loaded 3 named hooks`, no `Failed to parse hooks file`), a `write_file` outside the project was denied with VULCAN's reason, the model quoted the board line, and the log holds one `session-start` row by `antigravity:` and the start of the conversation id. One run, not a suite.

**Checked on 2026-12-17 with omp 19.0.1** (print mode, a real model): the first `write` of `src/e.ts` was refused with the line, the model ran the lookup and wrote again, and the second file of the same kind went through at once.

The Antigravity tests use payloads recorded in the 1.5.25 runs (`src/__tests__/fixtures/antigravity-pretooluse.json`, `src/__tests__/fixtures/antigravity-events-1.5.25.json`). The omp and pi extensions are `base/extensions/vulcan-guards.ts` and `base/extensions/vulcan-events.ts`, run with `base/hooks/guard.ts omp`, `event.ts omp` and `rules-before-edit.ts omp`; the Antigravity supervisor is `base/hooks/antigravity-guards.ts` over `base/hooks/guard.ts antigravity`, with the tool list `AntigravityTools` in `src/hooks/guard-tools.ts` and the payload map in `src/events/event-input.ts`; the Codex supervisor is `base/hooks/codex-guards.ts` over `base/hooks/guard.ts codex`.
