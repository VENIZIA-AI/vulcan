# Rules - VULCAN base

Shipped by @venizia/vulcan. Never edit in a project: a project's own rules are in `.agents/rules/`.

One rule per file: `<group>/<topic>/<ID>.md`. The group is the letter of the ID: `write` (W), `security` (S), `process` (P), `build` (B, build and quality), `code` (C, code and writing). The frontmatter holds `id`, `aliases` (the IDs the rule had before), `title`, `description`, `group`, `topic`, `enforcement` and, for a rule that binds one stack, `packs` (a project turns a pack on with `packs` in its config). The body reads like an OKF concept, at most 100 lines wrapped at 100 characters: `# <title>`, the rule as a short first paragraph, then `## Why`, `## Right / wrong` and `## How to check` (a rule that needs it has more sections between).

Cite by ID. Every rule has "Enforced by" (`enforcement`). Base IDs carry the `V-` namespace (`V-W02-001`, `V-C08-001`). A project extends this set in its own `.agents/rules/` with bare IDs (`W-06`, `C-19` or `C10-001`, with topic numbers of its own), which can never collide with a base ID. A `V-` ID there points at a base rule (`Extends V-W02-001`); `vulcan project doctor` fails one the base does not carry.

An ID the base drops is never reused.
