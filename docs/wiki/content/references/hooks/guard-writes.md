---
title: guard-writes
description: What the guard-writes hook asks about (cluster deploys, database writes, data-changing requests), what it reads and cannot read, and how a project adds its own commands.
---

# guard-writes

`guard-writes` is one of the three guards of the `guard` hook ([Hooks](/references/hooks/)). It reads a Bash command before it runs and asks about the categories of the base write rules `V-W01-001` and `V-W01-002`. It only asks and never denies a command by itself; another guard of the same process can deny the same call, and a deny wins. Input the hook cannot read (not JSON, or no command in it) asks; the reason lists the first 20 findings and counts the rest.

## What it asks about

### Cluster deployment (`V-W01-002`)

`kubectl apply|patch|delete|scale|rollout|create|replace|set|cp|debug|autoscale|exec` (`exec` runs a command in a pod; `rollout status` and `rollout history` only read), `docker compose up|down|restart` and `docker-compose up|down|restart`, `helm upgrade|install|rollback|uninstall|delete`, or `./kc apply|patch|delete`. Global options before the verb (`kubectl -n prod apply`, `docker compose -f prod.yml up`) count.

### Database migrations (`V-W01-001`)

Commands matching `db:migrate`, `migrate:(dev|local|alpha|develop)`, `drizzle-kit push|migrate`, `prisma migrate deploy|dev|reset`, `prisma db push|execute`, or `make db-migrate`.

### Database writes (`V-W01-001`)

Clients like `psql`, `mysql`, `mongosh` (and the older `mongo` shell, read the same way), or `sqlite3` running mutating SQL statements or a `mongosh` write method, `psql` or `mysql` with `-f` (`psql` also `-fFILE` and `--file`), and `psql`, `mysql` or `mariadb` with no SQL on the line (no `-c` or `-e`, no heredoc): its SQL comes from a pipe, a file or the terminal. Mutating SQL includes `VACUUM`, `REINDEX`, `CLUSTER`, `REFRESH MATERIALIZED VIEW` and `LOCK`, and a `SELECT` of a function that changes state (`pg_terminate_backend`, `pg_cancel_backend`, `setval`, `nextval`, `lo_unlink`, `pg_drop_replication_slot`, `pg_reload_conf`); `ANALYZE` and `SET` pass. `redis-cli` asks unless its command is a known read (`GET`, `MGET`, `KEYS`, `SCAN`, `INFO`, `PING`, the hash, list, set and sorted-set reads, `CLIENT LIST`, `CONFIG GET`, `MEMORY USAGE`, `SLOWLOG GET`, ...) or it runs `--scan`, `--bigkeys`, `--stat` or `--latency`; with no command it opens a prompt and asks.

### Data-changing requests (`V-W01-001`)

`curl` with a mutating method (`-X`, `--request`; `POST`, `PUT`, `PATCH`, `DELETE`), a body (`-d` in any form, `--data*`, `--json`, `-F`, `--form`), an upload (`-T`, `--upload-file`), or a config file (`-K`, `--config`). `-G` (`--get`) does not make `-d` and `--data*` safe: curl applies it per `--next` group. `httpie` and `xh` ask for a method other than `GET`, `HEAD` or `OPTIONS`, and, with no method, for a data item after the URL (`name=x`, `age:=1`, `@file`, `key=@file`) or `--raw`, which send a POST; a query item (`q==x`) and a header (`Name:value`) do not count.

### Other tools in the table

The commands it asks about live in one table: the deploy tools above, infrastructure and cloud CLIs (`terraform`, `tofu`, `pulumi`, `ansible-playbook`, `wrangler`, `fly`, `vercel`, `netlify`, `gcloud`, `gsutil`, `az`, `aws`, `cdk`, `helmfile`, `argocd`, `oc`), with the writes `docker push`, `aws lambda invoke`, `sns publish`, `sqs send-message` and `purge-queue`, `ec2 authorize-security-group-ingress` and `-egress`, `iam add-user-to-group` and `attach-*-policy`, `ssm send-command` and `start-session`, `gcloud compute instances stop` and `start`, `sql instances patch`, `add-iam-policy-binding`, `storage rm`, `gsutil rm`, `cp`, `mv` and `rsync`, and `az vm stop`, `start`, `deallocate` and `restart`, database and migration tools (`redis-cli`, `dropdb`, `pg_restore`, `alembic`, `flyway`, `knex`, `typeorm`, `goose`, `dbmate`, `supabase db`, `drizzle-kit`, `prisma`, `rails db:`, `manage.py migrate`, `sqlite3`) and HTTP writers (`wget --post-data`, `httpie`, `xh`).

## What does not count

