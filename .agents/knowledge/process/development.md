---
type: Playbook
title: Development
description: The gates to run before a change is done.
tags: [process, testing, lint]
---

# Development

One command runs every check CI runs, in CI's order, and stops at the first that fails, by make's own exit status:

```bash
make gates                       # the whole list, read from .github/workflows/ci.yml
make gates ARGS="--keep-going"    # run them all and report every failure
make gates ARGS="--list"          # print the list, run nothing
```

CI runs the same list on every pull request into `develop` or `main` (`pull_request`, no `push` trigger, so a push to develop does not run it a second time; a newer push to the pull request cancels the older run) and by hand (`workflow_dispatch`). The check is not required to merge unless the repository ruleset says so.

A test fails when `ci.yml` has a make line the reader misses, or when CI loses one of the checks it has always held. Do not pipe a gate through `tail` or `grep` to read it: the exit status of the pipe is not make's. The checks one by one:

```bash
make build             # type-check every package with `bun check`; only atlas emits (tsc)
make lint-all          # every package, then scripts/ and the repository checks (the source layout among them)
make test              # every package suite (6 workers, 6 tests at once; never over 10), then scripts/
make catalog-check
make docs wiki-links-check wiki-anchors-check   # wiki-links-check runs conflict-markers-check first
make smoke-atlas smoke-cli
bun node_modules/.bin/vulcan project sync
git diff --exit-code -- .agents/atlas.manifest.json
bun node_modules/.bin/vulcan project doctor
bun node_modules/.bin/vulcan okf check
```

- `make test` and the smokes make their temp folders under `.agents/tmp/tests/` (`TMPDIR`, gitignored): nothing is written to the system temp directory. No `bunfig.toml` is tracked. In a package, run a single test file with `bun run test <file>`, not `bun test <file>`: the script carries the preloads that keep temp folders in the repository (`@venizia/dev-configs/testing/tmpdir-preload`) and the guard settings of the session out of the tests (`make test-<pkg>` calls `bun run test`, and `make test-scripts` passes `ROOT_PRELOADS`), and the pack smokes call the same `RepoTmp.apply()`. `make` also sets `NODE_COMPILE_CACHE` to `.agents/local/cache/node-compile`, so the Node tools (the type checker) do not write `/tmp/node-compile-cache`. `scripts/checks/__tests__/test-tmp-hygiene.test.ts` runs sample test files via `bun run test`, once each with a private `TMPDIR` inside the test folder (it must be empty afterwards, and `/tmp` must gain no `vulcan-*`, `atlas-*`, `ignore.<pid>` entry), and one file per package with a fake system temp (it must stay empty); a new helper that needs a temp folder uses `os.tmpdir()` and nothing else. `GIT_CEILING_DIRECTORIES` keeps git from reading this repository, and an empty `.git` marker there is where bun's own ignore lookup stops (it would otherwise read this repository's `.gitignore` and `bun fmt` in a test project would see no files). Because that folder sits inside the repository, `zod` resolves from the repository's `node_modules`: a test or smoke that needs it unavailable replaces it with a stub that throws, never just removes it. A smoke sandbox needs its own `package.json` before `bun add`, or bun edits the nearest one above it.
- In a worktree under `<checkout>/.agents/local/worktrees/<name>` the temp folder of the tests is under the worktree, which is itself under the checkout, so a fixture project is inside a checkout. A test of path geometry (a folder tested against the project root) must give its project a path on no disk (`/srv/vulcan-fixture/checkout`), not a `createProject` folder, or its answer depends on where it runs.
- `make wiki-shared-check` (C-21) compares the shared theme folder with the `SHARED.json` that IGNIS and ARDOR publish on develop, and fails naming the files that differ; `ARGS='../ignis ../ardor'` compares local checkouts. The release workflow runs it, so a release goes out with the three wikis in step; a pull request does not, so a theme change here never waits on another repository. To bring a copy in step, run `bun ../vulcan/scripts/wiki-shared/copy.ts .` inside that checkout and commit it there.
- `make docs` builds the wiki through `scripts/wiki-shared/build.ts`, which runs the check in the shared theme folder (`docs/wiki/site/.vitepress/theme/shared/build-check.ts`). It fails on a server render error in the build log (a ReferenceError, "is not defined", a Vue warning, a hydration message); on a built home page without its hero with two `.btn` links, its footer, two dust canvases, or the brand and the `venizia.ai` link of the top bar, or with the old ecosystem switcher; on built style sheets without the button arrow (`--arrow-ne` masked by `.btn::after`, a 40 px `.btn`) or with a static dot pattern; and on an inner page with a footer or without the top bar. The file reads only the built site and the log of its build, and IGNIS and ARDOR get the same file by syncing. A wiki whose `docs:build` script already runs its own checks calls it from that script, after the build, as `bun docs/wiki/site/.vitepress/theme/shared/build-check.ts --check --log <build log>`; the default mode builds, and it refuses to run inside a docs build, so the wrong wiring fails at once instead of building for ever.
- The descriptor `.agents/atlas.manifest.json` is generated and committed; the manifest the hooks read, `.agents/local/vulcan.manifest.json`, is local to each clone. CI runs `vulcan project sync`, then fails when the committed descriptor differs from what sync wrote (`git diff --exit-code`, a step that is not a make target, so `make gates` does not run it), then runs `vulcan project doctor`, whose check C1 fails a stale or hand-edited copy; `.githooks/pre-commit` runs `vulcan project doctor` too.
- Type-checking is `bun check --no-pretty` (Bun >= 1.5.0), the same errors as `tsc --noEmit` including options inherited through `extends`; `tsc` stays only where it emits (atlas `dist`).
- Tests first: a test that fails, then the change.
- CI checks IGNIS out at the commit `ci.yml` names, only to read it (nothing there is installed, built or run):
  the corpus tests run, the ones that need IGNIS built are skipped. Raise the commit by a pull request. The browser
  tests use the Chrome the runner image has.
