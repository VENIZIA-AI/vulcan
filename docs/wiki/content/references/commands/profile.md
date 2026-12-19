---
title: vulcan profile
description: Tell VULCAN how you like to work - reply language, how to address you, tone, habits - in a file inside the project that only you have.
---

# vulcan profile

`vulcan profile` asks a short set of questions and saves the answers in `.agents/local/profile.json`: inside the project, gitignored, mode 0600. The session digest turns them into a short card, so an agent addresses you the way you asked. Every question has a default and can be skipped. Nothing is read from or written outside the project, and nothing is inferred from your answers.

| Command | What it does |
|---|---|
| `vulcan profile` or `vulcan profile edit` | Asks the questions, with your earlier answers as the defaults, and saves the file |
| `vulcan profile set <key=value>...` | Sets values with no questions; see [Set values without questions](#set-values-without-questions) |
| `vulcan profile show` | Prints the file, or says there is none yet |
| `vulcan profile reply` | Prints how to answer the owner and your profile card, as the session digest carries them; an agent that has no session-start hook (omp, Antigravity) reads them here. Empty with `VULCAN_OWNER_REPLY=off` |
| `vulcan profile reset [--yes]` | Says what it would remove; with `--yes` removes your answers and keeps this machine's valid keys |

`reset` with `--yes`:

- It removes your answers from `.agents/local/profile.json` and keeps this machine's valid keys (`agent`, `board`, `common`). Valid legacy keys (`agents`, `events`, `local`, `board.agents`) are mapped to their new paths first and kept there.
- A key of those that is not valid is dropped and named.
- The file is deleted only when no key is left.
- When the file cannot be read as JSON, no key can be kept, and `reset --yes` deletes the whole file.
- When the file, or `.agents/local`, is a symlink, or the profile path is not a regular file, `reset` deletes nothing and exits 1.

`vulcan project init` offers the form once, where menus can be drawn, after it has written its files, when the project has no profile; elsewhere it only prints the command to run.

## Set values without questions

Where there is no terminal to ask in (a `!` command in Claude Code, a script), name the values:

```bash
bun node_modules/.bin/vulcan profile set language=vi tone=friendly address.you=anh
```

The keys are `language`, `address.you`, `address.self`, `address.formality`, `tone`, `reportDetail`, `habits.askBeforeReversible`, `habits.proposeCommits`, `about`, `codeTaste` and `enforce`. Values you do not name stay as they were, and an empty value (`address.you=`) removes one. Quote a value that holds spaces (`about='Short answers.'`). A value that does not fit is refused with its key, and nothing is written.

## The questions

| # | Question | Default |
|---|---|---|
| 1 | Reply language, as a code such as `en` or `pt-BR` | the language of the machine (`LANG`), else English |
| 2 | How to address you: a name, a pronoun, an honorific, or nothing | nothing |
| 3 | How the agent refers to itself | neutral |
| 4 | How formal: `informal`, `neutral` or `formal` | `neutral` |
| 5 | Tone: `terse`, `neutral` or `friendly` | `neutral` |
| 6 | Reports: `headline` only, or `tables` too | `tables` |
| 7 | Ask before a choice that can be undone, or state a default and continue | state a default and continue |
| 8 | Propose commits when a piece of work is done | no |
| 9 | Anything about how you like to work, in your own words | none |
| 10 | Taste in code that no formatter or lint rule enforces | none |

Only English labels ship, and no label is a fixed word. If question 1 is a language other than English, the form asks whether to type the words for the report now (the three column headers, the six statuses and five labels, each defaulting to the English one) or let the agent write them in that language. Typed words are stored in the profile under that language and are held exactly. When you let the agent write them, the session digest tells it to write every label in your language and form of address (see [labels follow the reader](/references/configuration/agent#labels-follow-the-reader)).

The form runs as menus in a terminal that can draw them and as plain lines otherwise: an empty line takes the default, a value that does not fit is asked again with the reason, and the end of the input cancels with nothing written. When a question already has an answer, an empty line keeps it, and `-` clears an optional one. Spaces around an answer are dropped.

## Where the file lives, and what stops a mistake

- It is saved only when `.gitignore` names `.agents/local/` (`git check-ignore` decides inside a repository); otherwise the command says to run `vulcan project sync` first.
- A symlink at the file's place or at `.agents/local` is refused.
- `vulcan project doctor` warns when the file cannot be read, when git would pick it up and when git tracks it.

The fields, and how a profile combines with the project's [`owner` block](/references/configuration/agent#agent-owner), are in the [configuration reference](/references/configuration/agent#the-personal-profile).

## Exit codes

| Code | When |
|---|---|
| `0` | saved, shown, reset, or nothing to reset. `reset` exits 0 on a profile that cannot be read too. |
| `1` | cancelled, `.agents/local/` not gitignored, a value `set` refuses, or an unknown argument. |
| `1` | a profile that cannot be read, in the form and in `show`. |
| `1` | a reset refused because of a symlink or a path that is not a file. |