### Calls that change nothing

A call of `kubectl`, `helm`, `docker compose`, `docker-compose`, `curl`, `drizzle-kit` or `prisma`, run by its own name, that carries `--help`, `-h` or `--dry-run` (any value but `none` or `false`) changes nothing and does not count. An inert word (`--help`, `-h`, `--dry-run`, `--check`, `--plan` and the like, whichever the tool has) right after another option does not count either, since it may be that option's value (`kubectl apply -f x.yaml --field-manager --dry-run=client` applies); put it first or after a plain word. An inert option named twice on the line does not count either, since the last value wins (`kubectl apply -f x --dry-run --dry-run=none` applies). This holds per command: the other commands of the line are still checked.

### What it does not open

Scripts are not read: `bun x.ts`, `node x.js`, `bash deploy.sh`, `./deploy.sh`, `source x`, `bun run <name>` and the code of `-e` or `-c` given to `node`, `bun` or `python` are not opened, so a deploy or a database write inside a script or a package script is not seen. `npx`, `bunx` and `uv run` are read past to the program they run (the program after `npx`, such as `prisma migrate dev`), and `python manage.py` names `manage.py`, so the rows of the table and their inert options apply to them.

Not covered: what a script, a package script, a here-string fed to a shell (`bash <<< "..."`), a `make` target or a deno task runs, what a package run by `npx` or `bunx` does inside, shell functions, an alias set in an earlier call or in a file the line sources, a program named by a variable, a substitution, a glob or a brace pattern (`$k apply`, `kube*l apply`), the program behind an option of a wrapper such as `xargs` that the guard does not know, a command line that a shell under `xargs` runs, and a part of a line the parser cannot read (an unclosed quote, a line over its budget). The command patterns above still apply to the text the parser read.

## A shell fed by something the line does not show

