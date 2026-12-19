---
title: agent configuration
description: Reference for agent.list, agent.hooksFolder, agent.packs, agent.rules, agent.digest, agent.claude, agent.owner, and personal profiles.
difficulty: intermediate
---

# agent configuration

The `agent` group configures suggested coding agents, hook pinning, rule packs, rule slots, digest rules, Claude settings, and the owner reply contract.
Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## agent.list

An optional list of coding agents the project suggests when a developer has not chosen yet.
Each developer's actual choice lives in `.agents/local/profile.json` (see [`vulcan project sync`](/references/commands/sync#choosing-your-agents)).
`vulcan project init` does not write this key.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `list` | `string[]` | unset | Suggested agent IDs for machines without a local choice |

Accepted IDs: `claude`, `omp`, `codex`, `cursor`, `copilot-cli`, `copilot-vscode`, `antigravity`, `pi`.
When `claude` is active, `vulcan project sync` writes `CLAUDE.md`, `.claude/settings.json`, and skill links in `.claude/skills/`.
`vulcan project doctor` validates these files under `[adapters]`.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    list: ['claude'],
  },
} satisfies VulcanConfigType;
```

## agent.hooksFolder

By default, hooks run from `node_modules/@venizia/vulcan`.
In repositories where that path links to live source being edited, a broken edit in the hook chain denies every tool call.
Setting `agent.hooksFolder` to `'.agents/guard'` tells `vulcan project sync` to point Claude Code, Codex, and Antigravity hooks, plus the omp and pi guard extension, at `.agents/guard/node_modules/@venizia/vulcan/base/hooks/...`.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `hooksFolder` | `'.agents/guard'` | unset | Run hooks from a pinned release inside `.agents/guard` |

Create `.agents/guard/package.json` with one exact release pin and its own lockfile:

```json
{ "devDependencies": { "@venizia/vulcan": "<exact-version>" } }
```

Keep `.agents/guard` as a separate folder rather than a root dependency so it does not link to the workspace or replace `node_modules/.bin/vulcan`.
Add `bun install --cwd .agents/guard --frozen-lockfile` to your `prepare` script; the shipped `prepare` script does not install it.

The pinned release must include `base/hooks/guard.ts` and recognize `agent.hooksFolder`.
When the pin is installed without `guard.ts` — or is not installed yet while `.claude/settings.json` still holds the `guard.ts` entry — `vulcan project doctor` reports `guards-pin` (an absent pin is otherwise silent in doctor; see [`guards-pin`](/references/commands/doctor/runtime-checks#guards-pin)).
When `guard.ts` is missing after sync, the guard denies every call except repair commands:

- `bun install` (or `bun i`)
- `bun node_modules/.bin/vulcan project sync`
- `bun install --cwd .agents/guard` (or `bun i --cwd .agents/guard`), accepted only when `guard.ts` runs from `<project>/.agents/guard/node_modules/` and the call's working directory is the project root.

On omp and pi, `vulcan-guards.ts` prints a different missing-package message and its repair check omits `--cwd .agents/guard`.

## agent.packs

Lists shipped rule packs the project follows by name.
The only shipped pack is `venizia`, which adds the Venizia stack rules (one script set per app, bun scripts, verb-first names, const classes, and instance declaration before `await`).

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `packs` | `string[]` | `[]` | Shipped rule packs to enable and merge under project settings |

`vulcan project sync` writes each pack name, file, and rule ID list into the `AGENTS.md` rules block.
Unknown pack names fail config validation.
Each pack also merges `base/packs/<name>.config.json` under your project config (see [Rule packs](/references/rules/packs) and [the merge](/references/commands/config#the-merge)).

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    packs: ['venizia'],
  },
} satisfies VulcanConfigType;
```

## agent.rules

Assigns choices to base rule slots.
`vulcan project sync` and the SessionStart hook use these choices in generated settings and session digests.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `rules` | `Record<string, string>` | `{}` | Map of base rule slot IDs to selected choices |

Every key must match `/^(?:V-[A-Z]\d{2}-\d{3}|(?:[A-Z]+-)?[A-Z]-\d{2})$/`.
The base rules define the `V-W02-001` slot:

