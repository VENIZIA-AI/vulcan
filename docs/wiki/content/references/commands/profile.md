---
title: vulcan profile
description: Set per-developer language, tone, address, and habits in gitignored .agents/local/profile.json.
---

# vulcan profile

`vulcan profile` manages `.agents/local/profile.json` in the current project. It stores how agents address and answer you (combined with the project's [`owner` block](/references/configuration/agent#agent-owner); see [the personal profile](/references/configuration/agent#the-personal-profile) for fields).

| Command | Action |
| --- | --- |
| `vulcan profile` / `vulcan profile edit` | Run the interactive form (defaults to existing answers) and save |
| `vulcan profile set <key=value>...` | Update keys without prompting |
| `vulcan profile show` | Print the file, or note that none exists yet |
| `vulcan profile reply` | Print the owner reply rules and profile card (for agents without a session-start hook); empty when `VULCAN_OWNER_REPLY=off` |
| `vulcan profile reset [--yes]` | Preview what would be removed; with `--yes`, remove owner answers while keeping valid machine keys |

`vulcan project init` offers the form once after writing files when no profile exists and menus are available; elsewhere it prints the command.

## Set values without questions

Use `set` where there is no terminal (for example scripts or `!` commands):

```bash
bun node_modules/.bin/vulcan profile set language=vi tone=friendly address.you=anh
```

Valid keys: `language`, `address.you`, `address.self`, `address.formality`, `tone`, `reportDetail`, `habits.askBeforeReversible`, `habits.proposeCommits`, `about`, `codeTaste`, and `enforce`.

- Unmentioned keys stay unchanged.
- An empty value (`address.you=`) removes that key.
- Quote values with spaces (`about='Short answers.'`).
- Any invalid value refuses the whole command and writes nothing.

## Interactive form

The form uses menus when available and plain lines otherwise (empty line keeps existing answer or takes default; `-` clears an optional answer; EOF cancels without writing; surrounding spaces are trimmed).

1. Reply language (`en`, `vi`, `pt-BR`, etc.; defaults to `LANG`, else English)
2. How to address you (name, pronoun, honorific, or empty)
3. How the agent refers to itself (default neutral)
4. Formality: `informal`, `neutral` (default), or `formal`
5. Tone: `terse`, `neutral` (default), or `friendly`
6. Report detail: `headline` or `tables` (default)
7. Ask before reversible choices (default: state default and continue)
8. Propose commits when work finishes (default: no)
9. Free-text notes on how you work (optional)
10. Code taste not enforced by tools (optional)

For non-English languages, the form asks whether to type report labels now (column headers, statuses, labels) or let the agent write them ([labels follow the reader](/references/configuration/agent#labels-follow-the-reader)).

## Reset behavior and safety guards

- Saving is refused unless `.gitignore` ignores `.agents/local/` (checked via `git check-ignore` in a git repo). Run `vulcan project sync` first.
- Symlinks at `.agents/local/profile.json` or `.agents/local` are refused on read, write, and `reset` (nothing deleted, exit `1`).
- Non-regular files at the profile path cause `reset` to refuse and exit `1`.
- `reset --yes` keeps valid machine keys (`agent`, `board`, `common`), migrating valid legacy keys (`agents`, `events`, `local`, `board.agents`) first. Invalid machine keys are dropped and named. The file is deleted only when nothing remains, or when unreadable JSON prevents keeping any key.
- `vulcan project doctor` warns if the profile is unreadable, committable, or tracked by git.

## Exit codes

| Code | When |
| --- | --- |
| `0` | Saved, shown (including none yet), printed `reply`, reset (including unreadable file), or nothing to reset |
| `1` | Cancelled, `.agents/local/` not gitignored, invalid `set` value, unknown argument, unreadable profile (form/`show`), or `reset` refused due to symlink or non-file |
