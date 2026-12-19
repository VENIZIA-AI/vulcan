---
type: Architecture
title: The bypasses found in guard-git
description: Every spelling that hid git push -f origin main from guard-git, who found it, what the parser missed, and the tests that keep each denied.
tags: [architecture, guards, guard-git, tests]
---

# The bypasses found in guard-git

Each row is a way to hide `git push -f origin main` from `guard-git`. Each is denied today and is a test in `packages/cli/src/__tests__/hooks/guard-regressions.test.ts`. "Found in" is the pull request that closed it, or the kind of review that found it. The user-facing page of the guard says only that every known spelling is closed.

| ID | Found in | Spelling | What the parser missed |
|---|---|---|---|
| E-1 | #409 | `env --split "git push -f origin main"` | a long option shortened to a prefix |
| E-2 | #409 | `env -S "-u X git push -f origin main"` | `env`'s own options inside the `-S` value |
| E-3 | #409 | `env -S "-S 'git push -f origin main'"` | a nested `-S` |
| E-4 | #409 | `env -S 'git\_push\_-f\_origin\_main'` | `\_` separates words in an `-S` value |
| E-5 | #409 | `env -S "git push -f origin main\c trailing"` | `\c` ends an `-S` value |
| E-6 | #409 | `env` followed by `-S env` 110 times, then the push | a parse that took minutes and gigabytes; now linear |
| Q-1 | #412 | `$'git' push -f origin main` | ANSI-C quoting |
| Q-2 | #412 | `env -S $'git push -f origin main'` | ANSI-C quoting inside `-S` |
| Q-3 | #412 | `sh -c $'git push -f origin main'` | ANSI-C quoting inside a script |
| B-1 | #414 | `env -S "-u '\c' git push -f origin main"` | `\c` is plain text inside single quotes |
| B-2 | #414 | `env -S "-u 'x\_y'z git push -f origin main"` | `\_` is plain text inside single quotes |
| B-3 | #414 | `echo $'\c'; git push -f origin main` | `\c` took the closing quote |
| B-4 | #414 | `echo $'\c\\'; git push -f origin main` | `\c\\` took the closing quote |
| B-5 | #414 | `xargs --eof git push -f origin main` | `--eof` takes its value only with `=` |
| B-6 | #414 | `xargs --max-lines git push -f origin main` | `--max-lines` takes its value only with `=` |
| B-7 | #414 | `"gi\<newline>t" push -f origin main` | a backslash before a newline in double quotes |
| B-8 | #414 | `gi\<newline>t push -f origin main` | a backslash before a newline joins the lines |
| B-9 | #414 | `git \<newline> push -f origin main` | the same, between words |
| B-10 | #414 | `echo '<<EOF'`, a newline, then the push | a `<<` inside quotes is not a heredoc |
| B-11 | #414 | `cat <<< word`, a newline, then the push | `<<<` is a here-string, not a heredoc |
| B-12 | #414 | `echo "$(echo ')'; git push -f origin main)"` | a `)` inside quotes does not close `$(` |
| B-13 | #414 | `watch -n 1 'git push -f origin main'` | `watch` hands its words to a shell |
| S-1 | review | `bash <<< "git push -f origin main"` | a here-string is the script of a shell that reads its standard input |
| S-2 | review | `printf 'git push -f origin main\n' \| sh` | what `echo` or `printf` prints into a shell is its script, one word a line |
| S-3 | review | `cat <<'EOF' \| sh`, the push, `EOF` | the heredoc body of a `cat` that feeds a shell is its script |
| S-4 | review | `echo -e 'ls\ngit push -f origin main' \| bash` | a `\n` in what `echo` prints is a line break |
| S-5 | review | `find . -name x -exec git push -f origin main \;` | `find` runs the words after `-exec`, `-execdir`, `-ok` and `-okdir` |
| S-6 | review | `find . -execdir sh -c 'git push -f origin main' \;` | the command `find` runs is read like any other, a `sh -c` too |
| S-7 | review | `gh api -X DELETE repos/o/r/git/refs/heads/main` | deleting a protected branch through the API is a deny, as `git push --delete` is |
| S-8 | review | `gh api --method=DELETE /repos/o/r/git/refs/heads/develop` | the same, with the long option and a leading `/` |
| S-9 | attack review | `echo git push --force origin main \| bash` | `echo` joins its words with spaces, so the unquoted form is the same line as the quoted one |
| S-10 | attack review | `printf '%s ' git push -f origin main \| sh` | the first word of `printf` is its format; each `%s` is filled from the words after it |
| S-11 | attack review | `echo -n git push -f origin main \| sh` | the options of `echo` are not part of the text |
| S-12 | attack review | `find . -name x -exec git push -f origin main +` | `find` ends the command with `+` as well as `;` |
| S-13 to S-19 | attack review | `gh api -X delete ...` and other spellings of the endpoint | every form of the endpoint GitHub accepts is read the same way |

S-13 to S-19 are `gh api -X delete ...`, a full `https://api.github.com/...` URL, a trailing `/`, a `?query`, a leading `//`, `heads%2Fmain` and `ma%69n`.

Three more ways to make a guard fail are closed the same way: about 700,000 substitutions in one word overflowed the stack and crashed the hook, a megabyte through an `env -S` and `eval` chain took seconds and gigabytes, and a line of many `gh pr merge` commands ran one process each. Each is now refused.

When a new spelling is found: fix the parser, add the row here with its pull request, and add the test.