- A change that touches the generators or okf is checked against IGNIS read-only: `check` from
  inside IGNIS must stay fresh. Never run `gen` there.
- `vulcan atlas` runs atlas's built `dist`; run `make atlas` before checking it that way.
- Before a release, rehearse CI on exactly what git commits: copy `git ls-files -co --exclude-standard`
  into an empty folder (with IGNIS beside it as a real checkout, not a symlink), then install, build,
  lint and test there. A file git ignores is missing in CI even when every local gate is green.

## Branches and pull requests

`main` is the default branch and holds what was released. `develop` is the branch the team works on. A stable is cut from `main`; see [Releasing](/process/releasing.md).

| You want to | Do |
|---|---|
| Open a feature or a fix | `gh pr create --base develop`, with `Refs #N` in the body |
| Bring a gated prerelease to `main` | `bun scripts/release/sync-pr.ts open --tag <tag>`, then the owner merges it |
| Close an issue | Merge the Sync pull request into the default branch: its body lists one `Closes #N` for each `[#N]` commit it brings |

- **Name the base every time.** A pull request with no `--base` targets the default branch. The `guard-git` hook asks before `gh pr create` without one.
- **A feature pull request does not close its issue.** GitHub closes an issue only when a pull request reaches the default branch, which is `main`. `Closes #N` in a pull request into `develop` does nothing, so a feature says `Refs #N`.
- **Clones.** A clone checks out `main` first. Run `git switch develop` before you branch for a feature, and branch from `origin/develop`.

## What the base text is held to

`packages/cli/src/__tests__/base/base-consistency.test.ts` runs with `make test`: every `V-*` id cited anywhere under `packages/cli/base/` is defined once in `base/rules/` (a bullet there that opens with an id lists one VULCAN deliberately does not carry), every skill's frontmatter parses with a name equal to its folder, and the size budgets hold (rules under 4000 words, a shared reference under 250 lines, a skill under 24 KB). Cite a rule that does not exist and the build fails.
