---
okf_version: '0.2'
---

# VULCAN knowledge

Curated facts about VULCAN, for agents and for humans. Start here rather than re-deriving the project
from the source each session. Rules live in `.agents/rules/` (one file per rule), and the base rules ship in
`packages/cli/base/rules/`.

**The code is ground truth.** When a concept and the code disagree, the code wins and the concept is
a bug - fix it.

## Start here

| Concept                                             | What it answers                        |
| --------------------------------------------------- | -------------------------------------- |
| [What is VULCAN](/overview/what-is-vulcan.md)       | What this is and who uses it           |
| [Repository layout](/overview/repository-layout.md) | What lives where                       |
| [Design decisions](/overview/design-decisions.md)   | The calls made, and what is still open |
| [Gotchas](/conventions/gotchas.md)                  | The traps that cost real time          |

## Packages

One release train: the three packages always share a version.

| Package                     | Role                                                                                               |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| [cli](/packages/cli.md)     | `@venizia/vulcan` - the `vulcan` CLI and the shipped base                                          |
| [okf](/packages/okf.md)     | `@venizia/vulcan-okf` - OKF v0.2 check, gen, coverage                                              |
| [atlas](/packages/atlas.md) | `@venizia/vulcan-atlas` - the MCP knowledge server and the table generators                        |
| [board](/packages/board.md) | `@venizia/vulcan-board` - the board, on IGNIS, run by `vulcan board show` and `vulcan board serve` |

## Architecture

- [The project contract](/architecture/project-contract.md) - what a project commits, what sync writes, what doctor checks
- [The .agents folder](/architecture/agents-folder.md) - what is tracked, what lives in `.agents/local`, how it expires and is cleaned
- [The bypasses found in guard-git](/architecture/guard-bypasses.md) - every spelling that hid a push from the guard, and the test that keeps it denied

## Conventions

- [Coding style](/conventions/coding-style.md) - the base `V-C` rules as they look here
- [Dependencies](/conventions/dependencies.md) - the catalog, caret runtime ranges, the lockfile
- [Gotchas](/conventions/gotchas.md) - non-obvious traps and how to avoid them
- [Agent rules](/conventions/agent-rules.md) - how this repository's own rules are kept, the status map, what is enforced
- [Reuse index](/conventions/reuse-index.md) - instead of a raw platform call or a second helper, the IGNIS, ARDOR or VULCAN name to use (V-P00-005)

## Process

- [Development](/process/development.md) - the gates before a change is done
- [Releasing](/process/releasing.md) - one dispatch releases okf, atlas, cli and board
- [Admission bar](/process/admission-bar.md) - what a new rule, skill or hook must show before it is added
- [Writing a changelog entry](/process/writing-a-changelog-entry.md) - the parts every entry needs and the template to copy
