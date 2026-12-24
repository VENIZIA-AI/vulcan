---
title: Doctor repo hygiene checks
description: Reference for repository hygiene checks in vulcan project doctor covering formatting, private values, and file layout.
difficulty: intermediate
---

# Doctor repo hygiene checks

Repo hygiene checks inspect formatting config, committed private values, and source file layout rules. See [vulcan project doctor](../doctor) for CLI usage, exit codes, and run order.

### format

Warning and note. `bun fmt` reads `[fmt]` from `.configs/formatters/fmt.toml` (via `--config`), or legacy root `bunfig.toml`. Without it, `bun fmt` applies Bun defaults (width 80, double quotes).

- **Root only:** missing `.configs/formatters/fmt.toml` or `[fmt]` table (warning); missing `flavor = "oxfmt"` (warning; Bun defaults apply without `oxfmt`); root `bunfig.toml` `[fmt]` beside `fmt.toml` (warning); root `bunfig.toml` `[fmt]` without `fmt.toml` (note).
- **Root, `packages/*`, and non-retired package paths:** `fmt` script missing `--no-script` or `--config=.configs/formatters/fmt.toml` (warning; standard: `bun --config=.configs/formatters/fmt.toml fmt --no-script`); unused `.configs/formatters/oxfmt.config.(mts|ts|mjs|js|cjs)` (warning); autoloaded `.oxfmtrc.json`, `.oxfmtrc.jsonc`, or `oxfmt.config.ts` that override `[fmt]` (warning); package-level `bunfig.toml` with `[fmt]` (warning).

Always pass a code glob to `bun fmt`; a bare invocation also formats Markdown, JSON, and YAML. Lint equivalents emit under [`style`](./project-checks#style).

### private-values

Warning and note. Scans git-tracked regular text files up to 1 MB (skipped outside a git repo). Never prints matched values, only kinds and counts.

- Files with keys, tokens, or URL credentials get one warning per file.
- Files with only IPv4 addresses or machine paths are grouped into one warning line.

Detected kinds:

- `private-key`, `token`, and `url-credentials`: reuse the same private-key, provider-token, header, CLI-password, and URL/DSN patterns as [What is never stored](/references/commands/event/hooks#what-is-never-stored) (excluding high-entropy runs, generic `name=value` assignments, and spoken forms).
- `ipv4`: standalone four-octet addresses (ignoring versions, SVG coordinates, and placeholders). Allowed prefixes: `127.*`, `0.*`, `255.*`, `192.0.2.*`, `198.51.100.*`, `203.0.113.*`.
- `machine-path`: `/home/<user>/`, `/Users/<user>/`, and `C:\Users\<user>\`.

Skipped: symlinks, submodules, empty/binary files (NUL byte), lockfiles (`bun.lock`, `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`), `.drawio`, `.snap`, `__tests__/`, `fixtures/`, `golden/`, and `*.test.*`.

There is no inline suppression comment. Acknowledge intentional values in `.configs/vulcan.config.mts`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  check: {
    doctor: {
      privateValues: {
        acknowledged: [
          {
            path: 'infra/dev/**',
            types: ['private-key'],
            reason: 'dev-only keys, replaced by the secret store',
          },
        ],
      },
    },
  },
} satisfies VulcanConfigType;
```

| Option | Default | Meaning |
| --- | --- | --- |
| `path` | required | Glob relative to repo root |
| `types` | all types | Subset of `private-key`, `token`, `url-credentials`, `ipv4`, `machine-path` |
| `reason` | required | Why the values are kept |
| `standing` | `undefined` | When `true`, suppresses unmatched-entry warnings |

Acknowledged files appear as one `info [private-values]` note. Entries without `standing: true` that match nothing warn so stale rules do not mask future files. The acknowledged-file scan is skipped only when every entry sets `standing: true`.

### file-layout

Warning and note. Runs [`vulcan check layout`](/references/commands/layout) and prints one warning per rule with open findings (skipped outside a git work tree).

| Rule | What it checks |
| --- | --- |
| `plural-suffix` | Plural role suffix in filenames (e.g., `user.helpers.ts`) |
| `mixed-folder` | Folders with `minSubfolders` (`3`) subfolders plus loose files besides `index.ts`/`.tsx` |
| `utility-name` | `utility`/`utilities`/`util`/`utils` as file name, role suffix, or folder name |
| `acronym-name` | Exported names with mixed-case acronyms (`API`, `GRPC`, `HTTP`, `IPC`, `JSON`, `SQL`, `UID`, `URL`) |
| `long-file` | Non-generated, non-test source files over `check.layout.maxLines` (default `600`) |

Defaults: `maxLines = 600`, `minSubfolders = 3`, generated header checks first `10` lines for `generated`/`do not edit`, git listing cap `256 MiB`. Test files (`__tests__/`, `*.test.*`, `*.spec.*`) have no length limit. Built-in irregular plurals: `aliases`, `analyses`, `classes`, `indices`, `processes`, `statuses`. Non-plural role words: `access`, `alias`, `analysis`, `canvas`, `class`, `css`, `process`, `status`, `stories`.

Baseline `.configs/vulcan/layout/baseline.json`:

- Accepted findings and stale entries each emit one `info [file-layout]` note (run `vulcan check layout --prune-baseline` for stale entries).
- Legacy `.configs/layout-baseline.json` halts the check with a warning to move it into `.configs/vulcan/layout/baseline.json`.
- Git listing errors or invalid baseline JSON emit one warning.

## See also

- [vulcan project doctor](../doctor)
- [vulcan check layout](/references/commands/layout)
- [check.doctor config](/references/configuration/check#check-doctor)
