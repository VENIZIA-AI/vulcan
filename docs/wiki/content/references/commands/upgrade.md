---
title: vulcan project upgrade
description: Update the pinned @venizia/vulcan package, choose the stable or nightly channel, and regenerate the agent adapters with the new version.
---

# vulcan project upgrade

`vulcan project upgrade` updates `@venizia/vulcan` in your project and regenerates agent adapters.

To update the package, `vulcan project upgrade` runs `bun add --dev --exact @venizia/vulcan@<target>`.
When the installation succeeds, the command runs the sync of the newly installed `node_modules/.bin/vulcan` as a child process.
Spawning a child process ensures the newly installed version generates adapters matching the new base rules.

Upgrade before you use a new config key. The config schema is strict, so a key from the version you are upgrading to is unreadable to the version you have now; see the Upgrading paragraph of [the configuration page](/references/configuration/) for what the hooks do meanwhile.

## Argument forms

With no flag the command targets `latest`; the table shows when that is refused. Choose the channel with a flag, or name a version. The channel is never stored in the config.

| Syntax                                                        | Installs                          | Behavior                                                                                                      |
| ------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `bun node_modules/.bin/vulcan project upgrade`                | `latest`                          | The stable release. Refused, exit `1`, when a prerelease is installed and `latest` is older or cannot be read |
| `bun node_modules/.bin/vulcan project upgrade --stable`       | `latest`                          | The stable release, even over a newer installed prerelease                                                    |
| `bun node_modules/.bin/vulcan project upgrade --nightly`      | The higher of `latest` and `next` | The newest published version, by semver. Never older than the stable release                                  |
| `bun node_modules/.bin/vulcan project upgrade <version\|tag>` | The version or tag you name       | Wins over `--stable` and `--nightly`                                                                          |

`--nightly` reads the dist-tags of `@venizia/vulcan` with `bun pm view`, so it uses the registry your project is configured for.
If `latest` is `0.4.8` and `next` is `0.4.8`, `--nightly` installs `0.4.8`. If `next` is `0.4.9-2`, it installs `0.4.9-2`.
Passing `--stable` and `--nightly` together exits `1`.

If the dist-tags cannot be used, `--nightly` prints `vulcan project upgrade: --nightly could not read the dist-tags of @venizia/vulcan - pass a version instead` and exits `1`.
That covers a failed `bun pm view` (its own error text is printed first), an answer that is not an object, and a `latest` or `next` value that is not a plain version.

When the installed `@venizia/vulcan` is a prerelease, `upgrade` reads the `latest` tag first. If `latest` is older, or cannot be read, it installs nothing, says so and exits `1`. Otherwise, and with `--stable`, it prints one note: the stable channel installs the latest stable release, and `--nightly` keeps the prerelease line.

## Example run

The following run pins `@venizia/vulcan` to `<version>`, the version already installed, so `sync` changes nothing:

```text
$ bun node_modules/.bin/vulcan project upgrade <version>
bun add ...

installed @venizia/vulcan@<version> with binaries:
 - vulcan

  unchanged CLAUDE.md
  unchanged .claude/settings.json
  unchanged .agents/local/vulcan.manifest.json
  ...
```

The lines down to the binaries are `bun add` output; the lines after it are `vulcan project sync` output. When the new version changes the adapters, the same lines read `replaced`.
The command exits 0 on success.

## Exit codes

`vulcan project upgrade` exits `0` on success.
The command exits `1` when `node_modules/.bin/vulcan` is missing.
It also exits `1` on an unknown argument, on `--stable` with `--nightly`, and on `--nightly` when the dist-tags cannot be read.
Otherwise, the command returns the exit code of `bun add` or of the child `vulcan project sync`.
