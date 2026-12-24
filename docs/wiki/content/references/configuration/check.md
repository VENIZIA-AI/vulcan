---
title: check configuration
description: Reference for check.doctor, check.layout, and check.commit.
difficulty: intermediate
---

# check configuration

The `check` group configures `vulcan project doctor`, `vulcan check layout`, and `vulcan check commit`. Return to the [Configuration overview](/references/configuration/) for loading rules and layers.

## check.doctor {#check-doctor}

Records project decisions for [`vulcan project doctor`](/references/commands/doctor/repo-hygiene-checks#private-values).

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `privateValues.acknowledged` | `Array<object>` | Shipped `**/Dockerfile*` (`machine-path`, `standing: true`) | Files allowed to keep private values |

Item fields:

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `path` | `string` | required | Relative glob without `..` |
| `types` | `string[]` | all kinds | Non-empty subset of `private-key`, `token`, `url-credentials`, `ipv4`, `machine-path` |
| `reason` | `string` | required | Trimmed explanation, at least 1 char |
| `standing` | `boolean` | unset | When `true`, skips unmatched warnings and does not start the summary scan alone |

Acknowledged files appear in one summary line, never dropped silently. `check.doctor.layout` is refused; use `check.layout`.

## check.layout {#check-layout}

Configures [`vulcan check layout`](/references/commands/layout). Separate from [`project.layout`](/references/configuration/project#project-layout), which declares monorepo folders.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `maxLines` | `number` | `600` | Positive int; triggers `long-file` (tests excluded) |
| `minSubfolders` | `number` | `3` | Positive int; triggers `mixed-folder` |
| `pluralAllow` | `string[]` | `[]` | Non-empty role words skipped by `plural-suffix` |
| `generated` | `string[]` | `[]` | Non-empty globs skipped by `long-file` (relativeness not validated) |

Files whose header (first 10 lines) says `generated` or `do not edit` are also skipped by `long-file`.

## check.commit {#check-commit}

Configures [`vulcan check commit`](/references/commands/commit-check) and the `commit-msg` hook installed by `vulcan project sync`. All checks are off by default unless enabled (or overridden by a pack).

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `message.agent.signature` | `'allow' \| 'deny'` | `'allow'` (`'deny'` with `venizia` pack) | Reject agent trailers or `Generated with` lines |
| `message.agent.names` | `string[]` | `[]` | Extra agent names added to shipped list (cannot remove shipped names) |
| `message.agent.allow` | `string[]` | `[]` | Whole co-author names never flagged under `'deny'` |
| `message.subject` | `{ pattern, hint? }` | unset | Required regex shape for the first line |

- `'deny'` installs the `commit-msg` hook and writes empty `attribution` in `.claude/settings.json`. `'allow'` disables it and removes what `sync` wrote.
- `names` matches case-, space-, and hyphen-insensitively on co-author prefixes or `Generated with` lines.
- `allow` exempts people sharing an agent's name (such as `Claude Dupont`), but agent email addresses are still flagged. Each entry in `names` and `allow` needs at least one letter or digit.
- `subject.pattern` must be a valid regex (min 1 char); `hint` (min 1 char when set) prints on failure. Setting `subject` installs the `commit-msg` hook.

`vulcan project sync` writes `check.commit` to the manifest only when a check is on.

```ts
// .configs/vulcan.config.mts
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
