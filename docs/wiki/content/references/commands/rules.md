---
title: vulcan rules
description: Find, read and list the rules a project follows, as JSON, without loading the whole rule book.
---

# vulcan rules

`vulcan rules` looks up the rules the project follows: the shipped base rules of the packs in its config and its own rules in `.agents/rules/`. Every answer is one line of JSON on stdout. An agent searches with a few words, then reads only the rules that match, instead of loading every rule.

## Synopsis

```text
vulcan rules search "<2-5 words>" [--get <n>]
vulcan rules get <id>[,<id>...]
vulcan rules list [--group <group>[,<group>...]] [--topic <topic>]
```

| Subcommand | Answer |
|---|---|
| `search` | At most eight `{ id, group, topic, description }`, best match first; with `--get <n>`, `{ hits: [...] }`, the best `n` (at most eight), each hit as `get` prints it (with `options` and `chosen` for a rule with slots) |
| `get` | The named rules in full: `{ id, title, group, topic, description, enforcement, text }` |
| `list` | Every followed rule as `{ id, group, topic, description }`, in the order of the IDs |

`search` ranks the rule files with the same full-text engine atlas uses for its corpora. Name the situation, not the rule: `commit and push changes` finds `V-W02-001`.

A hit with the ID `guide:<name>` is a guide of `base/references` (a file with a `description`, and with `packs` only for a project that follows one), such as `guide:promise-code`; `get` reads it too. `--get` finds and reads in one call.

`get` takes IDs separated by commas. An ID the project does not follow is left out, so a project without the `venizia` pack gets `[]` for `V-C01-002`. A rule with options in `slots.json` (`V-W02-001`) also carries `options`, the text of each option, and `chosen`, the one the project set under `rules` in its config.

`list` takes `--group` (`write`, `security`, `process`, `build` or `code`) and `--topic`; with neither it prints every rule.

## Which rules

| Rules | From |
|---|---|
| Base rules | `node_modules/@venizia/vulcan/base/rules`, those whose `packs` tag is empty or one of the packs in the config |
| Project rules | `.agents/rules/<group>/<topic>/<ID>.md`, always |

The same lookup is the `rules` corpus of the atlas `search` tool.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | The JSON is on stdout; an empty list when nothing matches |
| `1` | The config cannot be read |
| `2` | Bad arguments; the usage is on stderr |
