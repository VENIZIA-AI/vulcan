---
title: Interactive prompts
description: Keyboard menus and non-TTY behavior for init, add, sync, agent setup, and profile.
---

# Interactive prompts

`vulcan project init`, `vulcan package add`, `vulcan project sync`, `vulcan agent setup`, and `vulcan profile` draw menus (via `@clack/prompts`) when **both** hold:

- `stdin` and `stdout` are terminals (TTY)
- `TERM` is not `dumb`

Without menus, behavior depends on the command and `stdin`:

| Command | `stdin` is a TTY (no menus) | `stdin` is not a TTY (pipe, CI) |
|---|---|---|
| `init`, `add` | Plain line questions for missing names | No prompts; uses flags or defaults, else errors |
| `preset` flag | Never a plain question; stops without a value | Stops without a value |
| `sync` (when asking agents) | Plain question | Asks nothing |
| `agent setup` | Plain question | Stops with an error |
| `profile` | Plain line questions | Reads plain lines; EOF before end writes nothing and exits `1` |

## Keys

| Menu | Keys |
|---|---|
| Select | `Up` / `Down` move, `Enter` chooses |
| Checkbox | `Up` / `Down` move, `Space` toggles, `a` toggles all, `Enter` confirms |
| Text | Type, `Enter` accepts (empty takes default if shown) |
| Confirm | `Y` / `N` answers immediately, or `Left` / `Right` then `Enter` |
| Any | `Esc` or `Ctrl-C` cancels |

Canceling does not undo files already written (`sync` may update older files before prompting; `init` offers the profile form after writing files). At `Write these files?`, `No` or cancel stops with `aborted: nothing was written`.

## What is a menu

- **Coding agents (`sync`, `agent setup`):** checkbox. Pre-ticks prior choice, else detected agents. Hints show `detected` and `chosen before`. Empty means `none`.
- **Kind (`add`):** select (`app`, `lib`, or `shared`), filtered to kinds the preset offers; skipped if only one.
- **Preset (`add`, `init --preset` without value):** select in order: recorded project presets (`add` only), unused official presets (from atlas `presets`), `Another preset...` (text input for name or `file:<path>`).
- **Library/shared folder (`add`):** select existing folders or `New folder...`.
- **App side folder (`add`):** skipped when menus are on and config has one folder for that side; select when several; text input when none. Plain terminals always ask (defaulting to a single configured folder).
- **Backend proxy target (`add`, frontend):** select backend apps or `none`.
- **Project/app/library name:** text; defaults to earlier choice; rejects invalid names inline.
- **Project key (`init`):** plain line question (not a menu) when `stdin` is a TTY; defaults to a key derived from the project name.
- **Package scope (`init --preset`, `add --app`):** optional text (for example `@acme`), asked only where menus are drawn. Scripts pass `--scope`.
- **Final confirm (`init --preset`, `add`):** summary then confirm, menus only. `No` prints `aborted: nothing was written`.

## Scripts, pipes and a pty

Scripts should pass flags (`--agents`, `--project`, `--app`, `--lib`, `--preset`, and folder flags). Even with flags, a menu-capable terminal may still prompt for package scope, final confirm, or the profile form.

To drive plain line questions through a pty with piped lines, set `TERM=dumb` (an empty line accepts the default project key):

```bash
printf 'my-product\n\nservices\ncore-api\nlibs\n' | TERM=dumb script -qec 'bun node_modules/.bin/vulcan project init --preset ignis' /dev/null
```

In key-press tests, send CR (`\r`) for Enter, arrow escape sequences, and space after the menu renders. Set `NO_COLOR` to disable color sequences in the `sync` agent menu.

## When it fails

Menus read **key presses**, not lines. Piping LF-terminated input into a pty (`script`, `expect`) makes the menu fail immediately with `this menu reads key presses, not lines` and exit code `1`. Pass flags or set `TERM=dumb`.