- `on-user-word`: git writes happen only when you ask in conversation.
- `read-only`: `vulcan project sync` writes a `permissions.deny` list in `.claude/settings.json` denying all 30 git write verbs with no exceptions ([slot reference](/references/rules/slots#read-only-takes-no-exceptions)).

`vulcan project doctor` validates slots under `[rule-slots]` and exits with code 1 on unknown slots, invalid choices, or missing choices:

```text
bogus is not a slot - only V-W02-001 take a choice
V-W02-001: 'invalid' is not an option (on-user-word | read-only)
V-W02-001 needs a choice: rules: { 'V-W02-001': on-user-word | read-only }
```

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    rules: {
      'V-W02-001': 'on-user-word',
    },
  },
} satisfies VulcanConfigType;
```

## agent.digest

Chooses which rule IDs `vulcan project sync` lists in the `AGENTS.md` rules block after the write boundaries.
The block is capped at 6 KB, so trailing IDs in a long list are omitted.
Run `vulcan project sync` after changing this list.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `oftenDropped` | `string[]` | `[]` (appended to shipped list) | Rule IDs listed in the rules block, most important first |

The shipped list is `['V-C06-002', 'V-P00-003', 'V-P00-002', 'V-B00-001', 'V-P01-002', 'V-P01-003', 'V-B03-002', 'V-C05-001', 'V-C02-001', 'V-C09-002', 'V-B00-002', 'V-B02-002']`.
Your IDs are appended after it; remove shipped IDs with [`common.remove`](/references/configuration/common#common-remove).
Every ID must match `/^(?:V-[A-Z]\d{2}-\d{3}|(?:[A-Z]+-)?[A-Z]-\d{2})$/`.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    digest: {
      oftenDropped: ['P-02'],
    },
  },
  common: {
    remove: { 'agent.digest.oftenDropped': ['V-C05-001'] },
  },
} satisfies VulcanConfigType;
```

## agent.claude

