# Rules - VULCAN base

Shipped by @venizia/vulcan. Never edit in a project: a project's own rules are in `.agents/rules.md`.

One rule per file: `<group>/<topic>/<ID>.md`. The group is the letter of the ID: `write` (W), `security` (S), `process` (P), `build` (B, build and quality), `code` (C, code and writing). The frontmatter holds `id`, `title`, `description`, `group`, `topic`, `enforcement` and, for a rule that binds one stack, `packs` (a project turns a pack on with `packs` in its config). The body is the rule.

Cite by ID. Every rule has "Enforced by" (`enforcement`). Base IDs carry the `V-` namespace (`V-W-01`, `V-C-04`). A project extends this set in its own `.agents/rules.md` with bare IDs (`W-06`, `C-19`), which can never collide with a base ID. A `V-` ID there points at a base rule (`Extends V-W-01`); `vulcan project doctor` fails one the base does not carry.

An ID the base drops is never reused.
