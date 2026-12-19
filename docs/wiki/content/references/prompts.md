---
title: Interactive prompts
description: How init, add, sync, agent setup and profile ask in a terminal that can draw menus - checkbox, select, text with a default, a summary and a confirm - and what they do elsewhere.
---

# Interactive prompts

In a terminal, `vulcan project init`, `vulcan package add`, `vulcan project sync`, `vulcan agent setup` and `vulcan profile` ask with menus. You pick with the keyboard. You type only where there is nothing to pick from.

The menus are drawn when both of these hold:

- stdin and stdout are both a terminal
- `TERM` is not `dumb`

What is asked when menus cannot be drawn depends on the command and on stdin:

- **`init` and `add` look at stdin.** When stdin is a terminal but menus cannot be drawn (output redirected, or `TERM=dumb`), they ask plain line questions for missing names. When stdin is not a terminal (a pipe, CI), they ask nothing: each value comes from its flag or, where one exists, from a default (the folder the config holds, a project key made from the project name, an empty optional folder); otherwise the command stops with an error that says what is missing.
- **The preset is never a plain question.** Without menus, `package add` without a `--preset` value, and `init --preset` with no value, stop.
- **`sync`, when it has to ask which agents:** a menu where menus can be drawn, else a plain question when stdin is a terminal. With no terminal on stdin it asks nothing.
- **`agent setup`** needs a terminal on stdin and stops without one. With a terminal but no menus it asks the plain question.
- **`profile`** asks with menus where they can be drawn, else it reads plain lines, from a pipe too. If input ends before the form is done, it writes nothing and exits 1.

## Keys

| Menu | Keys |
|---|---|
| Select (one choice) | `Up` / `Down` move, `Enter` chooses |
| Checkbox (any number) | `Up` / `Down` move, `Space` ticks, `a` ticks all, `Enter` confirms |
| Text | type, `Enter` accepts; a default is shown and taken on `Enter` |
| Confirm | `Y` or `N` answers at once; `Left` / `Right` switch the answer and `Enter` accepts it |
| Any menu | `Esc` or `Ctrl-C` cancels the menu |

A cancel does not undo what a command already wrote: `sync` can update older files before it asks about agents, and `init` offers the profile form after it has written its files. At the `Write these files?` confirm, `No` or a cancel stops with `aborted: nothing was written`.

## What is a menu

- **Which coding agents (`sync`, `agent setup`)** - Checkbox.
  - What this machine chose before is ticked. With no earlier choice, what was detected.
  - The hints say `detected` and `chosen before`.
  - Nothing ticked means `none`.
- **What to create (`add`)** - Select.
  - `app`, `lib` or `shared`.
  - Only the kinds the preset offers.
  - When the preset offers one kind, it is not asked.
- **The preset (`add`, `init --preset` with no value)** - Select, in this order:
  - the presets the project recorded (`add` only)
  - the official ones it has not used
  - `Another preset...`, which opens a text input for a package name or `file:<path>`

  The official list is the one atlas answers `presets` from.
- **The shared or library folder (`add`)** - Select of:
  - the folders that exist
  - `New folder...`, which opens a text input
- **The side folder of an app (`add`)**
  - With menus and one folder in the config for that side, it is not asked. With several, you pick one or `New folder...`. With none, you type it.
  - A plain terminal asks, and offers a single configured folder as the default.
- **The backend app to proxy `/api` to (`add`, frontend)** - Select of the backend apps, plus `none`.
- **A new project, app or library name** - Text.
  - The earlier choice is the default. A name is never made up.
  - A name that is not one is refused where it is typed.
- **The project key (`init`)** - not a menu: a plain line question when stdin is a terminal, with a key made from the project name as the default.
- **The package scope of a new app (`init --preset`, `add --app`)** - Text, optional.
  - Like `@acme`; empty keeps the bare name.
  - Asked only where menus are drawn. A script gives `--scope`.
- **Before anything is written (`init --preset` and `package add`)** - A summary, then a confirm, and only where menus can be drawn.
  - `No` stops with `aborted: nothing was written`.

## Scripts, pipes and a pty

Scripts pass **flags** (`--agents`, `--project`, `--app`, `--lib`, `--preset` and the folder flags). With no terminal on stdin, `init`, `add` and `sync` ask nothing. In a terminal with menus, a flag answers its question, but `init --preset` and `package add` can still ask for a package scope and show the final confirm, and `init` can offer the profile form.

To drive a command through a pty with piped lines, set `TERM=dumb`. The plain line questions run. The empty line takes the project key made from the name.

```bash
printf 'my-product\n\nservices\ncore-api\nlibs\n' | TERM=dumb script -qec 'bun node_modules/.bin/vulcan project init --preset ignis@next' /dev/null
```

To press keys in a test, send CR for Enter (`\r`), the arrow sequences and a space. Send each key once the menu is on screen.

## Colour

With `NO_COLOR` set, the coding agents menu of `sync` prints no colour sequences.

## Library

The menus are drawn by [`@clack/prompts`](https://github.com/bombshell-dev/clack), pinned to one exact version and typed. VULCAN wraps it in `src/ui`, so no command imports it directly.

## When it fails

A menu reads **key presses**, not lines. Piping answers into a command that runs under a pseudo-terminal (`script -qec 'vulcan package add' /dev/null`, `expect`) hands it lines ending in LF. A menu takes only CR (what Enter sends) as Enter.

The command stops at once with `this menu reads key presses, not lines` and exit code `1`. The way out is flags, or `TERM=dumb`.
