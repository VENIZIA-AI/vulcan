---
title: Doctor repo hygiene checks
description: Reference for repository hygiene checks in vulcan project doctor covering formatting, private values, and file layout.
difficulty: intermediate
---

# Doctor repo hygiene checks

These checks inspect formatting config, committed secrets or machine details, and source file layout rules.
Back to the [vulcan project doctor overview](../doctor).

### format

Warning and note.
`bun fmt` reads the `[fmt]` table from `.configs/formatters/fmt.toml` (passed via `--config`), or from root `bunfig.toml` on the older layout.
Without it, `bun fmt` applies Bun defaults (width 80, double quotes) and rewrites code formatted with the shared style.

```text
  warning [format] .configs/formatters/fmt.toml: no [fmt] section - add a [fmt] table to .configs/formatters/fmt.toml (printWidth = 100, singleQuote = true, arrowParens = "always", flavor = "oxfmt"): without it bun fmt formats with Bun's defaults, not the shared style
  warning [format] package.json: defines a "fmt" script without --no-script: bun fmt runs it instead of formatting - make it "bun --config=.configs/formatters/fmt.toml fmt --no-script", or rename it (the standard names are lint, lint:fix and fmt)
```

At the repository root only, doctor checks:

- Missing `.configs/formatters/fmt.toml` or missing `[fmt]` table (`warning [format]`).
- Missing `flavor = "oxfmt"` in `[fmt]` (`warning [format]`). Without it, `bun fmt` falls back to its default style when `oxfmt` is not installed.
- A root `bunfig.toml` still containing `[fmt]` beside `.configs/formatters/fmt.toml` (`warning [format]`). Delete the duplicate table.
- A `[fmt]` table in root `bunfig.toml` without `.configs/formatters/fmt.toml` emits `info [format]`, naming `.configs/formatters/fmt.toml`.

Across the root, `packages/*`, and every non-retired configured package path, doctor checks:

- A `fmt` script without `--no-script`, or a folder with `fmt.toml` whose `fmt` script lacks `--config=.configs/formatters/fmt.toml` and `--no-script` (`warning [format]`). The standard script is `bun --config=.configs/formatters/fmt.toml fmt --no-script`.
- Unused `oxfmt.config.(mts|ts|mjs|js|cjs)` files under `.configs/formatters/` (`warning [format]`). Delete them.
- Autoloaded `.oxfmtrc.json`, `.oxfmtrc.jsonc`, and `oxfmt.config.ts` in the root or a package folder (`warning [format]`). `bun fmt` loads these automatically and they override `[fmt]`.
- A package `bunfig.toml` containing its own `[fmt]` table (`warning [format]`). The root configuration is the single source of truth.

```text
  warning [format] .configs/formatters/fmt.toml: [fmt] has no flavor = "oxfmt" - without it bun fmt uses its default style when oxfmt is not a dependency, and the output changes
  warning [format] packages/app/.configs/formatters/oxfmt.config.mts: not used any more: bun fmt formats with the [fmt] table of .configs/formatters/fmt.toml - delete it
  warning [format] .oxfmtrc.json: bun fmt loads it and it overrides the [fmt] table of .configs/formatters/fmt.toml - delete it, or move its settings to [fmt]
```

Always pass a code glob to `bun fmt`; a bare `bun fmt` also formats Markdown, JSON, and YAML.

