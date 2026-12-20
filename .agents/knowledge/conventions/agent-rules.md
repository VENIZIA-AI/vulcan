---
type: Convention
title: The rules of this repository
description: How VULCAN's own rules are kept, the shape of the status map, and which rules have tooling behind them.
tags: [rules, process]
---

# The rules of this repository

These are IGNIS's rules, adopted with IGNIS's IDs and adapted to VULCAN, on top of the base rules VULCAN
ships (`packages/cli/base/rules/`, IDs `V-*`). A bare ID means this repository's rule. IDs are stable and
grouped by domain, so new rules never renumber old ones. Cite them by ID in reviews, pull requests and
reports ("breaks B-05").

The rules are one file each, `.agents/rules/<group>/<topic>/<ID>.md`. Look them up with
`vulcan rules search "<2-5 words>"`; `vulcan rules list` prints every one.

| Group             | IDs                    | One line                                                                      |
| ----------------- | ---------------------- | ----------------------------------------------------------------------------- |
| Write boundaries  | W-00 to W-08           | What an agent does not do on its own                                          |
| Security          | S-01 to S-06           | Secrets, injected content, leaks, guard defaults, dependencies                |
| Process           | P-01 to P-15 (no P-03) | How work starts, how it is tracked, how it is measured, how it is judged done |
| Build and quality | B-01 to B-08           | Build, lint, verify, what a tool really runs                                  |
| Code and writing  | V-C-*, C-19 to C-21    | The shared VULCAN base, plus dates, TSDoc and the wiki theme                  |

The default for writes is: produce the change, hand it over. Git is a tool the agent may use; it is never a
decision the agent makes alone. Behavior only: project facts live in the [knowledge bundle](../index.md).

## The minimap (P-09)

<!-- minimap-shape:start -->

One shape, so every session draws the same map. The map, its column headers and its status words are in the reader's language and form of address, taken from the owner config and profile, never fixed words.

```
| # | Step | Status |
|---|---|---|
| 1 | <an outcome, with a way to verify it> | done |
| 2 | <an outcome> | <- HERE |
| 3 | <an outcome> | todo |

Blocked: <what blocks, or "nothing">
```

- The first message of a task posts the map **before** any work starts. Executing before the map
  exists is how work drifts out of the human's sight.
- A step is an outcome with a verification, never an activity: "cli suite green after the change",
  not "run tests".
- Exactly one row carries `<- HERE`. A step is done only after its verification ran (B-03).
- When the plan changes, the map changes and the message says why. A blocker is named on the
  `Blocked` line, never buried in prose.
- For a change to what ships the rows are at least the ladder of P-04.

<!-- minimap-shape:end -->

## What is actually enforced

Most of these rules hold because agents look them up. Only these have tooling behind them.

| Rule                         | Enforced by                                                                                                                                                                                                                                                    | Actually blocks?                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `W-00`                       | `.githooks/commit-msg` (after `make setup-hooks`) and the CI step `make agent-signature-check` run `vulcan check commit` (`commit.message.agent.signature: 'deny'` in `.configs/vulcan.config.mts`) on the commit messages; a pull request body is not checked | A signed commit message is refused; the CI step fails the branch           |
| `W-08`                       | `guard.writes.commands` in `.configs/vulcan.config.mts` (rendered into the manifest), read by the guard-writes hook; `scripts/checks/__tests__/release-guards-config.test.ts` runs the hook on the commands                                                    | Asks, never denies; a command that builds its name at run time is not seen |
| `C-20`                       | `make public-api-check` (part of `make lint-all`, so of the pre-commit hook and the release gates) runs `vulcan atlas api undocumented`                                                                                                                        | Blocks                                                                     |
| `B-02`                       | `.githooks/pre-commit` runs `vulcan project doctor` and `make lint-all` (after `make setup-hooks`); the release workflow runs every gate                                                                                                                       | Lint blocks a commit; the release blocks on every gate                     |
| `C-21`                       | `make wiki-shared-check` (the release gate) compares `docs/wiki/site/.vitepress/theme/shared` with the copies IGNIS and ARDOR publish on develop                                                                                                               | Fails the release when a copy differs                                      |
| The rules of this repository | `AGENTS.md` names the lookup and the rules folder                                                                                                                                                                                                              | Reminds, never blocks                                                      |
| everything else              | the rule files                                                                                                                                                                                                                                                 | No                                                                         |

Git is deliberately not blocked: W-01 is a rule about _when_, not a deny list (`V-W02-001` is
`on-user-word` in `.configs/vulcan.config.mts`). Treat the hooks and gates above as the ceiling of what tooling
will do.

To change a rule, edit its file under `.agents/rules/`. Never fork the list into a tool-specific file.
