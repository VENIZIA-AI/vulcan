---
title: agent configuration
description: Reference for agent.list, agent.hooksFolder, agent.packs, agent.rules, agent.digest, agent.claude, agent.owner, and personal profiles.
difficulty: intermediate
---

# agent configuration

The `agent` group configures suggested coding agents, hook pinning, rule packs, rule slots, digest rules, Claude settings, and the owner reply contract. Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## agent.list

Suggested coding agents when a developer has not chosen yet in `.agents/local/profile.json` ([`vulcan project sync`](/references/commands/sync#choosing-your-agents)). `vulcan project init` does not write this key.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `list` | `string[]` | unset | Suggested agent IDs for machines without a local choice |

Accepted IDs: `claude`, `omp`, `codex`, `cursor`, `copilot-cli`, `copilot-vscode`, `antigravity`, `pi`. When `claude` is active, `vulcan project sync` writes `CLAUDE.md`, `.claude/settings.json`, and skill links in `.claude/skills/`.

## agent.hooksFolder

By default, hooks run from `node_modules/@venizia/vulcan`. Where that path links to live source being edited, a broken edit denies every tool call. Setting `hooksFolder: '.agents/guard'` points Claude Code, Codex, Antigravity hooks, and the omp/pi guard extension at `.agents/guard/node_modules/@venizia/vulcan/base/hooks/...`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `hooksFolder` | `'.agents/guard'` | unset | Run hooks from a pinned release inside `.agents/guard` |

Create `.agents/guard/package.json` with one exact `@venizia/vulcan` version and its own lockfile, and add `bun install --cwd .agents/guard --frozen-lockfile` to `prepare`. Keep `.agents/guard` separate from root dependencies so it does not link to the workspace or replace `node_modules/.bin/vulcan`.

The pinned release must include `base/hooks/guard.ts` and recognize `agent.hooksFolder`. If missing or uninstalled while synced, doctor reports [`guards-pin`](/references/commands/doctor/runtime-checks#guards-pin), and the guard denies every call except repair commands:

- `bun install` (or `bun i`)
- `bun node_modules/.bin/vulcan project sync`
- `bun install --cwd .agents/guard` (or `bun i --cwd .agents/guard`), accepted only when `guard.ts` runs from `<project>/.agents/guard/node_modules/` and cwd is the project root

On omp and pi, `vulcan-guards.ts` prints a different missing-package message and its repair check omits `--cwd .agents/guard`.

## agent.packs

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `packs` | `string[]` | `[]` | Shipped rule packs to enable and merge under project settings |

The only shipped pack is `venizia`. Unknown pack names fail validation. `vulcan project sync` writes each pack into `AGENTS.md` and merges `base/packs/<name>.config.json` under your project config ([Rule packs](/references/rules/packs)).

## agent.rules {#agent-rules}

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `rules` | `Record<string, string>` | `{}` | Map of base rule slot IDs to selected choices |

Every key must match `/^(?:V-[A-Z]\d{2}-\d{3}|(?:[A-Z]+-)?[A-Z]-\d{2}|[A-Z]\d{2}-\d{3})$/`. Base rules define slot `V-W02-001`:

- `on-user-word`: git writes happen only when you ask in conversation.
- `read-only`: `vulcan project sync` denies all 30 git write verbs in `.claude/settings.json` with no exceptions ([slot reference](/references/rules/slots#read-only-takes-no-exceptions)).

`vulcan project doctor` fails `[rule-slots]` (exit `1`) on unknown slots, invalid choices, or missing choices.

## agent.digest

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `oftenDropped` | `string[]` | `[]` (appended to 12 shipped IDs) | Rule IDs listed in the `AGENTS.md` rules block, most important first |

The block is capped at 6 KB; trailing IDs in a long list are omitted. Every ID must match `/^(?:V-[A-Z]\d{2}-\d{3}|(?:[A-Z]+-)?[A-Z]-\d{2}|[A-Z]\d{2}-\d{3})$/`. Project IDs append after the shipped list (run `vulcan config effective` to inspect it); remove shipped IDs with [`common.remove`](/references/configuration/common#common-remove).

## agent.claude

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `settings` | `Record<string, unknown>` | `{}` | Team-shared settings merged into `.claude/settings.json` |

`permissions.allow`, `.ask`, and `.deny` append to the shipped read-only allow list, companion denies, and pack entries. `vulcan project sync` tracks managed keys in `.claude/vulcan-managed.json` and removes deleted keys on the next sync. Custom `settings.hooks` append alongside shipped hooks; do not duplicate shipped registrations.

### agent.claude.settings.env

Both the schema and `vulcan project sync` refuse `env` keys matching `/^VULCAN_GUARD/` (owner choices for the launch shell) and loader variables (`BUN_OPTIONS`, `NODE_OPTIONS`, `BUN_CONFIG_*`, `BUN_INSPECT*`). Claude Code passes `settings.env` to every hook, so `BUN_OPTIONS=--preload=...` would run before a guard starts ([loader variables](/references/hooks/#the-loader-variables-the-hooks-remove)).

## agent.owner {#agent-owner}

Defines the reply contract printed as the "How to answer the owner" shape card:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `language` | `string` | `'en'` | Language code for project labels (`en`, `pt-BR`) |
| `report.shape` | `string[]` | `['headline', 'minimap', 'blocked', 'detail', 'decisions']` | Non-empty ordered subset of those five sections |
| `report.minimapColumns` | `[string, string, string]` | `['#', 'Task', 'Status']` | Three minimap headers |
| `report.status` | `object` | `done`, `in progress`, `waiting`, `not started`, `blocked`, `dropped` | Keys: `done`, `doing`, `waiting`, `todo`, `blocked`, `dropped` |
| `report.labels` | `object` | `Blocked:`, `Decisions needed`, `none`, `Nothing needed yet.`, `I recommend **{x}**.` | Keys: `blocked`, `decisions`, `noBlocker`, `noDecision`, `recommend` (must include `{x}`) |
| `report.headlineMaxSentences` | `integer` | `2` | Maximum headline sentences, `1` to `5` |
| `report.absolutePaths` | `boolean` | `true` | Name files for the owner by absolute path |
| `report.enforce` | `'off' \| 'advise' \| 'block'` | `'advise'` | `off` hides the card; `advise` and `block` behave identically and print it |

Nothing inspects a reply, and a personal profile cannot hide the card when the project shows it. Removed keys `report.claimWords` and `report.shortReplyWords` are refused; delete them.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    list: ['claude'],
    packs: ['venizia'],
    rules: { 'V-W02-001': 'on-user-word' },
    digest: { oftenDropped: ['P-02'] },
    claude: { settings: { permissions: { allow: ['Bash(bun test)'] } } },
    owner: { report: { shape: ['headline', 'decisions'], headlineMaxSentences: 1 } },
  },
} satisfies VulcanConfigType;
```

### Labels follow the reader {#labels-follow-the-reader}

| Reader language | Label set used | Card behavior |
| --- | --- | --- |
| English (`en`, `en-GB`) | `agent.owner.report` (defaults to English) | Quotes the exact words |
| Other language with label set | Matching `owner` block or profile `labels` | Quotes the exact words |
| Other language without label set | None | Tells the agent to write labels in that language |

### A session whose reader is an agent

Pass `VULCAN_OWNER_REPLY=off` on the launch command (for example `claude -p`) to omit both the shape card and profile card. Only the exact value `off` applies. Subagents started through the host tool are exempt automatically.

> [!WARNING]
> Never export VULCAN_OWNER_REPLY=off in a shell profile or set it in `.claude/settings*.json`.
> Doing so removes the owner cards from human sessions too.

`vulcan project doctor` notes if the variable is set in the shell and warns if `.claude/settings.json` or `.claude/settings.local.json` sets it in `env`.

### The personal profile {#the-personal-profile}

Each developer stores personal preferences in gitignored `.agents/local/profile.json` (written via [`vulcan profile`](/references/commands/profile) or once by `vulcan project init`). It adjusts style only and cannot alter the project's shape, status set, or base rules; `enforce` applies only when stricter than the project's setting.

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `schemaVersion` | `1` | required | Must be `1` |
| `language` | `string` | unset | Reply language code (`en`, `pt-BR`) |
| `address.you`, `address.self` | `string` | unset | Forms of address (one line, max 80 chars) |
| `address.formality` | `'informal' \| 'neutral' \| 'formal'` | `'neutral'` | Formality level |
| `tone` | `'terse' \| 'neutral' \| 'friendly'` | `'neutral'` | Reply tone |
| `reportDetail` | `'headline' \| 'tables'` | `'tables'` | Reply detail level |
| `habits.askBeforeReversible` | `boolean` | `false` | Ask before reversible choices |
| `habits.proposeCommits` | `boolean` | `false` | Propose commits |
| `about` | `string` | unset | Free text, max 2000 chars (card shows first 200) |
| `codeTaste` | `string` | unset | Code preferences not enforced by lint, max 1000 chars |
| `enforce` | `'off' \| 'advise' \| 'block'` | unset | Applies only when stricter |
| `labels` | `Record<string, LabelSet>` | `{}` | Label sets keyed by language code |

Labels and address fields must be one line of at most 80 characters with no backtick, pipe, or double quote. Machine-local overrides also live here: `agent.list`, `board.page.agents`, `board.events.transports`, `board.serve.autoStart`, and `common.local.tmp` (replaces project value).

Removed keys refused in `profile.json`: `agents`, `events`, `local`, `board.agents`, `board.events.dir`, `shortReplyWords`.

Security and validation rules:

- Must be a regular file inside the project; symlinks at `.agents/local` or `profile.json` are refused on read and write.
- Created with mode `0600` and never read by atlas, telemetry, or network calls.
- `vulcan project doctor` warns if unreadable, not gitignored, or tracked by git.
