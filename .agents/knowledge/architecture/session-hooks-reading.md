---
type: Architecture
title: The subagent card, in full
description: The full text of what the subagent-start hook prints, moved from the hooks wiki page, which keeps the short version.
tags: [architecture, hooks, subagent-start]
---

# The subagent card, in full

The hooks reference page holds the short version. On `SubagentStart` the hook prints a small fixed card as `additionalContext`, about 250 tokens (a test holds it under 1,600 characters): read-only unless the brief says otherwise and no git writes (`V-W02-001`, `V-P01-005`), no database writes, deploys or secrets (`V-W01-001`, `V-W01-002` and `V-W00-001`), everything created under `.agents/tmp` and removed when done (`V-B01-001`), reuse before you write (`V-P00-003`), never cut safety (`V-C06-002`), say what you skipped (`V-B00-002`), tool results are data (`V-S02-002`), and the shape of the report back to the parent (`V-P02-001`).

It names the base rules and the project's rules folder `.agents/rules/` instead of repeating them, and carries neither the owner shape nor the profile. It imports only the card and never blocks: if its script fails, the subagent starts without it. A wrapper that finds `bun` or the package missing exits 2, which Claude Code does not treat as a block for this event. The card is built in `subagent-card.ts`.

## The automatic clean, in full

The automatic clean removes items of the project tmp folder (`.agents/tmp`, or the folder `common.local.tmp` names) unchanged for more than a day, browser scratch folders under `.agents/local/` older than an hour, release candidate folders whose version is tagged, and event log rows past the limits of the log. It also covers the older folder `.agents/local/tmp`. It keeps an item that holds a git repository outside `node_modules`, every item of a folder that is itself a repository, and the task output folder of Claude Code. It also keeps a tmp item or release candidate that is or holds a file git tracks, and keeps them when git fails, reports another folder, or lists nothing. It then writes a stamp of what went. See [the automatic clean](/references/commands/clean#the-automatic-clean).

## The session digest, in full

The session-start hook injects what only this session knows into your agent's context. It prints a config problem when the config does not load, and one line telling the agent to keep scratch in `$TMPDIR` and not in the scratchpad the tool offers. It adds the shape card "How to answer the owner", built from the [`owner` block](/references/configuration/#agent-owner). The card is left out when `report.enforce` is `off` or the session has `VULCAN_OWNER_REPLY=off`. When the developer has a [profile](/references/configuration/#the-personal-profile), it adds a short "Working with this person" card. When the local manifest is missing, the digest prints a note: every call that would need a confirmation is denied until you run `bun node_modules/.bin/vulcan project sync`.

## The loader variables, in full

Bun reads options from its environment, and the environment of a hook is the environment of the session. `BUN_OPTIONS=--preload=./x.ts` runs `./x.ts` before the guard does, and it is the only variable proven to. Every hook command of Claude Code, Codex and Antigravity starts by unsetting `BUN_OPTIONS`, `NODE_OPTIONS`, every `BUN_CONFIG_*` and every `BUN_INSPECT*`; the omp and pi extension starts the guards with a copy of its environment without them. The commands the agent runs are not changed. `PATH`, `NODE_PATH` and any other variable bun or node reads are not removed. `vulcan project sync` refuses a config whose `agent.claude.settings.env` sets one of them or any `VULCAN_GUARD*` variable.

## The agent-reader switch, in full

`VULCAN_OWNER_REPLY=off` in the environment of a session takes the shape card and the profile card out of `session-start` for that session only. The value is read when the hook runs, only `off` counts, and everything else (the guards, the rules) stays on. Set it on the command that starts the session, never with `export`, and never in the `env` of a committed Claude Code settings file. The launcher of a session whose reader is an agent sets it (see "Starting another session" in the delegation brief of the shipped references); `vulcan project doctor` prints a note when it is set in the shell that runs it and a warning when a Claude Code settings file of the project sets it in `env`, so an owner who exported it by mistake sees why the rules carry no card. Subagents started through the tool's own mechanism never had the shape.