For lint equivalents, `lint.toml` script checks, `.configs/lints/` duplicate warnings, and legacy-layout notes emit under [`style`](./project-checks#style), not `format`.

### private-values

Warning and note.
Scans git-tracked text files (up to 1 MB) for private values.
It never prints matched text, only kinds and counts.
Outside a git repository, the check is skipped.

- Files holding a key, token, or URL credential get one `warning [private-values]` per file.
- Files holding only IPv4 addresses or machine paths are grouped into one warning line (singular `file` and `holds` when 1 file matches, plural `N files hold` otherwise).

```text
  warning [private-values] env/dev.env: holds private values: 1 private-key, 2 ipv4 (not shown); remove them, or record the decision in check.doctor.privateValues.acknowledged
  warning [private-values] 3 files: 3 files hold only addresses or machine paths: src/policy-a.ts (1 ipv4), src/policy-b.ts (2 ipv4), docs/setup.md (1 machine-path) (not shown); remove them, or record the decision in check.doctor.privateValues.acknowledged
```

Detected kinds:

- **Private keys:** `-----BEGIN ... PRIVATE KEY-----` headers.
- **Known tokens:** `ghp_`, `gho_`, `ghs_`, `ghu_`, `ghr_`, `github_pat_`, `npm_`, `sk-`, `AKIA`, `AIza`, `glpat-`, Stripe keys (`sk_live_`, `rk_live_`, `sk_test_`, `rk_test_`), Hugging Face (`hf_`), DigitalOcean (`dop_v1_`), Shopify (`shpat_`), SendGrid (`SG.`), JWTs (`eyJ...`), `Basic` and `Bearer` credentials, other `Authorization` header values, `Cookie` and `Set-Cookie` headers, Slack tokens (`xox...`) and incoming webhook paths, shared-access `sig=` query parameters, and 40-character AWS secret keys assigned to names containing `aws` or `secret`.
- **Command-line passwords:** `--password`, `--passwd`, `--http-password`, `--ftp-password`, `--proxy-password`, `--token`, `--secret`, `--api-key`, `--apikey`, `--auth-token`, `--access-token` (space-separated), credential-shaped `--key` values (not paths or filenames), `curl -u`/`--user` passwords, MySQL/MariaDB joined `-p`, `sshpass`/`docker`/`podman`/`az login` `-p`, `redis-cli -a`, `sqlcmd -P`, and `aws configure set` secrets. Variables (`$NAME`) and placeholders (`<value>`) are ignored.
- **URL credentials:** `user:password@` in URLs (empty user allowed) and DSN keys before `@`.
- **IPv4 addresses:** standalone four-octet addresses (versions like `1.2.3.4.5`, SVG coordinates like `M1.2.3.4`, and placeholders like `192.168.1.x` are ignored). Allowed prefixes never warn: `127.*`, `0.*`, `255.*`, `192.0.2.*`, `198.51.100.*`, and `203.0.113.*`.
- **Machine paths:** `/home/<user>/`, `/Users/<user>/`, and `C:\Users\<user>\`.

Skipped files and non-matches:

- Only regular files are read; symlinks and submodules are skipped and never followed.
- Empty files (`size === 0`) and binary files (containing a NUL byte) are skipped.
- Lockfiles (`bun.lock`, `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`), `.drawio`, and `.snap` files are skipped.
- Test and fixture files under `__tests__/`, `fixtures/`, `golden/`, or matching `*.test.*` are skipped.
- Host names and generic assignments (`token = ...`) are not scanned, except the 40-character AWS secret pattern above.

There is no inline comment to silence a line.
To acknowledge intentional values (such as dev fixtures), configure `check.doctor.privateValues.acknowledged` in `.configs/vulcan.config.mts`:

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
| `path` | required | Glob relative to the repository root |
| `types` | all types | Optional subset of `private-key`, `token`, `url-credentials`, `ipv4`, `machine-path` |
| `reason` | required | Explanation for keeping the values |
| `standing` | `undefined` | Skips unmatched-entry warnings; see note below and [`check.doctor`](/references/configuration/check#check-doctor) |

Doctor prints the acknowledged file count as a single `info [private-values]` note.
Any acknowledgment entry with `standing` not set to `true` that matches no value emits a warning so stale entries do not quietly mask future files.
The acknowledged-file scan is skipped only when every entry has `standing: true`; otherwise standing entries still suppress findings and count in the note.

### file-layout

Warning and note.
Runs [`vulcan check layout`](/references/commands/layout) and prints one warning per rule with open findings (the path and fix for one finding, or the count and first three paths for more).
Outside a git work tree, the check prints nothing.

```text
  warning [file-layout] src/user.helpers.ts: plural-suffix: the role "helpers" is plural: name the file user.helper.ts
  warning [file-layout] 12 paths: long-file: src/a.ts, src/b.ts, src/c.ts and 9 more; run `bun node_modules/.bin/vulcan check layout` for each one and what to do
```

The five checked rules:

| Rule | What it checks |
| --- | --- |
| `plural-suffix` | Plural role suffix in filenames (such as `user.helpers.ts`) |
| `mixed-folder` | Folders with `minSubfolders` (`3`) subfolders plus loose files besides `index.ts`/`.tsx` |
| `utility-name` | `utility`/`utilities`/`util`/`utils` as file name, role suffix, or folder name |
| `acronym-name` | Exported names using mixed-case acronyms (`API`, `GRPC`, `HTTP`, `IPC`, `JSON`, `SQL`, `UID`, `URL`) |
| `long-file` | Non-generated, non-test source files exceeding `check.layout.maxLines` (default `600`) |

Key defaults: `maxLines = 600`, `minSubfolders = 3`, generated header check reads the first `10` lines for `generated` or `do not edit`, and git file listing cap is `256 MiB`.
Test files (`__tests__/`, `*.test.*`, `*.spec.*`) have no length limit.
Built-in irregular plurals: `aliases`, `analyses`, `classes`, `indices`, `processes`, `statuses`.
Built-in non-plural role words: `access`, `alias`, `analysis`, `canvas`, `class`, `css`, `process`, `status`, `stories`.

Baseline file `.configs/vulcan/layout/baseline.json`:

- Accepted findings appear as one `info [file-layout]` note.
- Stale baseline entries appear as one `info [file-layout]` note (`` 1 baseline entry matches nothing any more: run `bun node_modules/.bin/vulcan check layout --prune-baseline` `` or `` N baseline entries match nothing any more: run `bun node_modules/.bin/vulcan check layout --prune-baseline` ``).
- If the old file `.configs/layout-baseline.json` exists, doctor stops the check with a warning: `.configs/layout-baseline.json is not read: the baseline is .configs/vulcan/layout/baseline.json. Move it: mkdir -p .configs/vulcan/layout && mv .configs/layout-baseline.json .configs/vulcan/layout/baseline.json`.
- A git listing failure or invalid baseline JSON emits one warning explaining why.

See [`vulcan check layout`](/references/commands/layout) for full rule configuration and baseline commands.
