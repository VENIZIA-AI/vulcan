---
title: check configuration
description: Reference for check.doctor, check.layout, and check.commit.
difficulty: intermediate
---

# check configuration

The `check` group configures `vulcan project doctor`, `vulcan check layout`, and `vulcan check commit`.
Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## check.doctor

`check.doctor` records project decisions for [`vulcan project doctor`](/references/commands/doctor/repo-hygiene-checks#private-values). Nothing is required.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `privateValues.acknowledged` | `Array<object>` | Shipped `**/Dockerfile*` row for `machine-path` | Files allowed to keep private values |

Each item in `privateValues.acknowledged`:

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | `string` | required | Relative glob without `..` |
| `types` | `string[]` | all kinds | Subset of private value kinds; at least 1 entry |
| `reason` | `string` | required | Trimmed explanation, at least 1 character |
| `standing` | `boolean` | `undefined` | When `true`, skips unmatched-entry warnings and does not start the summary scan on its own |

- Allowed `types`: `private-key`, `token`, `url-credentials`, `ipv4`, `machine-path`.
- Acknowledged files appear in one summary line, never dropped silently.
- A `standing: true` row, such as the shipped Dockerfile entry, does not trigger an unmatched warning or start the summary on its own.
- `check.doctor.layout` is refused on config load; put layout settings under `check.layout`.

## check.layout

`check.layout` configures what [`vulcan check layout`](/references/commands/layout) reports. Nothing is required. It is separate from [`project.layout`](/references/configuration/project#project-layout), which declares monorepo folders.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `maxLines` | `number` | `600` | Positive integer; triggers `long-file` (tests excluded) |
| `minSubfolders` | `number` | `3` | Positive integer; triggers `mixed-folder` |
| `pluralAllow` | `string[]` | `[]` | Role words skipped by `plural-suffix` (each entry non-empty; array may be empty) |
| `generated` | `string[]` | `[]` | Globs skipped by `long-file` (each entry non-empty; array may be empty; relativeness is not validated) |

Files whose header says generated or do not edit are also skipped by `long-file`.

## check.commit

`check.commit` configures `vulcan check commit` and the `commit-msg` hook installed by `vulcan project sync`. Every check is off until you turn it on.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `message.agent.signature` | `'allow' \| 'deny'` | `'allow'` (`'deny'` with `venizia` pack) | Reject agent signatures in commit messages |
| `message.agent.names` | `string[]` | `[]` | Extra agent names added to shipped list |
| `message.agent.allow` | `string[]` | `[]` | Whole co-author names never flagged |
| `message.subject` | `{ pattern, hint? }` | none | Required regex shape for the first line |

`vulcan project sync` writes `check.commit` to the manifest only when a check is on. See [vulcan check commit](/references/commands/commit-check) for full check behavior.

### check.commit.message.agent.signature

`'deny'` rejects a `Co-Authored-By` trailer, `Signed-off-by` trailer, or `Generated with` line naming an agent. It installs the `commit-msg` hook and sets empty `attribution` in `.claude/settings.json`. `'allow'` disables the check and removes what `sync` wrote.

### check.commit.message.agent.names

Extra agent names added to the shipped list. A co-author starting with one or a `Generated with` line naming one is flagged under `'deny'`. Spaces, case, and hyphens are ignored. It cannot remove shipped names.

### check.commit.message.agent.allow

Whole co-author names never flagged, for people sharing a name with an agent (such as `Claude Dupont`). Agent email addresses are still flagged. Used only with `'deny'`.

Every entry in `names` and `allow` must contain at least one letter or digit.

### check.commit.message.subject

Requires the first line of each commit message to match `pattern` (a valid regular expression, at least 1 character). `hint` (at least 1 character when set) prints next to a failure. Setting `subject` installs the `commit-msg` hook.

Example `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  check: {
    commit: {
      message: {
        agent: { signature: 'deny', names: ['windsurf'], allow: ['Claude Dupont'] },
        subject: { pattern: '^\\[#\\d+\\] ', hint: '[#N] type(scope): subject' },
      },
    },
  },
} satisfies VulcanConfigType;
```
