---
title: Rule slots
description: Base rule slot V-W02-001, its two options, and why read-only takes no exceptions.
---

# Rule slots

A slot is a base rule whose enforcement mode you pick in `.configs/vulcan.config.mts`. VULCAN has one slot: `V-W02-001` (git write policy for coding agents).

## Choose an option

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    rules: {
      'V-W02-001': 'read-only',
    },
  },
} satisfies VulcanConfigType;
```

| Option | Behavior | Added to settings |
|---|---|---|
| `on-user-word` | Git writes happen only on the user's word in this conversation | Nothing; rule text appears in `AGENTS.md` |
| `read-only` | Git is read-only for agents; humans commit | 40 `permissions.deny` patterns covering 30 git verbs |

If no option is set, `vulcan project doctor` fails its `rule-slots` check and lists `on-user-word | read-only`.

## `read-only` takes no exceptions

`read-only` denies 30 git write verbs in every form (40 patterns, counting bare and argument forms): `add`, `rm`, `mv`, `restore`, `commit`, `push`, `pull`, `merge`, `rebase`, `reset`, `revert`, `cherry-pick`, `checkout`, `switch`, `branch`, `tag`, `stash`, `clean`, `apply`, `am`, `worktree`, `remote`, `config`, `submodule`, `update-ref`, `filter-branch`, `gc`, `init`, `clone`, and `notes`.

Deny rules win over allow rules, and permission patterns cannot allow one exact form (such as `git pull --ff-only origin develop`) while denying others. Settings allow-lists cannot reopen a denied verb. A known limit: `read-only` also blocks read-only `git branch` listings.

To allow specific verbs (for example `pull`, `stash`, `restore`, `switch`), choose `on-user-word` and list the denied verbs in `agent.claude.settings.permissions.deny`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    rules: { 'V-W02-001': 'on-user-word' },
    claude: {
      settings: {
        permissions: {
          deny: [
            'Bash(git add)',
            'Bash(git add:*)',
            'Bash(git rm:*)',
            'Bash(git mv:*)',
            'Bash(git commit)',
            'Bash(git commit:*)',
            'Bash(git push)',
            'Bash(git push:*)',
            'Bash(git merge)',
            'Bash(git merge:*)',
            'Bash(git rebase)',
            'Bash(git rebase:*)',
            'Bash(git reset)',
            'Bash(git reset:*)',
            'Bash(git revert:*)',
            'Bash(git cherry-pick:*)',
            'Bash(git checkout)',
            'Bash(git checkout:*)',
            'Bash(git tag:*)',
            'Bash(git clean:*)',
          ],
        },
      },
    },
  },
} satisfies VulcanConfigType;
```

Any verb omitted from `deny` is allowed in full (for example, `git pull --rebase` is allowed alongside `git pull --ff-only`). To restrict a verb to specific flags, parse the command in a hook instead of a permission list.
