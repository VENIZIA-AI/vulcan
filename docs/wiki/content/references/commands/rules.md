---
title: vulcan rules
description: Search, read, and list followed project rules as JSON.
---

# vulcan rules

`vulcan rules` queries the rules a project follows (shipped base rules matching config `packs`, plus `.agents/rules/<group>/<topic>/<ID>.md`) and outputs one line of JSON on stdout. This uses the same live lookup as the atlas `rules` corpus.

```text
vulcan rules search "<2-5 words>" [--get <n>]
vulcan rules get <id>[,<id>...]
vulcan rules list [--group <group>[,<group>...]] [--topic <topic>]
```

| Subcommand | Output |
| --- | --- |
| `search` | Up to 8 `{ id, group, topic, description }` hits (9 when the query matches an exact rule ID or alias outside the top 8). With `--get <n>`, returns `{ hits: [...] }` with full entries. |
| `get` | Comma-separated IDs in full: `{ id, title, group, topic, description, enforcement, text }`. Unfollowed IDs are omitted. |
| `list` | Followed rules only (no guides), sorted by ID. Filter by `--group` (`write`, `security`, `process`, `build`, `code`) or `--topic`. |

- Search the situation, not the rule ID (for example `commit and push changes` finds `V-W02-001`).
- `--get <n>` requires a positive integer (`1`, `2`, ...); it searches and reads in one call.
- Exact ID lookups match rule `aliases` as well as current IDs.
- Shipped guides under `base/references` with a frontmatter `description` appear in `search` and `get` as `guide:<name>`.
- Rules with options in `slots.json` include `options` and `chosen` (the config choice) in `get` and `search --get`.
- If the deprecated old single-file rules layout exists, a warning prints on stderr pointing to `vulcan config codemod rules-tree --write`, and those old rules are not read.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | JSON printed (`[]` when nothing matches) |
| `1` | Config cannot be read |
| `2` | Bad arguments (usage printed on stderr) |