Holds team-shared Claude Code settings merged into `.claude/settings.json` over personal keys.
VULCAN ships a read-only allow list and companion denies, and the `venizia` pack adds five script lines (see [shipped layers](/references/commands/config#what-the-shipped-layers-hold)).
Your `permissions.allow`, `permissions.ask`, and `permissions.deny` arrays append to those lists.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `settings` | `Record<string, unknown>` | `{}` | Settings object merged into `.claude/settings.json` |

`vulcan project sync` tracks managed keys in `.claude/vulcan-managed.json`.
When you remove a key from `agent.claude.settings`, the next sync removes it from `.claude/settings.json`.
Custom hooks placed in `settings.hooks` follow Claude Code's schema and append alongside shipped hooks. Do not duplicate shipped hook registrations.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    claude: {
      settings: {
        permissions: {
          allow: ['Bash(bun test)'],
        },
      },
    },
  },
} satisfies VulcanConfigType;
```

### agent.claude.settings.env

An `env` entry inside `agent.claude.settings` that sets any variable matching `/^VULCAN_GUARD/` is refused by both the schema and `vulcan project sync`.
That includes `VULCAN_GUARD_ASKS`, `VULCAN_GUARD_OUTSIDE`, `VULCAN_GUARDS`, and `VULCAN_GUARD_DEADLINE_MS`.
They belong in the shell that launches the agent because they are the owner's choice, not a project file setting.

An `env` entry naming `BUN_OPTIONS`, `NODE_OPTIONS`, `BUN_CONFIG_*`, or `BUN_INSPECT*` is also refused.
Claude Code passes that `env` to every hook, and Bun loads `BUN_OPTIONS=--preload=...` before a guard starts (see [loader variables the hooks remove](/references/hooks/#the-loader-variables-the-hooks-remove)).
Other environment variables are allowed.

## agent.owner

Defines the project's reply contract for answers to repository owners.
`vulcan project sync` and the session digest print it as the shape card "How to answer the owner".

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `language` | `string` | `'en'` | Language code for project labels, such as `en` or `pt-BR` |
| `report.shape` | `string[]` | `['headline', 'minimap', 'blocked', 'detail', 'decisions']` | Non-empty ordered list from those five sections |
| `report.minimapColumns` | `[string, string, string]` | `['#', 'Task', 'Status']` | Three minimap status-table headers |
| `report.status` | `object` | English six-word set | Keys `done`, `doing`, `waiting`, `todo`, `blocked`, `dropped` |
| `report.labels` | `object` | English label set | Keys `blocked`, `decisions`, `noBlocker`, `noDecision`, `recommend` (needs `{x}`) |
| `report.headlineMaxSentences` | `integer` | `2` | Maximum sentences in the headline, 1 to 5 |
| `report.absolutePaths` | `boolean` | `true` | Name files the owner should open by absolute path |
| `report.enforce` | `'off' \| 'advise' \| 'block'` | `'advise'` | `off` hides the card; `advise` and `block` print it |

Default status words are `done`, `in progress`, `waiting`, `not started`, `blocked`, and `dropped`.
Default labels are `Blocked:`, `Decisions needed`, `none`, `Nothing needed yet.`, and `I recommend **{x}**.`.
`advise` and `block` behave identically: nothing inspects a reply, and a personal profile cannot hide the card when the project shows it.
Removed keys `report.claimWords` and `report.shortReplyWords` are refused; delete them if present.

```ts
// .configs/vulcan.config.mts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    owner: {
      report: { shape: ['headline', 'decisions'], headlineMaxSentences: 1 },
    },
  },
} satisfies VulcanConfigType;
```

### Labels follow the reader

No label is hard-coded. The card behavior depends on whether a label set exists for the reader's language:

| Reader language | Label set used | Card behavior |
| --- | --- | --- |
| English (`en`, `en-GB`) | `agent.owner.report` (defaults to English) | Quotes the exact words |
| Other language with a label set | `owner` block (if matching language) or profile `labels` | Quotes the exact words |
| Other language without a label set | None | Tells the agent to write labels in that language and form |

To use exact words in another language, add them in the personal profile's `labels` map or in `agent.owner.report` with matching `agent.owner.language`.

### A session whose reader is an agent

The shape card is meant for human owners.
When an agent starts another session (for example `claude -p`), pass `VULCAN_OWNER_REPLY=off` on that command line to omit both the shape card and personal profile card.
Only the exact value `off` applies; it is not a config key.

> [!WARNING]
> Never export `VULCAN_OWNER_REPLY=off` in a shell profile or put it in `.claude/settings*.json`.
> Doing so removes the owner cards from human sessions too.

`vulcan project doctor` prints a note if the variable is set in the shell, and warns if `.claude/settings.json` or `.claude/settings.local.json` sets it in `env`.
Subagents started through the host tool are exempt automatically.
See [hooks](/references/hooks/#sessions-whose-reader-is-an-agent).

### The personal profile

Each developer stores personal preferences in `.agents/local/profile.json`, which is gitignored.
The profile adjusts style and defaults only; it cannot alter the project's shape, status set, or base rules, and `enforce` applies only when stricter than the project's setting.

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `schemaVersion` | `1` | required | Profile format version; must be `1` |
| `language` | `string` | unset | Reply language code (for example `en`, `pt-BR`) |
| `address.you` | `string` | unset | How to address the person (max 80 chars, one line) |
| `address.self` | `string` | unset | How the agent refers to itself (max 80 chars, one line) |
| `address.formality` | `string` | `'neutral'` | `informal`, `neutral`, or `formal` |
| `tone` | `string` | `'neutral'` | `terse`, `neutral`, or `friendly` |
| `reportDetail` | `string` | `'tables'` | `headline` or `tables` |
| `habits.askBeforeReversible` | `boolean` | `false` | Ask before reversible choices instead of stating a default |
| `habits.proposeCommits` | `boolean` | `false` | Whether to propose commits |
| `about` | `string` | unset | Free text, max 2000 chars (digest card shows first 200) |
| `codeTaste` | `string` | unset | Code preferences not enforced by lint, max 1000 chars |
| `enforce` | `string` | unset | `off`, `advise`, or `block`; only applies when stricter |
| `labels` | `Record<string, LabelSet>` | `{}` | Label sets keyed by language code |

Labels and forms of address must be one line of at most 80 characters with no backtick, pipe, or double quote.
The file also holds machine-local overrides (no team default changes when edited):

- `agent.list`: this machine's coding agents.
- `board.page.agents`: roster override for this checkout.
- `board.events.transports`: machine-local transport settings keyed by transport name.
- `board.serve.autoStart`: auto-start board server at session start on this machine.
- `common.local.tmp`: replaces the project config's `common.local.tmp`.

Removed keys refused in `profile.json`: `agents`, `events`, `local`, `board.agents`, `board.events.dir`, and `shortReplyWords`.

Security and validation rules:

- Must be a regular file inside the project; symlinks at `.agents/local` or `profile.json` are refused on read and write.
- Created with mode `0600` and never read by atlas, telemetry, or network calls.
- [`vulcan profile`](/references/commands/profile) writes it interactively; `vulcan project init` offers it once in a terminal.
- `vulcan project doctor` warns if the file is unreadable, not ignored by git, or tracked by git.