A shell fed by something the line does not show asks: `curl <url> | bash`, `bash <(curl <url>)`, a shell with no input of its own, in a subshell or `>( )`, one given `/dev/stdin` or a `<&3` copy, one fed by `xargs` or `parallel`, or on a line that runs `exec`, `coproc`, `alias`, `enable` or `hash`. Only a printer (`echo`, `printf`, `cat` and `tee` passing it on, with no variable, substitution or glob in what they print), a heredoc or here-string of literal text, or a literal local file feeds one without asking. So does a shell script written in double quotes with a variable or a substitution in it, such as `bash -c "until [ -s $f ]; do sleep 15; done"`: the variable may hold `; git push` once expanded. Write the script in single quotes and pass the value as an argument: `bash -c 'until [ -s "$1" ]; do sleep 15; done' _ "$f"`. A line with a fetch that writes to disk (`curl`, `http`, `xh` with `-o`, `-O`, `-J`, `-D`, `-c`, `--output-dir`, a redirect or a pipe into a writer; `wget` unless `--spider` or `-O -`; `aria2c`, `sftp`, `ftp`, `git clone`, `gh ... download`, `gh repo clone`, `scp` or `rsync` from a host) asks when any other command on it is not a plain reader: no file name, folder or run list is followed. `git fetch` and `git pull` are not fetchers (the project's policy). A pipe into an inline script (`bun -e`, `python3 -c`) or into a redirect counts as writing; the `git` commands that run hooks count as running; `chmod`, `rm`, `mkdir`, `cd` and checksums do not. What `ssh` prints into a file is not taken for a download. `curl` also counts as writing with `--etag-save`, `--hsts`, `--alt-svc`, `--libcurl`, with options from a file (`-K`, a `.curlrc` the line writes, `CURL_HOME`, `HOME`, `XDG_CONFIG_HOME`), with `--stderr` and `%output{}`, and when an `exec`, a group, a subshell, a loop or a condition around it redirects to a file. A `.curlrc` written earlier is not read. Limits: a download in one tool call and the run in the next; a fetch done by code (`python -c`, `bun -e`); `deno run <url>`, `uvx` and `pipx run` (V-S01-002); `bash -n f` after a fetch asks. A file a printer writes (`echo ls > f; bash f`, a heredoc) is read as the script it holds when a shell runs it, also after `cp`, `mv` or `ln` gives it another name, when `tee` wrote it from a printer, and when it is run by its path (`./f`, unless its first line names another interpreter than a shell). On these routes, text that cannot be read in full (a variable or a substitution in it) asks instead of being checked. An absolute path and the relative path it ends in count as the same file. Not followed: `cp` of several files or into a folder, a copy by another program, and a file written in an earlier call.

## What it reads

The patterns run on what each simple command runs, through the shared parser of `guard-git`, not on the text of the line; a redirect, wherever it stands and however it is written (`<&0`, `>&-`, `{fd}<`, `< <(cmd)`), is no word of the command, and hides no shell a heredoc is fed to. The body of a heredoc that is only data (`cat > f <<EOF`, `tee f <<EOF`) is not a command, and the arguments of reading commands and of `git` and `gh` messages are data, but only on a plain line. A plain line is literal words, quoted text, `;`, `&&`, `||`, `|`, comments, and output sent to `/dev/null` or the other descriptor: no variable, substitution, brace, parenthesis, heredoc or other redirect. And every command on it is called by its name, with no assignment or wrapper before it, in a form that neither runs nor writes: `cat`, `cd`, `cut`, `diff`, `echo`, `egrep`, `fgrep`, `grep`, `head`, `ls`, `printf`, `stat`, `tail`, `tr`, `true`, `wc`, `which`; `rg` with short options only; `sort` and `uniq` with a few flags and no file; `git add`, `branch`, `checkout`, `commit`, `diff`, `fetch`, `grep`, `log`, `merge-base`, `pull`, `push`, `rev-parse`, `show`, `status`, `switch` and `gh issue`, `pr`, `release` text commands, each with its listed options written in full. Any other line is checked as written, `xargs` and `find` included. So `rg -n "kubectl apply" docs/` and a commit message that quotes a deploy pass. A `vulcan flow` or `vulcan event` note is data only when that call is the whole line: it starts with exactly `vulcan` or `bun node_modules/.bin/vulcan`, and holds no operator, redirect, parenthesis, brace, comment, expansion or second line outside quotes, and no `$` or backtick inside double quotes. A program of the table run by `xargs` or GNU `parallel` (`... | xargs kubectl`, `parallel kubectl ::: apply`) or named to `rg --pre` or `--hostname-bin` is asked: the line does not show what it is given (`parallel` is read as `xargs` is, its quoted template `parallel 'kubectl {}'` included, so a read such as `parallel kubectl get ::: pods` is asked too; an option of `parallel` the guards do not know asks too, because it could take the next word and hide the program; so do `-l`, `-i`, `-e`, `--max-lines`, `--replace` and `--eof` written without an attached value, the options that take code (`--ssh`, `--filter`, `--rpl`, `--tmpl`, `--shebang-wrap`, `--parens`), and a line that sets `PARALLEL`, `PARALLEL_CSH` or `PARALLEL_HOME`, whose words come before the command. An owner-only `vulcan` command behind such an option may be asked rather than refused. Not read: a program name that itself comes from the words, `parallel {} apply ::: kubectl`, as with `xargs -I{} {}`, and the commands of a file `parallel` runs with no command of its own, `parallel :::: commands.txt`). So is an `rg --pre` or `--hostname-bin` whose value is not a literal program name (missing, a variable, a substitution, a glob, a brace or an `xargs` placeholder), and a `RIPGREP_CONFIG_PATH` set to a file. A heredoc that a program runs still counts: `bash <<EOF` is read as commands, and the body of `ssh`, `psql`, `mysql`, `mongosh`, `mongo`, `sqlite3`, `python`, `node`, `bun`, `deno`, `ruby`, `perl` and `php` is part of that command. A print or search piped into `sh`, `bash`, `psql` and the like stands as one text, because what it prints is code. A comment (a `#` that starts a word, to the end of its line) is not read.

### The httpie check and other text it skips

The httpie check goes one step further, because `http` is also an ordinary word. On a line written with literal words, it skips what a reading command is given even when the line runs other things too (`grep "an http server" src; make lint`), and inside `sh -c` and `sh -lc`. It still asks when the text is piped into another kind of command, written to a file, or given to `ssh`, `xargs` or `find -exec`. On any other line (a redirect, a variable) it skips what `git commit`, `gh pr` and `gh issue` `create`, `edit` and `comment`, `grep`, and a `vulcan flow` or `vulcan event` call are given. Each of them can print that text back, so it is skipped only when nothing on the line could run what comes out: every other command is a reading one, `sed -n <lines>p` (called by its name, not through a wrapper), `make <target>` or `bun install`; what is printed goes to the terminal, `/dev/null` or a reading command (a `make` or `bun install` log may go to a `.log` file); and there is no group, no assignment and no `<(...)` or `>(...)`. The other checks still read the whole of such a line. On a line of literal words the text is skipped only when every command is a reader, a literal `sh -c` script, `cd`, or one of the few that run what the project holds (`make <targets>`, `bun install`, `bun test <paths>`, `bun run` with a conventional script name (`build`, `lint`, `test`, `check`, `dev`, `format`, `typecheck`, `start`), `bun check`, `bun node_modules/.bin/vulcan ...`, `sh -n`). Any other command may run a file the line wrote (`git commit -m "..."; sh .git/COMMIT_EDITMSG`, `bun r.sh`, `./r`, `sed -f`), so the text is then not skipped. A commit message written to a git hook or to `core.hooksPath`, then a `git commit`, is not read on such a line; that is a separate gap (any write to `.git/hooks/` or `core.hooksPath` asking on its own).

## Writing a command line the guard can read

A text of your own that names a guarded command (a pull request body or a commit message that quotes `kubectl apply`) is data only on a plain line. Put `gh pr create` on a line of its own, with no redirect, no `make`, no assignment before it and no `$` or backtick in the quotes, and pass a long body from a file with `--body-file`.

A line that has a redirect to a file, a `make` or an assignment next to the `gh` call is refused even when the text is harmless: each command may look harmless alone, but a redirect can write a file that a later command on the same line runs.

## What it returns

Safe commands pass inspection with exit code 0. The process prints `{"decision":"allow"}` (an empty output is a failure for every agent), and the Claude Code wrapper turns it into silence:

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"ls -la"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
```

When a command matches a checked category, the hook outputs the decision and exits with code 0:

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"kubectl apply -f deploy.yaml"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This command looks like an action the base rules reserve for a human:\n  - V-W01-002: deploying or hot-applying to a cluster\n\nThe rules reject \"it is only dev\", \"it is only a test row\" and \"it is reversible\".\nProduce the script, the SQL or the manifest and hand it over instead of running it."}}
```

## Your own commands

The list above is fixed in the code: it knows `kubectl`, `docker compose`, `db:migrate` and the others, and nothing about how a project names its own deploy and migrate commands. A project lists them in the config:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  guard: {
    writes: {
      commands: [
        { rule: 'V-W01-001', what: 'running a migration', pattern: '\\bbun run migrate:' },
        { rule: 'V-W01-002', what: 'deploying', pattern: '\\bmake deploy-' },
      ],
    },
  },
} satisfies VulcanConfigType;
```

Run `vulcan project sync`: the hook reads the list from `.agents/local/vulcan.manifest.json` (a `guard` block that only exists when the config has one), so it needs no config loader. A command that matches asks, with the rule you named and `<what> (this project's pattern)` in the text. Each entry has a `rule` (`V-W01-001` or `V-W01-002`), a `what` of up to 120 characters, a `pattern` (a JavaScript regular expression, up to 500 characters, case-sensitive unless `ignoreCase: true`), and nothing else; a config with a pattern that does not compile fails when it is read. `vulcan project doctor` prints one note per entry.

The patterns run on what each simple command runs, like the fixed ones, so they are found inside `cd services/api && make deploy-develop-x`, `a; b`, `(cd x; make deploy-y)`, `if true; then make deploy-y; fi`, `bash -c "make deploy-y"`, `sudo make deploy-y` and `echo $(make deploy-y)`. Text that is only data does not match: `echo "make deploy-x"`, `rg 'make deploy-' docs`, `git commit -m "make deploy-x"`. A pattern is a guard against drift, not a sandbox: a command that builds its name at run time is not seen.

A pattern also sees the request of `gh api`, `gh secret` and `gh variable`, so a project can ask before an agent writes a secret, an environment or a ruleset through the GitHub CLI: `gh secret set X`, or `gh api -X PUT repos/o/r/rulesets`. The arguments of every other `gh` subcommand (`gh pr`, `gh issue`, `gh release`) stay data, so a body that quotes a command is still quiet. `gh` turns `-f`, `-F`, `--field`, `--raw-field` and `--input` into a POST, so a pattern for a write checks for those flags as well as `-X POST`.

## A second layer in Claude Code

A project that only uses Claude Code can add a second layer that does not depend on VULCAN's guards, through Claude Code's own permission rules, written in the same config:

```ts
export default {
  agent: {
    claude: {
      settings: {
        permissions: { ask: ['Bash(make deploy-*)', 'Bash(bun run migrate*)', 'Bash(git push *)'] },
      },
    },
  },
} satisfies VulcanConfigType;
```

`vulcan project sync` merges it into `.claude/settings.json`, and Claude Code then asks for those commands even when a broader allow rule covers them (checked in Claude Code with a stand-in for the model: the three commands were refused with the ask rule and ran without it). Spell the migrate pattern `Bash(bun run migrate*)`: `Bash(bun run migrate:*)` does not match `bun run migrate:up`, because the `:*` form is a prefix at a word boundary. This is Claude Code only; the `guard.writes.commands` patterns reach every agent that runs the guards ([Which agents run them](/guides/core-concepts/hooks-and-guards#which-agents-run-them)).