---
title: vulcan project upgrade
description: Update the pinned @venizia/vulcan package and re-sync agent adapters with the new version.
---

# vulcan project upgrade

`vulcan project upgrade` runs `bun add --dev --exact @venizia/vulcan@<target>`, then runs the sync of the newly installed `node_modules/.bin/vulcan` as a child process so adapters match the new base rules. (It calls the old short name `sync`, so an older installed version still works.)

Upgrade before adding new config keys: the config schema is strict, so the old version rejects keys added in the target release. See the Upgrading section of [Configuration](/references/configuration/).

## Argument forms

Run as `bun node_modules/.bin/vulcan project upgrade ...`. The channel is never stored in config.

| Form | Target | Behavior |
| --- | --- | --- |
| *(none)* | `latest` | Default channel. If a prerelease is installed and `latest` is older or unreadable, installs nothing and exits `1`. |
| `--stable` | `latest` | Forces `latest` even over a newer installed prerelease. |
| `--nightly` | Higher of `latest` and `next` | Reads dist-tags via `bun pm view` (using project registry settings). Never installs a version older than `latest`. |
| `<version\|tag>` | Given version or tag | Wins over `--stable` and `--nightly`. |

- Combining `--stable` and `--nightly` exits `1`, even with an explicit version or tag.
- `--nightly` exits `1` if `bun pm view` fails, returns a non-object, omits both `latest` and `next`, or returns a non-plain version.
- When a prerelease is installed and `latest` is installed (default when newer, or `--stable`), a note on stderr explains that `--nightly` keeps the prerelease line.
- With `VULCAN_NO_INSTALL` set, the child `sync` is skipped and the command exits `0`.

## Exit codes

| Exit | When |
| --- | --- |
| `0` | Install and child `sync` succeeded (or `sync` skipped via `VULCAN_NO_INSTALL`) |
| `1` | `node_modules/.bin/vulcan` missing after install, unknown argument, `--stable` with `--nightly`, unreadable dist-tags for `--nightly`, or prerelease guard refusal |
| Other | Exit code of `bun add` or child `sync` |
